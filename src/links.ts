import { createBlockFilter } from './block/filter.ts';
import { lexBlocks } from './block/index.ts';
import { createReferenceBudget } from './budget.ts';
import { type InlineLink, lexInline } from './inline/index.ts';
import { joinText } from './inline/text.ts';
import { normalizeLabel } from './references/label.ts';
import { normalizeInput } from './render/escape.ts';
import { cleanTitle, cleanUrl, type LinkTarget } from './render/link.ts';

export type Link = {

	/** Whether the renderer writes an `<a href>` or an `<img>` element. */
	type: 'link' | 'image';

	/** The offset of the `[`, or of the `!` of an image. */
	start: number;

	/** The offset after the `)` of an inline link, or after the last `]` of a reference link. */
	end: number;

	/** The range of the link text or image description, between the brackets. */
	textStart: number;
	textEnd: number;

	/**
	 * The destination as the renderer stores it (`cmark_clean_url`): without
	 * `<` and `>`, with entities decoded and backslash escapes removed, and
	 * before the `href` is percent-encoded.
	 */
	url: string;

	/** The title as the renderer stores it (`cmark_clean_title`), or `''`. */
	title: string;
} & (
	| {

		/** `[text](destination "title")`. */
		form: 'inline';

		/**
		 * The range of the raw destination, with any `<` and `>`. It is empty
		 * only for a bare empty destination, as in `[a]()`; `[a](<>)` gives
		 * `<>`.
		 */
		destinationStart: number;
		destinationEnd: number;

		/**
		 * The range of the raw title, with its delimiters. Both equal
		 * `destinationEnd` when there is no title.
		 */
		titleStart: number;
		titleEnd: number;
	}
	| {

		/** `[text][label]`, `[label][]`, or `[label]`, resolved by a reference definition. */
		form: 'reference';
	}
);

type Footnote = {
	label: string;
	rendered: boolean;
};

type Block = {
	segments: number[];
	unescapePipes: boolean;
	footnote: Footnote | undefined;
};

// The number of values in the sorted `values` that are less than `value`.
const countBelow = (values: number[], value: number) => {
	let low = 0;
	let high = values.length;
	while (low < high) {
		const middle = Math.floor((low + high) / 2);
		if (values[middle] < value) {
			low = middle + 1;
		} else {
			high = middle;
		}
	}
	return low;
};

/**
 * Finds the links and images that GitHub renders when it displays `source` as
 * Markdown, sorted by `start`. Offsets are UTF-16 indexes into `source`.
 *
 * Ranges can nest: an image can be in a link's text, and a link can be in
 * another link's text, as cmark-gfm 0.29.0.gfm.13 parses
 * `[a [b](c) [d] ](e)`. Nothing in an image description is reported, because
 * it renders as the image's alt text.
 *
 * Inline and reference links are reported, with the rules of GitHub's
 * renderer: brackets in code spans, raw HTML, link destinations, code blocks,
 * and HTML blocks are text; a reference needs a definition, and GitHub's cap
 * on the bytes that references add can make one fail; and links in a footnote
 * definition render only when the definition is referenced. Autolinks and
 * footnote references are not reported.
 */
export const findLinks = (source: string): Link[] => {
	if (!source.includes('[') || !source.includes(']')) {
		return [];
	}

	const labels = new Map<string, LinkTarget>();
	const footnoteLabels = new Map<string, Footnote>();
	const openFootnotes: Footnote[] = [];
	const blocks: Block[] = [];
	const filter = createBlockFilter(source, false);
	lexBlocks(source, {
		html: () => {},
		generated: () => {},
		wantsCode: () => false,
		// Without both brackets, a block holds no link and makes no lookup that
		// the reference budget counts.
		text: (segments, _nextLinePrefix, unescapePipes) => {
			if (segments.length > 0 && filter.hasBrackets(segments)) {
				blocks.push({
					segments,
					unescapePipes,
					footnote: openFootnotes.at(-1),
				});
			}
		},
		definition: (label, destination, title) => {
			const normalized = normalizeLabel(label);
			if (normalized && !labels.has(normalized)) {
				labels.set(normalized, {
					destination,
					title,
				});
			}
		},
		footnoteStart: (label) => {
			openFootnotes.push({
				label: label.replaceAll('\0', '�'),
				rendered: false,
			});
		},
		// The first definition with each label wins, as in `findComments`.
		footnoteEnd: () => {
			const footnote = openFootnotes.pop()!;
			const normalized = normalizeLabel(footnote.label);
			if (normalized && !footnoteLabels.has(normalized)) {
				footnoteLabels.set(normalized, footnote);
			}
		},
	});
	if (blocks.length === 0) {
		return [];
	}

	// The budget pass also marks the referenced footnote definitions, which
	// are the ones that render.
	const failures = footnoteLabels.size > 0 || labels.size > 0
		? createReferenceBudget(source, labels, footnoteLabels.size > 0
			? {
				find: label => footnoteLabels.get(normalizeLabel(label)),
				count: (footnote) => {
					footnote.rendered = true;
				},
			}
			: undefined)
		: undefined;

	const results: Link[] = [];
	const found: InlineLink[] = [];
	for (const { segments, unescapePipes, footnote } of blocks) {
		if (footnote && !footnote.rendered) {
			continue;
		}
		// Lookups are numbered per block, as the budget pass recorded them.
		const blockFailures = failures?.get(segments[0]);
		let lookupOrdinal = 0;
		const lookupLabel = (label: string) => {
			const failed = blockFailures?.has(lookupOrdinal);
			lookupOrdinal += 1;
			return failed ? undefined : labels.get(normalizeLabel(label));
		};
		const textStarts: number[] = [];
		const removed: number[] = [];
		const text = joinText(source, segments, textStarts, unescapePipes, removed);
		// Maps an offset in `text` to `source`. A backslash that the table
		// extension removed before a pipe belongs to the pipe, so an offset at
		// the pipe maps to the backslash.
		const toSource = (offset: number) => {
			const line = countBelow(textStarts, offset + 1) - 1;
			const lineStart = textStarts[line];
			const shift = countBelow(removed, offset) - countBelow(removed, lineStart);
			return segments[line * 2] + offset - lineStart + shift;
		};
		found.length = 0;
		lexInline(text, () => {}, lookupLabel, undefined, undefined, undefined, found);
		for (const link of found) {
			const { target } = link;
			const common = {
				type: link.image ? 'image' : 'link',
				start: toSource(link.start),
				end: toSource(link.end),
				textStart: toSource(link.textStart),
				textEnd: toSource(link.textEnd),
				url: normalizeInput(cleanUrl(target.destination)),
				title: normalizeInput(cleanTitle(target.title)),
			} as const;
			if (link.ranges) {
				const [destinationStart, destinationEnd, titleStart, titleEnd] = link.ranges;
				results.push({
					...common,
					form: 'inline',
					destinationStart: toSource(destinationStart),
					destinationEnd: toSource(destinationEnd),
					titleStart: toSource(titleStart),
					titleEnd: toSource(titleEnd),
				});
			} else {
				results.push({
					...common,
					form: 'reference',
				});
			}
		}
	}
	// Blocks arrive in source order, and a link closes after the links and
	// images in its text, so only nested ranges are out of order.
	return results.sort((a, b) => a.start - b.start);
};
