# gfm-comments

A super fast scanner that finds the HTML comments in GitHub Flavored Markdown, matching what GitHub renders

## Why?

Markdown has syntax rules, and not every `<!--` starts a comment. In a code block, a code span, or a link URL, GitHub shows it as text. `findComments` returns only the comments that GitHub renders, with offsets you can use to read or edit the source.

### Why not a regular expression?

A regular expression sees characters, not Markdown. A `<!--` starts a comment only where Markdown allows raw HTML, so the same characters can be a comment in one place and text in another. A regular expression matches the comment in each of these sources, but GitHub renders none of them as a comment:

````md
```md
<!-- a fenced code block -->
```

    <!-- an indented code block -->

\<!-- escaped -->

[link](<!-- a link destination -->)

![<!-- image alt text -->](image.png)

<span title="<!-- an attribute value -->">text</span>
````

It can also start in the wrong place. Here, a match starts at the `<!--` in the code span and runs to the end of the real comment:

```md
Type `<!--` to start a comment. <!-- a -->
```

`findComments` returns only `<!-- a -->`.

### Why not a Markdown parser?

A Markdown parser knows code from HTML, but it gives raw HTML back as plain text. Whether a `<!--` inside that HTML starts a comment, as in the attribute value above, is decided later, when the browser parses the rendered page. To get the answer from a parser, you must render the whole document to HTML and parse the HTML. That is slow, and the HTML has no positions in the Markdown source, so you can't use them to edit the file.

gfm-comments gets the same answer without rendering the page or building a syntax tree. It follows GitHub's Markdown renderer, [cmark-gfm 0.29.0.gfm.13](https://github.com/github/cmark-gfm/tree/0.29.0.gfm.13), and the way the browser parses the HTML. It scans the source in time that grows linearly with the document and keeps positions in the source. The [design principles](./CONTRIBUTING.md#principles) explain how these choices trade off.

## Usage

### Install

```sh
npm i gfm-comments
```

### Example

```ts
import { findComments } from 'gfm-comments'

const markdown = `Text <!-- a comment -->

Type \`<!--\` to start a comment.

\`\`\`html
<!-- in a code block -->
\`\`\`
`

for (const comment of findComments(markdown)) {
    console.log(comment.start, comment.end, markdown.slice(comment.start, comment.end))
}
// 5 23 <!-- a comment -->
```

Each comment also has the range of its text, without `<!--` and `-->`, a `nextLinePrefix` that keeps a following line in the same containers, and `onCommentLine`, which says whether it is on an HTML block line that starts with a comment. The prefix is an editing aid, not a rendering fact: it is built from the comment's containers to write at the start of a new line, not copied from the document. See the [Node.js API](./docs/node.md).

### Find links

`findLinks` returns the inline and reference links and images that GitHub renders, with the source ranges of each link, its text, and, for an inline link, its raw destination and title. The same rules apply: a link in a code span, a code block, an HTML block, raw HTML, a link destination, or an image description is not a link.

```ts
import { findLinks } from 'gfm-comments'

const markdown = 'See [the guide](<docs/my guide.md> "Guide") and `[not](a-link)`.'

