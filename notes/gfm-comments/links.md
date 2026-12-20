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

## Other link extractors

`pnpm bench` and `pnpm oracle:links --approach` compare `findLinks` with a regular expression, [marked](https://github.com/markedjs/marked), and [mdast-util-from-markdown](https://github.com/syntax-tree/mdast-util-from-markdown) with [mdast-util-gfm](https://github.com/syntax-tree/mdast-util-gfm), the parser behind remark. These two are chosen because link tools use them. [markdown-link-check](https://github.com/tcort/markdown-link-check) 3.15.0 reads links with markdown-link-extractor 4.0.4, which depends on `marked`, and [linkinator](https://github.com/JustinBeckwith/linkinator) 8.1.0 also depends on `marked`. [remark-validate-links](https://github.com/remarkjs/remark-validate-links) 13.1.0 runs on mdast. These versions and dependencies are from `npm view` on 2026-11-29. Of the parsers, only mdast gives source offsets.

**Grading.** Each approach returns the type and url of each link and image, and these are compared with the oracle's links and images per document as a multiset. Autolinks are left out on both sides, because `findLinks` does not report them. In marked, an autolink is a `link` token whose `raw` does not start with `[`. In mdast, it is a `link` node without a position, which the GFM literal autolink extension creates, or one whose source does not start with `[`. mdast keeps reference links as `linkReference` and `imageReference` nodes, so they are resolved through the first `definition` with the same `identifier`.

**Results on 2026-11-29** (marked 18.3.0, mdast-util-from-markdown 2.1.0, mdast-util-gfm 3.1.0, Node.js 26.13.0, Apple M2 Max). The first four rows are from `pnpm bench --function findLinks` and `pnpm oracle:links --approach <name> --seed 7`, at a load average of about 2 to 4. Their times are from after the [cleaning fast path](./performance.md#findlinks-cleaning-fast-path-2026-11-29). Their real files are the 638 `.md` files in `node_modules` that contain `[` and `]`, with 5,031,874 characters and 22,907 links and images, and their time is mitata's mean. The markdown-it 15.0.3 and commonmark 0.31.2 rows are from a scratch run earlier the same day, at a load average of about 1.6. Their real files are the 636 files from before `marked` became a devDependency and added its own Markdown files, with 5,026,253 characters and 22,884 links and images, and their time is the median of 7 rounds. The generated documents are 20,000 per set at seed 7. Each count is the number of wrong or missing links:

| Approach | Real files | `linkforms` | `refs` | `links` | `rich` | `tables` | `footnotes` | Real files, time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Regular expression | 5,701 | 3,961 | 7,588 | 952 | 9 | 5,082 | 1,472 | 4.45 ms |
| `findLinks` | 0 | 22 | 0 | 0 | 0 | 0 | 0 | 66.6 ms |
| marked | 0 | 644 | 0 | 37 | 4 | 221 | 1,084 | 183 ms |
| mdast | 0 | 324 | 297 | 30 | 0 | 693 | 240 | 2,180 ms |
| markdown-it (scratch run) | 16 | 4,023 | 45 | 762 | 6 | not run | not run | 219 ms |
| commonmark.js (scratch run) | 390 | 4,023 | 7 | 759 | 8 | not run | not run | 98 ms |

The other two sets, `foreign` and `autolink`, have no wrong or missing links for the first four approaches.

The generated counts of the first four rows equal the scratch run's; on the real files, the regular expression went from 5,683 to 5,701 because marked's README added 23 links, 18 of which it gets wrong. On the real files, mdast's start and end offsets equal `findLinks`'s for all 22,907 links. The real files cannot separate `findLinks`, marked, and mdast, so the generated documents carry the accuracy comparison. The 22 `findLinks` mismatches in `linkforms` are the named-entity gap in [Known gaps](./known-gaps.md#known-gaps).

**Rejected: markdown-it and commonmark.js.** Both percent-encode the destination before they store it (`normalizeLink` in markdown-it and `normalizeURI` in commonmark.js), so `&eacute;` becomes `%C3%A9`. A url comparison then grades encoding, not which links exist, which explains most of their `linkforms` and `links` mismatches. Neither gives inline source offsets, and marked already represents the parsers without offsets. commonmark.js also has no autolink flag, so its counts include extension autolinks. Reconsider them if the grading compares positions or decoded URLs.

`pnpm bench --function findLinks` reproduces the real-file counts, times, and the offset comparison. `pnpm oracle:links --approach <findLinks|regex|marked|mdast> --seed 7` prints the wrong or missing links of each set on its run lines, by type and url, and its summary counts documents with any mismatch. For `findLinks`, the summary also compares titles: its 11 `linkforms` mismatches hold the 22 wrong or missing links above. Both need `pnpm oracle:build`. The scratch script behind the markdown-it and commonmark.js rows is not kept.

## Performance

Measured on 2026-11-28 on an Apple M2 Max with Node.js 26.13.0, at a load average of about 11.

**`findComments`.** `pnpm bench:ab -- develop . --rounds=300` gave a corpus ratio of 1.004 and ratios of 0.971 to 1.003 on the synthetic workloads, with 0 of 135 inputs differing. That is within the noise floor in [Comparing two versions](./performance.md#comparing-two-versions). The optional `found` parameter adds a check per bracket and per closed link, and nothing else.

**`findLinks`.** `pnpm bench:time` on 2026-11-29, at a load average of about 2, gave these medians. Each function has its own corpus, as [bench/functions.ts](../../bench/functions.ts) defines, so each corpus row has one time:

| Input | Characters | `findLinks` | `findComments` | Links |
| --- | ---: | ---: | ---: | ---: |
| `findLinks` corpus, 638 files with `[` and `]` | 5,031,874 | 83.66 ms | | 22,907 |
| `findComments` corpus, 128 files with `<!--` | 1,882,743 | | 9.31 ms | |
| `inline-links` workload | 70,856 | 1.54 ms | 0.71 ms | 1,500 |
| `reference-links` workload | 102,201 | 6.43 ms | 3.47 ms | 1,799 |
| `bracket-text` workload | 115,119 | 7.09 ms | 3.56 ms | 500 |
| `container-links` workload | 95,039 | 3.39 ms | 1.51 ms | 2,420 |
| `escaped-destinations` workload | 74,089 | 2.15 ms | 0.67 ms | 2,400 |

`pnpm bench:time --function findLinks` measured the `findLinks` corpus at 75.56 ms about three minutes earlier, so the corpus time moved by about 10% between two runs at this load. The [findLinks baseline](./performance.md#findlinks-baseline-2026-11-29) has the full output and the CPU profile. In a scratch check, doubling the repetition count of each of the four link workloads, which multiplies its characters by 2.01 to 2.02, multiplied both functions' times by 2.00 to 2.13.

The [cleaning fast path](./performance.md#findlinks-cleaning-fast-path-2026-11-29) later made the `findLinks` corpus about 14% faster.

`findLinks` is slower than `findComments` on real files because it lexes every block that has brackets, while `findComments` skips blocks without `<` and documents without `<!--`. A document without `[` and `]` costs one `includes` call.

**Adversarial inputs.** On 1 MB inputs, `findLinks` took 46 to 119 ms for repeated `[a](`, `[a](<`, `[a](b "`, `[x][y]`, `[^a [x](u)]`, `[a [b](c) [d] ](e)`, nested brackets, table cells with `\|`, and 262,144 uses of one reference. The slowest was the reference uses at 119 ms. Time grew linearly: 54, 95, and 182 ms at 0.5, 1, and 2 MB for the reference uses, and 39, 79, and 157 ms for the table cells. The [scaling tests](../../tests/specs/scaling.ts) lock linear growth for `findLinks` too.

**Bundle size.** `pnpm size` went from 51,617 to 53,738 bytes minified and from 20,088 to 20,815 bytes gzip, and the budget moved to 54,810 and 21,230. A bundle that imports only `findComments` grew by 363 bytes minified and 109 bytes gzip, from 47,727 to 48,090 and from 18,452 to 18,561, because `lexInline` and `createLinkTailMatcher` now carry the `found` path and `inlineRanges`. The rest of `src/links.ts` is removed from that bundle.
