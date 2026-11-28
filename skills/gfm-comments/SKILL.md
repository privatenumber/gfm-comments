---
name: gfm-comments
description: Find the HTML comments, links, and images that GitHub renders in a Markdown document, with source offsets. Use when importing gfm-comments, or when code needs the `<!-- -->` comments or the `[text](url)` links of a README or other GitHub Markdown file without matching ones in code blocks, code spans, or link destinations.
---

# gfm-comments

`findComments(source)` returns the comments GitHub renders, sorted by `start`, and their ranges never overlap. It follows cmark-gfm 0.29.0.gfm.13 and GitHub's HTML handling, so a `<!--` in code, a link destination or title, image alt text, a reference definition, escaped text, or an open HTML tag is not returned.

```ts
import { findComments } from 'gfm-comments'

for (const { start, end, contentStart, contentEnd } of findComments(source)) {
    const text = source.slice(contentStart, contentEnd)
}
```

## Comment fields

| Field | Meaning |
|--------|-------------|
| `start`, `end` | Range of the whole comment, from `<!--` to just past its closer |
| `contentStart`, `contentEnd` | Range of the text between `<!--` and the closer |
| `nextLinePrefix` | A prefix to write at the start of a following line so that the new line stays in the same containers, such as `> ` in a blockquote or three spaces for `1. <!-- a -->`; `''` outside containers. It is an editing aid built from the containers, not copied from the document |
| `onCommentLine` | The comment is on an HTML block line whose first content, after spaces and tabs, is a comment |

Offsets are UTF-16 indexes for `String.prototype.slice()`.

## Links and images

`findLinks(source)` returns the inline links, reference links, and images that GitHub renders, sorted by `start`, with the same rules: brackets in code, HTML, a link destination, or an image description are not links. Autolinks and footnote references are not returned.

| Field | Meaning |
|--------|-------------|
| `type` | `'link'` or `'image'` |
| `start`, `end` | Range from `[` or `![` to just past the `)` or last `]` |
| `textStart`, `textEnd` | Range of the text between the brackets |
| `url`, `title` | The values the renderer stores: entities decoded and backslash escapes removed, not percent-encoded |
| `form` | `'inline'` or `'reference'` |
| `destinationStart`, `destinationEnd`, `titleStart`, `titleEnd` | Inline only. Raw ranges, with `<` and `>` or quotes. With no title, both title offsets equal `destinationEnd` |

Ranges can nest: an image in a link's text, or a link in another link's text. To rewrite destinations, sort by `destinationStart` and replace from the last to the first. Do not use the `start` order: an outer link starts before the links in its text, but its destination comes after theirs. A reference link has no destination range; its `url` comes from the definition.

## Pitfalls

- Comments that end at an HTML parse error are returned too, because the browser builds them: `<!-->`, `<!--->`, a comment closed by `--!>`, and a comment that is never closed, which runs to the end of the document. `source.slice(contentEnd, end)` is the closer. It is `''` when GitHub does not close the comment within this stretch of source: the comment runs to the end of the document or of a footnote definition, or up to a footnote definition that GitHub moves to the end of the page. `onCommentLine` does not tell these apart. Check the closer before treating a comment as a closed marker: `source.slice(comment.contentEnd, comment.end) === '-->'` keeps only comments closed by `-->`. Do not use `source.startsWith('-->', comment.contentEnd)`: a comment with an empty closer can stop right before a `-->` that GitHub shows as text.
- To add a line after a comment and keep it in the same blockquote or list, start the line with `comment.nextLinePrefix`. It is built from the containers for editing, not copied from the source, and GitHub does not render it.
- To edit a document, apply replacements from the last comment to the first, so earlier offsets stay valid. This is safe because the ranges never overlap.
- A few rare forms, such as tight-list paragraphs after open raw HTML or a non-ASCII named entity such as `&eacute;` in a link `url`, are read differently than GitHub reads them. See the [known gaps](https://github.com/privatenumber/gfm-comments/blob/develop/notes/gfm-comments/known-gaps.md#known-gaps).
