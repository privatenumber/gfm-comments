/**
 * Fixed workloads that isolate one Markdown construct each. They are built
 * from explicit repetition counts, never from the lockfile or randomness, so
 * the same source is used on every run and on every git ref.
 */
export type Workload = {
	name: string;
	source: string;
};

const commentDense = Array.from({ length: 1500 }, (_, index) => `Paragraph ${index} with an inline <!-- note ${index} --> and **strong** text.\n\n<!-- block ${index} -->\n\n`).join('');

const blockquoteList = Array.from({ length: 800 }, (_, index) => {
	const depth = 1 + (index % 4);
	const prefix = '> '.repeat(depth);
	return [
		`${prefix}- item ${index} <!-- q${index} -->`,
		`${prefix}  - nested **item** [link](/${index})`,
		prefix,
		`${prefix}> quoted <!-- r${index} -->`,
		'',
	].join('\n');
}).join('\n');

const tableColumns = 6;
const tableHeader = [
	`| ${Array.from({ length: tableColumns }, (_, column) => `h${column}`).join(' | ')} |`,
	`| ${Array.from({ length: tableColumns }, (_, column) => (column % 2 === 0 ? '---:' : ':---')).join(' | ')} |`,
].join('\n');
const tableRow = (row: number) => `| ${Array.from({ length: tableColumns }, (_, column) => `cell ${row}.${column} <!-- t${row}.${column} -->`).join(' | ')} |`;
const tableRows = Array.from({ length: 700 }, (_, row) => tableRow(row)).join('\n');
const tables = `${tableHeader}\n${tableRows}\n`;

const inlineLinks = `${Array.from({ length: 500 }, (_, index) => `Paragraph <!-- l${index} --> with [link ${index}](/u/${index}) and ![image](/i/${index}.png), <https://example.com/${index}>, www.example.com/${index}, and [reference][r].\n\n`).join('')}[r]: /reference\n`;

const htmlBlocks = Array.from({ length: 400 }, (_, index) => [
	`<div class="block-${index}" data-index="${index}">`,
	`<!-- h${index} -->`,
	`<p>Text <!-- i${index} --> with <span title="a">markup</span>.</p>`,
	'</div>',
	'',
	'<details>',
	`<summary>s${index}</summary>`,
	'',
	`<!-- d${index} -->`,
	'',
	'</details>',
	'',
	(index % 10 === 0 ? `<svg><![CDATA[ > <!-- svg${index} --> ]]></svg>\n` : ''),
].join('\n')).join('\n');

const adversarialNesting = `${[
	'<!-- start -->',
	'*a '.repeat(3000),
	'_b '.repeat(3000),
	`${'['.repeat(2000)}x`,
	`${'<svg>'.repeat(500)}${'</svg>'.repeat(500)}`,
	'<!-- end -->',
	"<div title='",
	'`x` '.repeat(1000),
	`<span ${'data-x="1" '.repeat(500)}>`,
].join('\n\n')}\n`;

const words = ['the', 'scanner', 'reads', 'markdown', 'without', 'building', 'a', 'tree', 'and', 'reports', 'comments'];
const sentence = (paragraph: number, index: number) => {
	const length = 12 + ((paragraph + index) % 7);
	const text = Array.from({ length }, (_, word) => words[(paragraph * 3 + index * 5 + word) % words.length]).join(' ');
	return `${text}.`;
};
const paragraphText = (paragraph: number) => Array.from({ length: 4 }, (_, index) => sentence(paragraph, index)).join(' ');
const longPlainText = `${Array.from({ length: 900 }, (_, paragraph) => {
	const comment = paragraph % 100 === 0 ? `<!-- plain ${paragraph} --> ` : '';
	return `${comment}${paragraphText(paragraph)}`;
}).join('\n\n')}\n`;

