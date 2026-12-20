/**
 * Link extractors that `pnpm bench` and `pnpm oracle:links --approach` grade
 * against the oracle's links and images. Each returns the type and url of each
 * inline or reference link and image, without autolinks, because `findLinks`
 * does not report them. notes/gfm-comments/links.md#other-link-extractors
 * explains the choice of extractors and the grading.
 */
import { marked } from 'marked';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { findLinks } from '../../src/index.ts';
import type { OracleLink } from './oracle.ts';

export type FoundLink = {
	type: 'link' | 'image';
	url: string;
};

type MdastRoot = ReturnType<typeof fromMarkdown>;
type MdastNode = MdastRoot | MdastRoot['children'][number];

const parseMdast = (source: string) => fromMarkdown(source, {
	extensions: [gfm()],
	mdastExtensions: [gfmFromMarkdown()],
});

const walk = (node: MdastNode, visit: (node: MdastNode) => void) => {
	visit(node);
	if ('children' in node) {
		for (const child of node.children) {
			walk(child, visit);
		}
	}
};

export const linkApproaches = {
	findLinks: (source: string): FoundLink[] => findLinks(source).map(link => ({
		type: link.type,
		url: link.url,
	})),

	// The usual pattern for inline links. It is the naive baseline, so its
	// backtracking on crafted input is part of what it measures.
	// eslint-disable-next-line regexp/no-super-linear-backtracking
	regex: (source: string): FoundLink[] => [...source.matchAll(/(!?)\[([^\]]*)\]\(\s*<?([^)\s>]*)>?(?:\s+["'(][^)]*)?\)/g)].map(match => ({
		type: match[1] ? 'image' : 'link',
		url: match[3],
	})),

	// An autolink is a `link` token whose `raw` does not start at a bracket.
	marked: (source: string): FoundLink[] => {
		const links: FoundLink[] = [];
		marked.walkTokens(marked.lexer(source, { gfm: true }), (token) => {
			if ((token.type === 'link' || token.type === 'image') && (token.raw.startsWith('[') || token.raw.startsWith('!['))) {
				links.push({
					type: token.type,
					url: token.href,
				});
			}
		});
		return links;
	},

	// An autolink is a `link` node without a position, which the GFM literal
	// autolink extension creates, or one whose source does not start at a
	// bracket. References resolve through the first definition of their label.
	mdast: (source: string): FoundLink[] => {
		const tree = parseMdast(source);
		const definitions = new Map<string, string>();
		walk(tree, (node) => {
			if (node.type === 'definition' && !definitions.has(node.identifier)) {
				definitions.set(node.identifier, node.url);
			}
		});
		const links: FoundLink[] = [];
		walk(tree, (node) => {
			if (node.type === 'image' || (node.type === 'link' && node.position && source.startsWith('[', node.position.start.offset))) {
				links.push({
					type: node.type,
					url: node.url,
				});
			} else if (node.type === 'linkReference' || node.type === 'imageReference') {
				const url = definitions.get(node.identifier);
				if (url !== undefined) {
					links.push({
						type: node.type === 'linkReference' ? 'link' : 'image',
						url,
					});
				}
			}
		});
		return links;
	},
};

export type ApproachName = keyof typeof linkApproaches;

/** The source ranges of mdast's links, images, and references. */
export const mdastRanges = (source: string) => {
	const ranges: Array<{
		start: number;
		end: number;
	}> = [];
	walk(parseMdast(source), (node) => {
		if (
			(node.type === 'link' || node.type === 'image' || node.type === 'linkReference' || node.type === 'imageReference')
			&& node.position?.start.offset !== undefined && node.position.end.offset !== undefined
		) {
			ranges.push({
				start: node.position.start.offset,
				end: node.position.end.offset,
			});
		}
	});
	return ranges;
};

/**
 * The links that an approach got wrong in one document: the extra and the
 * missing, comparing `(type, url)` as a multiset with the oracle's links and
 * images other than autolinks.
 */
export const countWrongLinks = (found: FoundLink[], oracle: OracleLink[]) => {
	const missing = new Map<string, number>();
	for (const link of oracle) {
		if (link.type !== 'autolink') {
			const key = `${link.type}\0${link.url}`;
			missing.set(key, (missing.get(key) ?? 0) + 1);
		}
	}
	let wrong = 0;
	for (const link of found) {
		const key = `${link.type}\0${link.url}`;
		const count = missing.get(key) ?? 0;
		if (count === 0) {
			wrong += 1;
		} else {
			missing.set(key, count - 1);
		}
	}
	for (const count of missing.values()) {
		wrong += count;
	}
	return wrong;
};
