/**
 * Compares `findLinks` with the links and images in cmark-gfm's tree on
 * generated documents, checks the invariants of the reported ranges, and,
 * with `--comrak`, cross-checks the reported start and end offsets with
 * comrak's source positions. With `--approach`, it grades another link
 * extractor instead.
 *
 * Usage: node scripts/oracle/compare-links.ts [options]
 *   --count <n>       documents per run (default 20000)
 *   --seed <n>        repeatable (default 7, 11, and 23)
 *   --set <name>      fragment set, repeatable (default every set, including
 *                     the link-only sets)
 *   --show <n>        shortest mismatches, violations, and comrak
 *                     disagreements to print per run (default 5)
 *   --comrak <path>   the comrak binary for the positional cross-check, such
 *                     as /opt/homebrew/bin/comrak; tested with comrak 0.54.0
 *   --approach <name> what to grade: `findLinks` (default), or `regex`,
 *                     `marked`, or `mdast` from link-approaches.ts. These
 *                     report only types and urls, so they are compared as a
 *                     multiset per document, without the range invariants or
 *                     the comrak cross-check
 *
 * cmark-gfm decides which links exist. comrak is a different implementation,
 * so a comrak disagreement is a lead to classify, not a mismatch. The rules
 * are explained in notes/gfm-comments/github-oracle.md#links-mode.
 */
import { execFile } from 'node:child_process';
import { parseArgs } from 'node:util';
import { findLinks, type Link } from '../../src/index.ts';
import { normalizeInput } from '../../src/render/escape.ts';
import { cleanTitle, cleanUrl } from '../../src/render/link.ts';
import { fragmentSets, generate, linkFragmentSets } from './fragments.ts';
import { countWrongLinks, linkApproaches, type ApproachName } from './link-approaches.ts';
import { renderLinks } from './oracle.ts';

const sets = {
	...fragmentSets,
	...linkFragmentSets,
};

const { values } = parseArgs({
	options: {
		count: {
			type: 'string',
			default: '20000',
		},
		seed: {
			type: 'string',
			multiple: true,
			default: ['7', '11', '23'],
		},
		set: {
			type: 'string',
			multiple: true,
			default: Object.keys(sets),
		},
		show: {
			type: 'string',
			default: '5',
		},
		comrak: { type: 'string' },
		approach: {
			type: 'string',
			default: 'findLinks',
		},
	},
});

for (const name of values.set) {
	if (!Object.hasOwn(sets, name)) {
		throw new Error(`Unknown fragment set ${name}. Sets: ${Object.keys(sets).join(', ')}`);
	}
}

if (!Object.hasOwn(linkApproaches, values.approach)) {
	throw new Error(`Unknown approach ${values.approach}. Approaches: ${Object.keys(linkApproaches).join(', ')}`);
}
const approach = values.approach as ApproachName;
if (values.comrak && approach !== 'findLinks') {
	throw new Error('--comrak cross-checks the ranges of findLinks, so it needs --approach findLinks');
}

type Described = {
	type: string;
	url: string;
	title: string;
};

const describe = (link: Described) => `${link.type} ${JSON.stringify(link.url)} ${JSON.stringify(link.title)}`;

const utf8Length = (code: number) => {
	if (code < 0x80) {
		return 1;
	}
	if (code < 0x8_00) {
		return 2;
	}
	return code < 0x1_00_00 ? 3 : 4;
};

// The offsets are ordered, the ranges are sorted and nest without crossing,
// each starts at its bracket, and an inline link's raw destination and title
// clean to its url and title.
//
// findLinks cleans the block's joined text, not the source, so the raw range
// is compared only where the two agree. In a table cell, the table extension
// removes the backslash before each escaped pipe first, so `\\|` cleans to
// `\|` in the source but to `|` in the cell; a range with `\|` may match
// either. A title that crosses a line ending holds the next line's container
// prefixes, such as `> `, in the source only, so it is not compared here; the
// oracle comparison still checks its value.
const escapedPipe = String.raw`\|`;
const cleansTo = (raw: string, clean: (text: string) => string, expected: string) => (
	normalizeInput(clean(raw)) === expected
	|| (raw.includes(escapedPipe) && normalizeInput(clean(raw.replaceAll(escapedPipe, '|'))) === expected)
);