// Each chunk defines three labels, one a case-insensitive duplicate whose
// first definition wins, and uses them as full, collapsed, and shortcut
// references, before and after their definitions, next to undefined labels.
const referenceLinks = Array.from({ length: 360 }, (_, index) => [
	`Before: [next ${index}][ref ${index + 1}] and ![image ${index}][ref ${index}]. <!-- r${index} -->`,
	'',
	`[ref ${index}]: /r/${index} "Title ${index}"`,
	`[angle ${index}]: <a b/${index}> 'Angle ${index}'`,
	`[REF ${index}]: /duplicate/${index}`,
	'',
	`Full [text ${index}][ref ${index}], collapsed [angle ${index}][], shortcut [ref ${index}], undefined [missing ${index}][nowhere ${index}] and [missing ${index}].`,
	'',
].join('\n')).join('\n');

// Brackets that are not links: task-list markers, indexes, footnotes, and
// shortcut references without a definition, with one real link per chunk.
const bracketText = Array.from({ length: 500 }, (_, index) => [
	`- [ ] task ${index} reads a[${index}] and b[i][j] <!-- b${index} -->`,
	`- [x] done ${index}, see the note[^n${index}] and [not a link]`,
	'',
	`Text with array[0] = value[1], [brackets] [and more], and [a link](/b/${index}).`,
	'',
	`[^n${index}]: Footnote ${index} with [brackets] inside.`,
	'',
].join('\n')).join('\n');

// Links and images in tables, blockquotes, and nested lists, including link
// text and image descriptions that cross lines under `> ` prefixes.
const containerLinks = Array.from({ length: 220 }, (_, index) => [
	'| name | link | image |',
	'| --- | --- | --- |',
	String.raw`| a\|b ${index} | [cell ${index}](/c/${index}) | ![image](/i/${index}.png "t") <!-- c${index} --> |`,
	String.raw`| [x\|y](/p/${index}) | [ref ${index}] | text |`,
	'',
	`> Quote ${index} with [a link`,
	`> that crosses](/q/${index}) lines and ![an image`,
	`> description](/qi/${index}.png) <!-- q${index} -->`,
	'',
	`- item [one](/l/${index})`,
	`  - nested [two](/l2/${index})`,
	`    - deeper ![three](/l3/${index}.png)`,
	'',
	`> - quoted list [four](/l4/${index})`,
	`>   > nested quote [five](/l5/${index})`,
	'',
	`[ref ${index}]: /d/${index}`,
	'',
].join('\n')).join('\n');

// Destinations and titles that `cmark_clean_url` and `cmark_clean_title`
// rewrite: named, decimal, and hex entities, backslash escapes, and `<...>`.
const escapedDestinations = Array.from({ length: 300 }, (_, index) => [
	`[named ${index}](/a?b=1&amp;c=2&lt;${index}&gt; "T &quot;${index}&quot;") [decimal](/d&#35;${index} 'T &#39;${index}')`,
	String.raw`[hex](/h&#x41;${index} (T &#x42;)) [escape](/e\(${index}\)\_x "T \"${index}\"") <!-- e${index} -->`,
	`[angle](</a b/${index}> "t") ![image](<i m g/${index}.png> 'alt') [empty](<>) [bare]()`,
	'',
].join('\n')).join('\n');

export const workloads: Workload[] = [
	{
		name: 'comment-dense',
		source: commentDense,
	},
	{
		name: 'blockquote-list',
		source: blockquoteList,
	},
	{
		name: 'tables',
		source: tables,
	},
	{
		name: 'inline-links',
		source: inlineLinks,
	},
	{
		name: 'html-blocks',
		source: htmlBlocks,
	},
	{
		name: 'adversarial-nesting',
		source: adversarialNesting,
	},
	{
		name: 'long-plain-text',
		source: longPlainText,
	},
	{
		name: 'reference-links',
		source: referenceLinks,
	},
	{
		name: 'bracket-text',
		source: bracketText,
	},
	{
		name: 'container-links',
		source: containerLinks,
	},
	{
		name: 'escaped-destinations',
		source: escapedDestinations,
	},
];
