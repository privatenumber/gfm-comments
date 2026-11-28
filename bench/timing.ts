/**
 * Times `findComments` and `findLinks` on their `node_modules` corpora and on
 * the fixed workloads in `inputs/workloads.ts`. It needs no oracle build,
 * unlike `bench/index.ts`, which also grades them against cmark-gfm.
 *
 * Usage: pnpm bench:time [--function <findComments|findLinks>]... [--rounds=100]
 */
import { parseArgs } from 'node:util';
import * as library from '../src/index.ts';
import { selectFunctions } from './functions.ts';
import { loadMarkdownFiles, scanCorpus, selectCorpus } from './inputs/corpus.ts';
import { createInputs } from './inputs/index.ts';
import {
	formatMilliseconds, formatNanosecondsPerCharacter, formatNumber, formatRow,
	median, printEnvironment, scriptArgs,
} from './utils/report.ts';

const { values } = parseArgs({
	args: scriptArgs(),
	options: {
		function: {
			type: 'string',
			multiple: true,
		},
		rounds: {
			type: 'string',
			default: '100',
		},
	},
});
const benchFunctions = selectFunctions(values.function);
const rounds = Number(values.rounds);
if (!Number.isInteger(rounds) || rounds < 5) {
	throw new Error('--rounds must be an integer of at least 5');
}

const files = await loadMarkdownFiles();
printEnvironment();
console.log(`rounds ${rounds}, warmup at least 250 ms per input`);

const measure = (run: () => number) => {
	const warmupStart = performance.now();
	let warmupRuns = 0;
	while (performance.now() - warmupStart < 250 || warmupRuns < 3) {
		run();
		warmupRuns += 1;
	}

	const times: number[] = [];
	let found = 0;
	for (let round = 0; round < rounds; round += 1) {
		const start = performance.now();
		found = run();
		times.push(performance.now() - start);
	}
	return {
		times,
		found,
	};
};

const widths = [24, 11, 11, 10, 10, 9];

for (const benchFunction of benchFunctions) {
	const find = library[benchFunction.name];
	const corpus = selectCorpus(files, benchFunction.inCorpus);
	const inputs = createInputs(corpus);
	console.log('');
	console.log(benchFunction.name);
	console.log(`corpus ${corpus.documents.length} files, ${formatNumber(corpus.characters)} characters, ${formatNumber(scanCorpus(corpus.documents, find))} ${benchFunction.unit}`);
	console.log('');
	console.log(formatRow(['input', 'chars', 'median', 'min', 'ns/char', benchFunction.unit], widths));
	for (const input of inputs) {
		const { times, found } = measure(() => input.run(find));
		const middle = median(times);
		const minimum = Math.min(...times);
		console.log(formatRow([
			input.name,
			formatNumber(input.characters),
			formatMilliseconds(middle),
			formatMilliseconds(minimum),
			formatNanosecondsPerCharacter(middle, input.characters),
			formatNumber(found),
		], widths));
	}
}
