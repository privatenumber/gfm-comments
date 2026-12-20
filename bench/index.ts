/**
 * Compares ways to find the comments, and the links and images, that GitHub
 * renders in real Markdown files.
 *
 * The corpus of each function is the `.md` files in this package's
 * `node_modules` that its filter in `functions.ts` keeps, deduplicated by
 * content, so it changes only when the lockfile does. Each approach is graded
 * against GitHub's renderer, so the oracle must be built first with
 * `pnpm oracle:build`.
 *
 * Usage: pnpm bench [--function <findComments|findLinks>]...
 */
import os from 'node:os';
import { parseArgs } from 'node:util';
import { bench, run, do_not_optimize as keep } from 'mitata';
import { micromark } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';
import { findComments, findLinks } from '../src/index.ts';
import { linkApproaches, countWrongLinks, mdastRanges } from '../scripts/oracle/link-approaches.ts';
import { commentNodes, render, renderLinks } from '../scripts/oracle/oracle.ts';
import { selectFunctions, type BenchFunction } from './functions.ts';
import { loadMarkdownFiles, scanCorpus, selectCorpus } from './inputs/corpus.ts';
import { scriptArgs } from './utils/report.ts';

const { values } = parseArgs({
	args: scriptArgs(),
	options: {
		function: {
			type: 'string',
			multiple: true,
		},
	},
});
const benchFunctions = selectFunctions(values.function);
const files = await loadMarkdownFiles();

console.log(`Node.js ${process.version}, ${os.cpus()[0].model}`);

const benchComments = async (documents: string[], characters: number) => {
	// Each approach returns the text of every comment it finds.
	const approaches = {
		regex: (source: string) => [...source.matchAll(/<!--([\s\S]*?)-->/g)].map(match => match[1]),
		findComments: (source: string) => findComments(source).map(
			comment => source.slice(comment.contentStart, comment.contentEnd),
		),

		/**
		 * Renders the Markdown to HTML and parses the HTML as a browser does. This
		 * is the usual correct approach, but it gives no source offsets.
		 */
		'micromark + parse5': (source: string) => commentNodes(micromark(source, {
			allowDangerousHtml: true,
			extensions: [gfm()],
			htmlExtensions: [gfmHtml()],
		})).map(comment => comment.data),
	};

	/**
	 * Grades each approach against GitHub's renderer, cmark-gfm, whose HTML is
	 * parsed as a browser does. A container's prefix, such as `> `, is part of a
	 * multiline comment's source but not of its rendered text, so the comparison
	 * ignores whitespace and `>`.
	 */
	const normalize = (text: string) => text.replaceAll(/[\s>]+/g, '');
	const expected = render(documents).map(
		html => commentNodes(html).map(comment => normalize(comment.data)),
	);
	console.log(`${documents.length} files, ${characters} characters, ${expected.flat().length} comments that GitHub renders`);
	for (const [name, find] of Object.entries(approaches)) {
		let found = 0;
		let wrong = 0;
		for (const [index, document] of documents.entries()) {
			const missing = [...expected[index]];
			for (const text of find(document)) {
				found += 1;
				const match = missing.indexOf(normalize(text));
				if (match === -1) {
					wrong += 1;
				} else {
					missing.splice(match, 1);
				}
			}
			wrong += missing.length;
		}
		console.log(`${name}: ${found} comments, ${wrong} wrong or missing`);
	}

	for (const [name, find] of Object.entries(approaches)) {
		bench(name, () => {
			keep(scanCorpus(documents, find));
		});
	}
	await run();
};

/**
 * Grades each link extractor by the type and url of each link and image,
 * compared as a multiset per document with cmark-gfm's links and images other
 * than autolinks.
 */
const benchLinks = async (documents: string[], characters: number) => {
	const oracle = renderLinks(documents);
	const expected = oracle.flat().filter(link => link.type !== 'autolink').length;
	console.log(`${documents.length} files, ${characters} characters, ${expected} links and images that GitHub renders`);
	for (const [name, find] of Object.entries(linkApproaches)) {
		let found = 0;
		let wrong = 0;
		let wrongDocuments = 0;
		for (const [index, document] of documents.entries()) {
			const links = find(document);
			found += links.length;
			const documentWrong = countWrongLinks(links, oracle[index]);
			wrong += documentWrong;
			wrongDocuments += Number(documentWrong > 0);
		}
		console.log(`${name}: ${found} links, ${wrong} wrong or missing, in ${wrongDocuments} files`);
	}

	// mdast is the only other approach with source offsets. Its links are
	// matched to findLinks's by start offset. mdast also has autolinks, so
	// only the findLinks links without an mdast match are counted.
	let agree = 0;
	let differ = 0;
	let unmatched = 0;
	for (const document of documents) {
		const ends = new Map(findLinks(document).map(link => [link.start, link.end]));
		for (const { start, end } of mdastRanges(document)) {
			const ourEnd = ends.get(start);
			if (ourEnd !== undefined) {
				ends.delete(start);
				if (ourEnd === end) {
					agree += 1;
				} else {
					differ += 1;
				}
			}
		}
		unmatched += ends.size;
	}
	console.log(`mdast source offsets: ${agree} equal findLinks's start and end, ${differ} differ, ${unmatched} findLinks links have no mdast link at their start`);

	for (const [name, find] of Object.entries(linkApproaches)) {
		bench(name, () => {
			keep(scanCorpus(documents, find));
		});
	}
	await run();
};

const sections: Record<BenchFunction['name'], (documents: string[], characters: number) => Promise<void>> = {
	findComments: benchComments,
	findLinks: benchLinks,
};

for (const benchFunction of benchFunctions) {
	const { documents, characters } = selectCorpus(files, benchFunction.inCorpus);
	console.log('');
	console.log(benchFunction.name);
	await sections[benchFunction.name](documents, characters);
}
