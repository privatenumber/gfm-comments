import { glob, readFile } from 'node:fs/promises';

export type Corpus = {
	documents: string[];
	characters: number;
};

/**
 * The Markdown files in this package's `node_modules`, deduplicated by content
 * and read in path order. They change only when the lockfile does, so they
 * are not a fixed workload like `workloads.ts`.
 */
export const loadMarkdownFiles = async () => {
	const root = new URL('../../node_modules/.pnpm/', import.meta.url);
	const paths: string[] = [];
	for await (const file of glob('**/*.md', { cwd: root })) {
		paths.push(file);
	}
	paths.sort();

	const unique = new Set<string>();
	for (const file of paths) {
		unique.add(await readFile(new URL(file, root), 'utf8'));
	}
	return [...unique];
};

/** The files that a benchmarked function's corpus filter keeps, in order. */
export const selectCorpus = (files: string[], inCorpus: (document: string) => boolean): Corpus => {
	const documents = files.filter(inCorpus);
	return {
		documents,
		characters: documents.reduce((sum, document) => sum + document.length, 0),
	};
};

/** Scans each document separately, as a consumer reads one file at a time. */
export const scanCorpus = (documents: string[], find: (source: string) => unknown[]) => {
	let found = 0;
	for (const document of documents) {
		found += find(document).length;
	}
	return found;
};