const invariantViolations = (document: string, links: Link[]) => {
	const problems: string[] = [];
	const open: Link[] = [];
	for (const [index, link] of links.entries()) {
		const {
			start, textStart, textEnd, end,
		} = link;
		if (!(start < textStart && textStart <= textEnd && textEnd < end && end <= document.length)) {
			problems.push(`link ${index}: offsets out of order`);
		}
		const opener = link.type === 'image' ? '![' : '[';
		if (!document.startsWith(opener, start) || document[textEnd] !== ']') {
			problems.push(`link ${index}: ${JSON.stringify(document.slice(start, end))} does not start with ${opener} or its text does not end at ]`);
		}
		if (link.form === 'inline') {
			const {
				destinationStart, destinationEnd, titleStart, titleEnd,
			} = link;
			if (!(textEnd < destinationStart && destinationStart <= destinationEnd
				&& destinationEnd <= titleStart && titleStart <= titleEnd && titleEnd < end)) {
				problems.push(`link ${index}: inline offsets out of order`);
			}
			if ((titleStart === titleEnd) !== (titleStart === destinationEnd)) {
				problems.push(`link ${index}: an empty title is not at the destination end`);
			}
			const destination = document.slice(destinationStart, destinationEnd);
			if (!cleansTo(destination, cleanUrl, link.url)) {
				problems.push(`link ${index}: destination ${JSON.stringify(destination)} does not clean to ${JSON.stringify(link.url)}`);
			}
			const title = document.slice(titleStart, titleEnd);
			if (!/[\n\r]/.test(title) && !cleansTo(title, cleanTitle, link.title)) {
				problems.push(`link ${index}: title ${JSON.stringify(title)} does not clean to ${JSON.stringify(link.title)}`);
			}
		}
		if (index > 0 && start <= links[index - 1].start) {
			problems.push(`link ${index}: not sorted by start`);
		}
		while (open.length > 0 && open.at(-1)!.end <= start) {
			open.pop();
		}
		if (open.length > 0 && end > open.at(-1)!.end) {
			problems.push(`link ${index}: crosses the end of an enclosing range`);
		}
		open.push(link);
	}
	return problems;
};

// The byte offset in the UTF-8 encoding of `text` to its UTF-16 index.
const utf16Index = (text: string, lineStart: number, byteColumn: number) => {
	let bytes = 0;
	let index = lineStart;
	while (bytes < byteColumn && index < text.length) {
		const code = text.codePointAt(index)!;
		bytes += utf8Length(code);
		index += code > 0xFF_FF ? 2 : 1;
	}
	return index;
};

type Position = {
	type: 'link' | 'image';
	start: number;
	end: number;
};

// comrak's links and images outside an image, from its XML `sourcepos`:
// 1-based lines and UTF-8 byte columns with an inclusive end. Autolinks are
// the links that do not start at `[`.
const comrakPositions = (document: string, xml: string) => {
	const lineStarts = [0];
	for (let index = 0; index < document.length; index += 1) {
		const character = document[index];
		if (character === '\n' || (character === '\r' && document[index + 1] !== '\n')) {
			lineStarts.push(index + 1);
		}
	}
	const offset = (line: number, column: number) => (
		utf16Index(document, lineStarts[line - 1], column)
	);
	const positions: Position[] = [];
	let images = 0;
	for (const match of xml.matchAll(/<(\/?)(link|image)(?: sourcepos="(\d+):(\d+)-(\d+):(\d+)")?[^>]*?(\/?)>/g)) {
		const [, closing, type, startLine, startColumn, endLine, endColumn, selfClosing] = match;
		if (closing) {
			images -= Number(type === 'image');
			continue;
		}
		const start = offset(Number(startLine), Number(startColumn) - 1);
		if (images === 0 && (type === 'image' || document[start] === '[')) {
			positions.push({
				type: type as Position['type'],
				start,
				end: offset(Number(endLine), Number(endColumn)),
			});
		}
		if (type === 'image' && !selfClosing) {
			images += 1;
		}
	}
	return positions;
};

const runComrak = (binary: string, document: string) => new Promise<string>((resolve, reject) => {
	const child = execFile(binary, ['--gfm', '-e', 'footnotes', '--sourcepos', '-t', 'xml'], {
		maxBuffer: 2 ** 26,
	}, (error, stdout) => {
		if (error) {
			reject(error);
		} else {
			resolve(stdout);
		}
	});
	child.stdin!.end(document);
});

const mapConcurrent = async <T, R>(items: T[], limit: number, map: (item: T) => Promise<R>) => {
	const results: R[] = Array.from({ length: items.length });
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const index = next;
			next += 1;
			results[index] = await map(items[index]);
		}
	};
	await Promise.all(Array.from({ length: limit }, worker));
	return results;
};

type Failure = [document: string, detail: string];

