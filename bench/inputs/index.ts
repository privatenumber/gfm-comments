import { scanCorpus, type Corpus } from './corpus.ts';
import { workloads } from './workloads.ts';

type Find = (source: string) => unknown[];

export type Input = {
	name: string;
	characters: number;
	run: (find: Find) => number;
};

/** The corpus plus the fixed workloads, named and sized for a results table. */
export const createInputs = (corpus: Corpus): Input[] => [
	{
		name: 'corpus',
		characters: corpus.characters,
		run: find => scanCorpus(corpus.documents, find),
	},
	...workloads.map(workload => ({
		name: workload.name,
		characters: workload.source.length,
		run: (find: Find) => find(workload.source).length,
	})),
];
