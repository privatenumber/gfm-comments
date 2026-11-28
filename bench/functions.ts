/**
 * The package exports that the benchmarks measure, and how each one selects
 * its corpus and compares outputs. Every `pnpm bench*` entry point takes a
 * repeatable `--function <name>` option that selects from this list.
 */

/**
 * A result from either A/B side. The fields are read only through `digest`,
 * so a field rename does not break the comparison where `digest` ignores
 * names.
 */
export type Find = (source: string) => Array<Record<string, unknown>>;

export type BenchFunction = {

	/** The export name in `src/index.ts`. */
	name: 'findComments' | 'findLinks';

	/** What one result is, for the count column of a table. */
	unit: 'comments' | 'links';

	/** Whether a Markdown file in `node_modules` joins this function's corpus. */
	inCorpus: (document: string) => boolean;

	/** A string that is equal for two results exactly when they are the same. */
	digest: (results: Array<Record<string, unknown>>) => string;
};

export const benchFunctions: BenchFunction[] = [
	{
		name: 'findComments',
		unit: 'comments',
		inCorpus: document => document.includes('<!--'),
		// Values in declaration order, so a rename such as `startsLine` to
		// `onCommentLine` still compares against an older ref.
		digest: comments => JSON.stringify(comments.map(comment => Object.values(comment))),
	},
	{
		name: 'findLinks',
		unit: 'links',
		inCorpus: document => document.includes('[') && document.includes(']'),
		// An inline link has range fields that a reference link lacks, so the
		// fields are compared by name, in sorted order.
		digest: links => JSON.stringify(links.map(
			link => Object.keys(link).sort().map(key => [key, link[key]]),
		)),
	},
];

/** The functions named by `--function`, in registry order, or all of them. */
export const selectFunctions = (names: string[] | undefined) => {
	if (names === undefined) {
		return benchFunctions;
	}
	const validNames = benchFunctions.map(benchFunction => benchFunction.name);
	for (const name of names) {
		if (!validNames.includes(name as BenchFunction['name'])) {
			throw new Error(`Unknown function ${name}. Functions: ${validNames.join(', ')}`);
		}
	}
	return benchFunctions.filter(benchFunction => names.includes(benchFunction.name));
};