for (const link of findLinks(markdown)) {
    if (link.form === 'inline') {
        console.log(link.type, link.url, markdown.slice(link.destinationStart, link.destinationEnd))
    }
}
// link docs/my guide.md <docs/my guide.md>
```

`url` is the destination as GitHub's renderer stores it, with entities decoded and backslash escapes removed. A named entity whose first decoded byte is not ASCII, such as `&eacute;`, stays as source text, a [known gap](./notes/gfm-comments/known-gaps.md#known-gaps). To rewrite a link, replace the destination range in the source. Autolinks and footnote references are not returned. See the [Node.js API](./docs/node.md#findlinkssource).

### Use cases

HTML comments are hidden when GitHub renders Markdown, so tools use them to store data in a file that still reads normally:

- [comment-mark](https://github.com/privatenumber/comment-mark) updates sections of a README between marker comments, such as `<!-- contributors -->` and `<!-- /contributors -->`.
- [mdeval](https://github.com/privatenumber/mdeval) runs JavaScript written in comments and writes the results into the file.

## Accuracy and speed

`findComments` and `findLinks` are fast because they:

- scan the source in order without building a syntax tree or rendering HTML, and read the blocks a second time only when the document has footnote definitions or its references can reach GitHub's expansion limit
- return at once when the source has no `<!--`, or for `findLinks`, no `[` and `]`. `findComments` also skips detailed inline parsing in text without a `<`, because raw HTML always starts with `<`
- run in time that grows linearly with the size of the document, which tests check on inputs built to be slow

### findComments benchmark

Each approach is checked against GitHub's renderer, cmark-gfm, with the HTML parsed as a browser does.

| Approach | Real files: wrong comments | Edge cases: documents correct | Time for the real files | Source positions |
| --- | --- | --- | --- | --- |
| Regular expression `/<!--[\s\S]*?-->/g` | 15 | 84.2% | 0.37 ms | Yes |
| `findComments` | 0 | 99.997% | 12.8 ms | Yes |
| [micromark](https://github.com/micromark/micromark) to HTML, then [parse5](https://github.com/inikulin/parse5) | 0 | 99.46% | 1,050 ms | No |

- **Real files** are the 128 Markdown files in this package's `node_modules` that contain `<!--`. GitHub renders 264 comments in them. The regular expression also finds 15 examples in fenced code blocks, spread across 6 files. Rendering and parsing finds the right comments, but it is about 80 times slower than `findComments`.
- **Edge cases** are 120,000 generated documents that mix comments with tables, links, reference definitions, autolinks, footnotes, code, and raw HTML. Real files rarely have these mixes, but each one changes which `<!--` is a comment.
  - `findComments` differs from cmark-gfm in 4 of them. All 4 are [footnote labels](./notes/gfm-comments/footnotes.md#footnotes) that this cmark-gfm version reads differently from GitHub. 3 of them were sent to GitHub, and GitHub agrees with `findComments` on each. The remaining [known gaps](./notes/gfm-comments/known-gaps.md#known-gaps) are rarer forms.
  - micromark follows the CommonMark specification rather than cmark-gfm's code, so it differs from GitHub's renderer in 644 documents, mostly around autolinks and raw HTML.
  - Documents with SVG and MathML are left out, because GitHub handles their HTML differently from the HTML standard, so a standard parser can't give the expected answer.

Measured on an Apple M2 Max with Node.js 26.13.0. Run the real files with `pnpm bench --function findComments`, and the edge cases with `pnpm oracle:compare --approach <scanner|regex|micromark> --seed 7`, after building the renderer with `pnpm oracle:build`.

### findLinks benchmark

Each approach returns the type and URL of each link and image, and these are checked against the links and images in the tree of GitHub's renderer, cmark-gfm. Autolinks are left out, because `findLinks` does not return them.

| Approach | Real files: wrong links | Edge cases: documents correct | Time for the real files | Source positions |
| --- | --- | --- | --- | --- |
| Regular expression `/(!?)\[([^\]]*)\]\(\s*<?([^)\s>]*)>?(?:\s+["'(][^)]*)?\)/g` | 5,701 | 91.5% | 4.45 ms | Yes |
| `findLinks` | 0 | 99.993% | 66.6 ms | Yes |
| [marked](https://github.com/markedjs/marked) | 0 | 98.98% | 183 ms | No |
| [mdast-util-from-markdown](https://github.com/syntax-tree/mdast-util-from-markdown) with [mdast-util-gfm](https://github.com/syntax-tree/mdast-util-gfm) | 0 | 99.15% | 2,180 ms | Yes |

- **Real files** are the 638 Markdown files in this package's `node_modules` that contain `[` and `]`. GitHub renders 22,907 links and images in them. The regular expression finds 552 links that GitHub does not render and misses 5,149. It can't match reference links, and the real files have 4,092 of them. marked and mdast find the same links as `findLinks`, and mdast's source offsets equal `findLinks`'s for all of them, but mdast builds a syntax tree and is about 33 times slower.
- **Edge cases** are 160,000 generated documents that mix links with tables, reference definitions, footnotes, code, raw HTML, entities, escapes, and containers.
  - `findLinks` differs from cmark-gfm in 11 of them. All 11 have `&eacute;` in a URL or title, a named entity that `findLinks` leaves as text, a [known gap](./notes/gfm-comments/known-gaps.md#known-gaps). `findLinks` is also checked on titles here, and the others only on types and URLs.
  - marked differs in 1,634 documents, 1,303 of them with footnotes. mdast differs in 1,365, mostly in tables with `\|` in a reference label (560) and in documents with footnotes (438).

Measured on an Apple M2 Max with Node.js 26.13.0. Run the real files with `pnpm bench --function findLinks`, and the edge cases with `pnpm oracle:links --approach <findLinks|regex|marked|mdast> --seed 7`, after building the renderer with `pnpm oracle:build`.

## Documentation

- [Node.js API](./docs/node.md): the `findComments` and `findLinks` functions and the fields of each result
- [Agent skill](./skills/gfm-comments/SKILL.md): teaches coding agents how to use gfm-comments. pnpm links [agent skills](https://pnpm.io/agent-skills) into your project after you approve them.
