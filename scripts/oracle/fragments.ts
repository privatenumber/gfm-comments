/**
 * The fragment sets that the comparison scripts build documents from, and the
 * seeded generator. The recorded results depend on both; change a set only
 * with new results.
 */
import { createRandom } from './oracle.ts';

export const fragmentSets: Record<string, string[]> = {
	foreign: ['<svg>', '</svg>', '<math>', '<![CDATA[', ']]>', '>', '</p>', '<p>', '- ', '> ', '</ul>', '</li>', '</h1>', '# ', '*', '| a |\n| - |\n| ', '<!-- a -->', '<!-- /a -->', 'x', ' ', '\n', '\n\n', '<div>\n'],
	tables: ['| x |\n| - |\n| ', ' |', String.raw`\|`, '<!-- a -->', '<!-- /a -->', '`', String.raw`[x][r\|s]`, `\n\n${String.raw`[r\|s]: /u`}\n`, ' ', '\n', 'x', '<a title="', '">'],
	refs: ['[', ']', '][', '[]', ']: /u\n', '\n\n[r]: /u\n', '[r]', '[R]', 'r', ' ', '\n', 'x <!-- a -->', 'x <!-- /a -->', '<!--', '-->', '!'],
	links: ['[', '![', ']', '](', ')', '(', '<', '>', '"', '\'', ' ', '\n', '`', '\\', 'x <!-- a -->', 'x <!-- /a -->', '<!--', '-->', 'u', '<u>', '"t"', '[x](', '![x](', '[x', '![x', '<!-- a -->', '<!-- /a -->'],
	autolink: ['x <!-- a -->', 'x <!-- /a -->', '<!--', '-->', '<', '>', '`', ' ', '\n', 'http', 'a', 'ab', ':', '@', '.', '-', 'b.c', 'x@', 'a.b-c', '<a@b.c>', '<http://x>', '<mailto:', '\\', '_', '+', 'a'.repeat(31), 'a'.repeat(63), '<a', '"', '=', '<!X', '<?', '<http://`', '<a`b@c.d>', '`', '``', '<ab:`>', '<a`@b>'],
	footnotes: ['[^', '[^a]', '[^b]', '[^a', ']', '[', '\n\n[^a]: ', '\n\n[^b]: ', '\n    ', '\n', '\n\n', ' ', 'x', 'x <!-- a -->', 'x <!-- /a -->', '<!--', '-->', '<!-- a -->', '<!-- /a -->', '`', '- ', '> ', '\n<div>\n', '<a title="', '">', String.raw`\^`, '&Hat;', '![', '](u)', '*', '[r]', '\n\n[r]: /u\n', '\n```\n', '\t', 'b'],
	rich: ['x <!-- a -->', 'x <!-- /a -->', '<!-- a -->', '<!--', '-->', '<!-->', '<!--->', ' --->', '\n', '\n', '\n\n', ' ', 'text', '`', '``', '\n```\n', '\n~~~\n', '\n    ', '  ', '> ', '- ', '1. ', '2. ', '| - |', '|', '# ', '\n===\n', '\n---\n', '\n***\n', '\\', '<div>', '\n<div>\n', '<span>', '\n<span>\n', '<pre>', '</pre>', '<?x', '?>', '<!X', '>', '<a title="', '">', '\t', '[x]: ', '&lt;'],
};

/**
 * Fragments for the inline and reference links that `findLinks` reports:
 * destinations with spaces, entities, escapes, and angle brackets, titles,
 * nested brackets, references, and the containers that move offsets. Used by
 * compare-links.ts only.
 */
export const linkFragmentSets: Record<string, string[]> = {
	linkforms: ['[', '![', ']', '](', ')', '(', '<', '>', '"t"', ' \'t\'', ' (t)', ' ', '\n', '`', '\\', String.raw`\#`, '&#35;', '&amp;', '&eacute;', '&#0;', 'a.pdf', 'x y', '[x](', '![x](', '[r]', '[r][]', '[x][r]', '\n\n[r]: /u "t"\n', '\n\n[R]: <a b> \'t\'\n', '> ', '- ', '1. ', '| x |\n| - |\n| ', ' |', String.raw`\|`, '\n\n', '[^a]', '\n\n[^a]: ', '<!-- c -->', '<span>', '\t', 'é', '\u{1F600}', ' "t\n> x"', ' \'t\n  x\'', String.raw`\\|`],
};

export const generate = (fragments: string[], count: number, seed: number) => {
	const random = createRandom(seed);
	const documents: string[] = [];
	for (let i = 0; i < count; i += 1) {
		let document = '';
		let marker = 0;
		const length = 2 + random(14);
		for (let j = 0; j < length; j += 1) {
			const fragment = fragments[random(fragments.length)];
			if (fragment === '<!--') {
				marker += 1;
				document += `<!--o${marker}q`;
			} else {
				document += fragment;
			}
		}
		documents.push(document.replaceAll(/(<!-- \/?a)( -->)/g, (_, open: string, close: string) => {
			marker += 1;
			return `${open}${marker}${close}`;
		}));
	}
	return documents;
};
