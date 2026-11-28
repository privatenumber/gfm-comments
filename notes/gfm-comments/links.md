# findLinks

`findLinks(source)` reports the inline links, reference links, and images that GitHub renders, with source ranges. It was added on 2026-11-28 for a consumer that rewrites link destinations in Markdown files. The [Node.js API](../../docs/node.md#findlinkssource) documents the fields.

## Reuse the scanner's link parser

**Decision: `findLinks` runs the same block and inline phases as `findComments`, with no second link parser.** The inline phase already resolves every link and image as `handle_close_bracket` does, because a link destination, a title, and an image description can hide a `<!--` ([Inline phase](./inline-and-links.md#inline-phase)). A second parser would have to match the same cmark-gfm rules and would drift from the first.

[src/links.ts](../../src/links.ts) does one block pass with the scanner's `lexBlocks`. It keeps the text blocks that have both `[` and `]` (`filter.hasBrackets`), the reference definitions, and the footnote definitions. When the document has definitions, `createReferenceBudget` replays the blocks once, as [findComments does](./reference-budget.md#reference-expansion-budget), to find the reference lookups that fail at GitHub's expansion cap and the footnote definitions that a reference uses. Each kept block is then lexed with `lexInline` and an extra `found` array, and the offsets in the joined block text are mapped back to the source.

`lexInline` takes `found` as an optional seventh parameter. Each bracket opener records the length of `found` when it opens. When a link or image closes, the inline phase pushes a record. An image first truncates `found` to its opener's length, because links in an image description render as `alt` text. A footnote reference truncates it too: a defined reference renders as its number, and an undefined one as its source text, so the links in its label never render. `findComments` passes no array, and its output and timing do not change (see [Verification](#verification)).

A block without `[` and `]` is never lexed, and a document without both returns at once.

## What is reported

- **Rendered links and images only.** Brackets in code spans, code blocks, HTML blocks, raw HTML, link destinations and titles, reference definitions, and image descriptions are text. A footnote definition that no reference uses does not render, so its links are not reported. Only the first definition of a label renders, as for comments.
- **Nested ranges.** An image can be in a link's text. cmark-gfm 0.29.0.gfm.13 also nests links: a completed link disables the openers before it, but a later `[d]` that is not a link clears that state, so `](e)` in `[a [b](c) [d] ](e)` closes the outer opener. The oracle's tree has both links. Results are sorted by `start`, so the outer link comes first.
- **No autolinks or footnote references.** Decision (2026-11-28): leave out `<https://a>`, `www.a`, bare URLs, email autolinks, and `[^1]`. The first consumer edits bracket links only, and these forms have no text, destination, or title range in the same shape. Adding them later is a new `type` value, not a change to the existing fields. Revisit when a consumer needs them.

## Task-list markers

**Decision (2026-11-28): follow GitHub, not cmark-gfm's tasklist extension.** Task syntax such as `[x]` is ordinary text to `findLinks`, so `- [x] foo` with a `[x]: /u` definition reports a reference link. On GitHub, a defined reference wins over task syntax: the probe `task-reference` rendered `- [x] item\n\n[x]: /url` as `<li><a href="/url">x</a> item</li>`. The [task-list checkbox and attribute boundary](./github-oracle.md#task-list-checkbox-and-attribute-boundary) probes and GitHub's archived `task_list` filter support the inference that GitHub adds checkboxes after HTML parsing. The local oracle's tasklist extension instead turns the marker into a checkbox before inline parsing, so [links mode](./github-oracle.md#links-mode) leaves that extension out.

The extension also reads later lines of an open item: in `- a\n\n  1[ [x] ](u)`, it drops `1[ ` and leaves no link. `findLinks` reports `[ [x] ](u)` there. That follows from the same mechanism but was not probed on GitHub.

## Offsets

Offsets are UTF-16 indexes into the source. The joined block text drops container prefixes such as `> ` and list indentation, so a link whose text spans lines in a blockquote has a source range that includes the next line's `> `.

In a table, the table extension removes the backslash before an escaped pipe before inline parsing ([`unescape_pipes`](https://github.com/github/cmark-gfm/blob/0.29.0.gfm.13/extensions/table.c#L150-L169)). The mapping gives the removed backslash to the pipe that follows it: a range that starts at the pipe starts at the backslash, and a range that ends before the pipe ends before the backslash. So the destination range of `[c](d\|e)` in a cell is `d\|e`, and `url` is `d|e`.

An inline link without a title gets `titleStart === titleEnd === destinationEnd`. Spaces between the destination and `)` are in neither range.

## url and title

`url` and `title` are the values that the link node stores: `cmark_clean_url` and `cmark_clean_title` ([`inlines.c`](https://github.com/github/cmark-gfm/blob/0.29.0.gfm.13/src/inlines.c#L868-L909)), from [render/link.ts](../../src/render/link.ts). They are not escaped for HTML or percent-encoded for an `href`. NUL and lone surrogates become U+FFFD, as the renderer reads its input.

Named entities decode only through the scanner's [entity table](./github-oracle.md#entity-table), which holds the 49 names whose first decoded byte is ASCII. This is a [known gap](./known-gaps.md#known-gaps) for `findLinks`:

- `&eacute;`, `&copy;`, `&nbsp;`, and the other 2,076 names whose first decoded byte is not ASCII stay as their source text in `url` and `title`.
- `&nvlt;`, `&bne;`, and `&nvgt;` decode to their ASCII first byte and U+FFFD, because the table keeps only the byte the tokenizer reads.

**Rejected for now: a full entity table.** All 2,125 names would add about 18.5 KB minified and 11 KB gzip to the bundle of a `findLinks` consumer, on a bundle of about 20.8 KB gzip. `findComments` consumers would not pay for it if only `links.ts` imports it. Named non-ASCII entities in link destinations and titles are rare: the oracle fuzz finds only the ones that the `linkforms` set writes on purpose. Revisit when a real document needs one.

## Browser state is not modeled

`findLinks` reports the links in cmark-gfm's tree. When raw HTML leaves a tag, attribute value, or comment open, the browser reads the following output, including a link, as part of it, and the page shows no link. For example, in `<span title="` followed by `[a](u)`, the link's `<a href="u">` is inside the attribute value until its first quote. `findComments` models this state because it decides where comments are, but `findLinks` does not: the link node exists in the renderer's output, and a consumer that edits a destination changes that output either way. A consumer that needs only the links a reader can click would need this state.

## Verification

**Oracle (2026-11-28).** `batch.c` has a `links` mode that walks cmark-gfm's tree and prints each link and image outside an image description, with its url and title ([links mode](./github-oracle.md#links-mode)). `pnpm oracle:links` compares them with `findLinks` on every fragment set and the link-only `linkforms` set, 20,000 documents per seed, and checks the range invariants.

| Fragment set | Seed 7 | Seed 11 | Seed 23 |
| --- | ---: | ---: | ---: |
| `foreign` | 0 | 0 | 0 |
| `tables` | 0 | 0 | 0 |
| `refs` | 0 | 0 | 0 |
| `links` | 0 | 0 | 0 |
| `autolink` | 0 | 0 | 0 |
| `footnotes` | 0 | 0 | 0 |
| `rich` | 0 | 0 | 0 |
| `linkforms` | 11 | 20 | 10 |

Every `linkforms` mismatch has `&eacute;` in the url or title, the entity gap above. The `linkforms` counts include its multi-line title and `\\|` fragments, which reach the [range invariant](./github-oracle.md#links-mode) cases where the source differs from the block text. There were 0 errors and 0 invariant violations. With footnotes, the renderer moves definitions to the end of the tree, so those documents compare as sorted sets. The [findLinks tests](../../tests/specs/find-links.ts) were each checked against the oracle's url and title.

**comrak cross-check.** The oracle compares types, urls, and titles, not positions. cmark-gfm 0.29.0.gfm.13's inline source positions are approximate, so `compare-links.ts --comrak` checks `start` and `end` against comrak 0.54.0's `sourcepos`. comrak is a different implementation, so a disagreement is a lead, not a failure.

On 2026-11-28, comrak disagreed on 20,004 of the 480,000 documents: on `tables` 2,043, 1,987, and 1,988 for seeds 7, 11, and 23; on `refs` 2,828, 2,875, and 2,850; on `links` 32, 39, and 39; on `footnotes` 337, 361, and 315; on `rich` 6, 2, and 3; on `linkforms`, before its multi-line title and `\\|` fragments were added, 1,403, 1,477, and 1,419; and on `foreign` and `autolink` 0. A scratch classifier matched each link to a comrak node by (line, byte column) and put every disagreement in one of these classes:

| Class | Documents | Example | Cause |
| --- | ---: | --- | --- |
| Definition line shift | 17,628 | `[r]: /u\n[r]`: comrak gives `1:1-1:3`, the definition; the link is at `2:1-2:3` | A position bug that comrak shares with cmark-gfm: 0.29.0.gfm.13 `--sourcepos` also reports this link at `1:1-1:3`. After reference definitions are stripped from the start of a paragraph, each later inline is reported one line early for each definition line |
| Shift and a column off by an indent | 2,049 | `\n\n[r]: /u\n !][[R]` | The same bug, with the column also off by a paragraph line's leading spaces |
| Short end on a multi-line link | 61 | `[x](a\n)`: comrak ends at `1:5`; the `)` is at `2:1` | comrak bug in the end position of an inline that spans lines. cmark-gfm 0.29.0.gfm.13 is also wrong here, differently: it reports `1:1-1:7`, past the end of line 1 |
| Shift and short end | 13 | | Both bugs |
| Different set of links | 253 | `(![x]([x]( )`: cmark-gfm has an image at 1-12; comrak has a link at 6-12 | comrak's parse differs from cmark-gfm 0.29.0.gfm.13, mostly in nested brackets, destinations with brackets, and footnote reference labels. In each, cmark-gfm has as many links as `findLinks` reports, and the oracle compared their types, urls, and titles with 0 mismatches |

No disagreement was left unclassified, and none was a `findLinks` range error. These position bugs move comrak's position, not ours: in each sample, `source.slice(start, end)` of the `findLinks` range is the link's source text. For the 253 parse differences, comrak cannot check positions; the range invariants still hold for them.

comrak 1.2.0 fixes both position bugs: on 2026-11-28 it reported `2:1-2:3` for `[r]: /u\n[r]` and `1:1-2:1` for `[x](a\n)`. A later cross-check should use 1.2.0 or newer, so that its disagreements are leads rather than known comrak bugs.

**`findComments` is unchanged.** `pnpm oracle:compare` gives the same counts as before: `foreign` 19, 27, and 23, `footnotes` 4, 3, and 2, `rich` 0, 4, and 1, and 0 on the other sets.

## Performance

Measured on 2026-11-28 on an Apple M2 Max with Node.js 26.13.0, at a load average of about 11.

**`findComments`.** `pnpm bench:ab -- develop . --rounds=300` gave a corpus ratio of 1.004 and ratios of 0.971 to 1.003 on the synthetic workloads, with 0 of 135 inputs differing. That is within the noise floor in [Comparing two versions](./performance.md#comparing-two-versions). The optional `found` parameter adds a check per bracket and per closed link, and nothing else.

**`findLinks`.** A scratch script timed medians of alternating rounds:

| Input | Characters | `findLinks` | `findComments` | Links |
| --- | ---: | ---: | ---: | ---: |
| Corpus, 128 files with `<!--` | 1,882,743 | 32.3 ms | 10.8 ms | 11,491 |
| Every `.md` file in `node_modules`, 676 files | 5,090,948 | 74.7 ms | 12.3 ms | 22,884 |
| `inline-links` workload | 70,856 | 1.47 ms | 1.27 ms | 1,500 |

`findLinks` is slower than `findComments` on real files because it lexes every block that has brackets, while `findComments` skips blocks without `<` and documents without `<!--`. A document without `[` and `]` costs one `includes` call.

**Adversarial inputs.** On 1 MB inputs, `findLinks` took 46 to 119 ms for repeated `[a](`, `[a](<`, `[a](b "`, `[x][y]`, `[^a [x](u)]`, `[a [b](c) [d] ](e)`, nested brackets, table cells with `\|`, and 262,144 uses of one reference. The slowest was the reference uses at 119 ms. Time grew linearly: 54, 95, and 182 ms at 0.5, 1, and 2 MB for the reference uses, and 39, 79, and 157 ms for the table cells. The [scaling tests](../../tests/specs/scaling.ts) lock linear growth for `findLinks` too.

**Bundle size.** `pnpm size` went from 51,617 to 53,738 bytes minified and from 20,088 to 20,815 bytes gzip, and the budget moved to 54,810 and 21,230. A bundle that imports only `findComments` grew by 363 bytes minified and 109 bytes gzip, from 47,727 to 48,090 and from 18,452 to 18,561, because `lexInline` and `createLinkTailMatcher` now carry the `found` path and `inlineRanges`. The rest of `src/links.ts` is removed from that bundle.