const compare = async (documents: string[]) => {
	const oracle = renderLinks(documents);
	const mismatches: Failure[] = [];
	const violations: Failure[] = [];
	const scanned: Link[][] = [];
	let errors = 0;
	let links = 0;
	// Graded as the other approaches are, so the totals compare across them.
	let wrong = 0;
	for (const [index, document] of documents.entries()) {
		let found: Link[];
		try {
			found = findLinks(document);
		} catch (error) {
			errors += 1;
			wrong += countWrongLinks([], oracle[index]);
			mismatches.push([document, `THROWS ${(error as Error).message}`]);
			scanned.push([]);
			continue;
		}
		scanned.push(found);
		links += found.length;
		wrong += countWrongLinks(found, oracle[index]);
		const problems = invariantViolations(document, found);
		if (problems.length > 0) {
			violations.push([document, problems.join('; ')]);
		}
		const actual = found.map(describe);
		const expected = oracle[index].filter(link => link.type !== 'autolink').map(describe);
		// The renderer moves referenced footnote definitions to the end of the
		// tree, so with footnotes only the set of links compares.
		if (document.includes('[^')) {
			actual.sort();
			expected.sort();
		}
		if (JSON.stringify(actual) !== JSON.stringify(expected)) {
			mismatches.push([document, JSON.stringify({
				actual,
				expected,
			})]);
		}
	}

	const disagreements: Failure[] = [];
	if (values.comrak) {
		const binary = values.comrak;
		const candidates = documents.flatMap((document, index) => (
			scanned[index].length > 0 || document.includes('[') ? [index] : []
		));
		const xmls = await mapConcurrent(candidates, 8, index => runComrak(binary, documents[index]));
		for (const [position, index] of candidates.entries()) {
			const document = documents[index];
			const key = ({ type, start, end }: Position) => `${type} ${start}-${end}`;
			const actual = scanned[index].map(key).sort();
			const expected = comrakPositions(document, xmls[position]).map(key).sort();
			if (JSON.stringify(actual) !== JSON.stringify(expected)) {
				disagreements.push([document, JSON.stringify({
					actual,
					comrak: expected,
				})]);
			}
		}
	}
	return {
		mismatches,
		violations,
		disagreements,
		errors,
		links,
		wrong,
	};
};

// An approach without ranges is graded by type and url only.
const compareApproach = (documents: string[], find: typeof linkApproaches[ApproachName]) => {
	const oracle = renderLinks(documents);
	const mismatches: Failure[] = [];
	let links = 0;
	let wrong = 0;
	for (const [index, document] of documents.entries()) {
		const found = find(document);
		links += found.length;
		const documentWrong = countWrongLinks(found, oracle[index]);
		wrong += documentWrong;
		if (documentWrong > 0) {
			mismatches.push([document, JSON.stringify({
				actual: found.map(link => `${link.type} ${JSON.stringify(link.url)}`),
				expected: oracle[index].filter(link => link.type !== 'autolink').map(link => `${link.type} ${JSON.stringify(link.url)}`),
			})]);
		}
	}
	return {
		mismatches,
		links,
		wrong,
	};
};

const show = Number(values.show);
const printShortest = (heading: string, failures: Failure[]) => {
	const shortest = failures.slice().sort((a, b) => a[0].length - b[0].length).slice(0, show);
	if (shortest.length > 0) {
		console.log(`  ${heading}:`);
	}
	for (const [document, detail] of shortest) {
		console.log(`    ${JSON.stringify(document)}`);
		console.log(`      ${detail.slice(0, 400)}`);
	}
};

const count = Number(values.count);
const summary: Record<string, Record<string, string>> = {};
let broken = false;
for (const name of values.set) {
	summary[name] = {};
	for (const seed of values.seed) {
		const documents = generate(sets[name], count, Number(seed));
		if (approach !== 'findLinks') {
			const { mismatches, links, wrong } = compareApproach(documents, linkApproaches[approach]);
			console.log(`${name} seed ${seed}: ${links} links, ${wrong} wrong or missing, ${mismatches.length} mismatches`);
			printShortest('mismatches', mismatches);
			summary[name][`seed ${seed}`] = String(mismatches.length);
			continue;
		}
		const {
			mismatches, violations, disagreements, errors, links, wrong,
		} = await compare(documents);
		console.log(
			`${name} seed ${seed}: ${links} links, ${wrong} wrong or missing, ${mismatches.length} mismatches, ${errors} errors,`,
			`${violations.length} invariant violations`,
			values.comrak ? `, ${disagreements.length} comrak disagreements` : '',
		);
		printShortest('mismatches', mismatches);
		printShortest('invariant violations', violations);
		printShortest('comrak disagreements', disagreements);
		summary[name][`seed ${seed}`] = `${mismatches.length} / ${violations.length}${values.comrak ? ` / ${disagreements.length}` : ''}`;
		broken ||= errors > 0 || violations.length > 0;
	}
}
console.log(approach === 'findLinks'
	? `\n${count} documents per run; mismatches / invariant violations${values.comrak ? ' / comrak disagreements' : ''}:`
	: `\n${count} documents per run, ${approach}; mismatches:`);
console.table(summary);
if (broken) {
	process.exitCode = 1;
}
