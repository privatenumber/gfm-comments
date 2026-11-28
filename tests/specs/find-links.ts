import { describe, test, expect } from 'manten';
import { findLinks, type Link } from '../../src/index.ts';

// Each link as its source text, with its type and url, so a case shows what
// GitHub renders. Exact offsets are checked in their own tests.
const summarize = (source: string) => findLinks(source).map(
	(link: Link) => [link.type, source.slice(link.start, link.end), link.url],
);

describe('findLinks', () => {
	describe('fields', () => {
		test('reports the ranges of an inline link with an angle destination and a title', () => {
			expect(findLinks('[a](<x y.pdf> "t")')).toStrictEqual([{
				type: 'link',
				start: 0,
				end: 18,
				textStart: 1,
				textEnd: 2,
				url: 'x y.pdf',
				title: 't',
				form: 'inline',
				destinationStart: 4,
				destinationEnd: 13,
				titleStart: 14,
				titleEnd: 17,
			}]);
		});

		test('puts an empty title at the destination end, after spaces', () => {
			const [link] = findLinks('[a](b.pdf )');
			expect(link).toMatchObject({
				destinationStart: 4,
				destinationEnd: 9,
				titleStart: 9,
				titleEnd: 9,
				end: 11,
			});
		});

		test('reports an empty destination as an empty range', () => {
			expect(findLinks('[a]()')).toMatchObject([{
				url: '',
				destinationStart: 4,
				destinationEnd: 4,
				end: 5,
			}]);
			expect(findLinks('[a](<>)')).toMatchObject([{
				url: '',
				destinationStart: 4,
				destinationEnd: 6,
			}]);
		});

		test('reports reference, collapsed, and shortcut references to the last bracket', () => {
			const source = '[x][r] [r][] [r]\n\n[r]: /u "t"';
			expect(findLinks(source)).toStrictEqual([
				{
					type: 'link',
					start: 0,
					end: 6,
					textStart: 1,
					textEnd: 2,
					url: '/u',
					title: 't',
					form: 'reference',
				},
				{
					type: 'link',
					start: 7,
					end: 12,
					textStart: 8,
					textEnd: 9,
					url: '/u',
					title: 't',
					form: 'reference',
				},
				{
					type: 'link',
					start: 13,
					end: 16,
					textStart: 14,
					textEnd: 15,
					url: '/u',
					title: 't',
					form: 'reference',
				},
			]);
		});

		test('reports an image from its !', () => {
			expect(findLinks('x ![alt](i.png \'t\')')).toMatchObject([{
				type: 'image',
				start: 2,
				textStart: 4,
				textEnd: 7,
				url: 'i.png',
				title: 't',
			}]);
		});
	});

	describe('url and title as the renderer stores them', () => {
		test('decodes entities', () => {
			expect(summarize('[e](old.pdf&#35;p=2)')).toStrictEqual([['link', '[e](old.pdf&#35;p=2)', 'old.pdf#p=2']]);
			expect(findLinks('[e](a&amp;b "&quot;t&quot;")')).toMatchObject([{
				url: 'a&b',
				title: '"t"',
			}]);
		});

		test('removes backslash escapes', () => {
			expect(summarize(String.raw`[c](a\#b.pdf)`)).toStrictEqual([['link', String.raw`[c](a\#b.pdf)`, 'a#b.pdf']]);
		});

		test('keeps spaces and does not percent-encode', () => {
			expect(findLinks('[a](<a b/é.pdf>)')[0].url).toBe('a b/é.pdf');
		});

		test('reads NUL as U+FFFD', () => {
			expect(findLinks('[a](x\0y)')[0].url).toBe('x�y');
		});

		test('uses the cleaned destination and title of a reference definition', () => {
			expect(findLinks('[r]\n\n[r]: <a&#32;b> (t\\))')).toMatchObject([{
				url: 'a b',
				title: 't)',
			}]);
		});
	});

	describe('what renders as a link', () => {
		test('a link in a destination is part of the url', () => {
			const source = '[outer]( <a [x](target.pdf) b.pdf> "title")';
			expect(summarize(source)).toStrictEqual([['link', source, 'a [x](target.pdf) b.pdf']]);
		});

		test('a comment in the link text keeps one link', () => {
			const source = '[Chapter <!-- c --> 1](t.pdf)';
			expect(summarize(source)).toStrictEqual([['link', source, 't.pdf']]);
		});

		test('code spans, code blocks, and HTML blocks hold no link', () => {
			expect(findLinks('`[a](b)`')).toStrictEqual([]);
			expect(findLinks('```\n[a](b)\n```')).toStrictEqual([]);
			expect(findLinks('    [a](b)')).toStrictEqual([]);
			expect(findLinks('<div>\n[a](b)\n</div>')).toStrictEqual([]);
		});

		test('raw HTML holds no link', () => {
			expect(findLinks('<span title="[a](b)">x</span>')).toStrictEqual([]);
		});

		test('an escaped bracket opens no link', () => {
			expect(findLinks(String.raw`\[a](b)`)).toStrictEqual([]);
		});

		test('autolinks and footnote references are not reported', () => {
			expect(findLinks('<http://a> www.b.com http://c.d x@y.com [^1]\n\n[^1]: n')).toStrictEqual([]);
		});

		test('a reference without a definition is text', () => {
			expect(findLinks('[x][r] [r]')).toStrictEqual([]);
		});

		test('an image in a footnote reference is dropped with it', () => {
			// The renderer writes an undefined reference back as its source text.
			expect(findLinks('x [^a ![i](u)]')).toStrictEqual([]);
		});

		test('a link before a footnote reference bracket closes leaves it as text', () => {
			// The completed link disables the outer opener, so its `]` is text.
			expect(summarize('[^a [x](u)]')).toStrictEqual([['link', '[x](u)', 'u']]);
		});

		test('a list item that holds only a reference definition closes at its second blank line', () => {
			// GitHub renders the first source as an empty item and an indented code block.
			expect(summarize('- [r]: /u\n\n\n    [y](u)')).toStrictEqual([]);
			expect(summarize('- [r]: /u\n\n    [y](u)')).toStrictEqual([['link', '[y](u)', 'u']]);
		});
	});

	describe('nesting', () => {
		test('an image in a link is reported after the link that contains it', () => {
			const source = '[![i](i.png) more](page.md)';
			expect(summarize(source)).toStrictEqual([
				['link', source, 'page.md'],
				['image', '![i](i.png)', 'i.png'],
			]);
		});

		test('a link in an image description is alt text', () => {
			const source = '![a [l](z) ![j](k)](s)';
			expect(summarize(source)).toStrictEqual([['image', source, 's']]);
		});

		test('a link can contain a link, as cmark-gfm 0.29.0.gfm.13 parses it', () => {
			// `[d]` clears the flag that a completed link sets, so `](e)` closes
			// the outer opener.
			const source = '[a [b](c) [d] ](e)';
			expect(summarize(source)).toStrictEqual([
				['link', source, 'e'],
				['link', '[b](c)', 'c'],
			]);
		});

		test('a link closes every link opener before it', () => {
			expect(summarize('[a [b](c)](d)')).toStrictEqual([['link', '[b](c)', 'c']]);
		});
	});

	describe('offsets in containers', () => {
		test('a blockquote and a list item', () => {
			const source = '> - [a](u)\n>   ![b](v)';
			expect(summarize(source)).toStrictEqual([
				['link', '[a](u)', 'u'],
				['image', '![b](v)', 'v'],
			]);
		});

		test('link text across lines in a blockquote', () => {
			const source = '> [a\n> b](u "t")';
			const [link] = findLinks(source);
			expect(source.slice(link.start, link.end)).toBe('[a\n> b](u "t")');
			expect(source.slice(link.textStart, link.textEnd)).toBe('a\n> b');
		});

		test('a table cell, where the table removes the backslash before a pipe', () => {
			const source = '| a |\n| - |\n| [c](d\\|e) |';
			const [link] = findLinks(source);
			expect(link).toMatchObject({
				url: 'd|e',
				start: 14,
				end: 23,
			});
			if (link.form === 'inline') {
				expect(source.slice(link.destinationStart, link.destinationEnd)).toBe(String.raw`d\|e`);
			}
		});

		test('a heading', () => {
			expect(summarize('## [a](u) ##')).toStrictEqual([['link', '[a](u)', 'u']]);
		});

		test('non-ASCII text before a link', () => {
			const source = 'é 😀 [a](u)';
			const [link] = findLinks(source);
			expect(source.slice(link.start, link.end)).toBe('[a](u)');
		});
	});

	// GitHub adds task-list checkboxes after HTML parsing, so task syntax is
	// ordinary text to the link parser. cmark-gfm's tasklist extension, which
	// the local oracle enables, would turn these markers into checkboxes.
	// See notes/gfm-comments/links.md#task-list-markers.
	describe('task-list markers', () => {
		test('a defined reference wins over task syntax', () => {
			// GitHub probe `task-reference` in tests/fixtures/github-probes.json
			expect(findLinks('- [x] foo\n\n[x]: /u')).toStrictEqual([{
				type: 'link',
				start: 2,
				end: 5,
				textStart: 3,
				textEnd: 4,
				url: '/u',
				title: '',
				form: 'reference',
			}]);
		});

		test('task syntax without a definition is no link', () => {
			expect(findLinks('- [x] foo')).toStrictEqual([]);
		});

		test('a later line of an item keeps its brackets', () => {
			expect(summarize('- a\n\n  1[ [x] ](u)')).toStrictEqual([['link', '[ [x] ](u)', 'u']]);
		});
	});

	describe('footnote definitions', () => {
		test('a referenced definition renders its links', () => {
			const source = 'x[^1]\n\n[^1]: [f](g)';
			expect(summarize(source)).toStrictEqual([['link', '[f](g)', 'g']]);
		});

		test('an unreferenced definition renders nothing', () => {
			expect(findLinks('[^2]: [h](i)')).toStrictEqual([]);
		});

		test('only the first definition of a label renders', () => {
			expect(summarize('x[^1]\n\n[^1]: [a](u)\n\n[^1]: [b](v)')).toStrictEqual([['link', '[a](u)', 'u']]);
		});
	});

	describe('reference expansion budget', () => {
		test('a reference past the cap is text', () => {
			// Each use adds 1,000 bytes, and the cap is 100,000 bytes.
			const source = `${'[r] '.repeat(101)}\n\n[r]: ${'u'.repeat(1000)}`;
			expect(findLinks(source)).toHaveLength(100);
		});
	});
});
