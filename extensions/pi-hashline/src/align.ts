/**
 * Align an edited file against its previous served lines so unchanged line
 * identities keep their anchors across external edits and formatter rewrites.
 * Matching is fail-closed: ambiguous runs stay unmatched and get new anchors.
 */

const MAX_GAP_CELLS = 1_000_000;

/** Trim-only canon: indentation and trailing whitespace changes keep line identity. */
export function canonLine(line: string): string {
	return line.trim();
}

/**
 * Pair previous and next line indexes. Only pairing pairs on a longest
 * increasing unique-line backbone, then aligns small equal-content gaps.
 */
export function pairLines(previous: readonly string[], next: readonly string[]): Array<number | undefined> {
	const previousCanon = previous.map(canonLine);
	const nextCanon = next.map(canonLine);
	const previousCounts = new Map<string, number[]>();
	const nextCounts = new Map<string, number[]>();
	for (let index = 0; index < previousCanon.length; index++) {
		const key = previousCanon[index]!;
		const list = previousCounts.get(key);
		if (list) list.push(index);
		else previousCounts.set(key, [index]);
	}
	for (let index = 0; index < nextCanon.length; index++) {
		const key = nextCanon[index]!;
		const list = nextCounts.get(key);
		if (list) list.push(index);
		else nextCounts.set(key, [index]);
	}

	const pins: Array<{ previous: number; next: number }> = [];
	for (const [key, previousIndexes] of previousCounts) {
		if (previousIndexes.length !== 1) continue;
		const nextIndexes = nextCounts.get(key);
		if (!nextIndexes || nextIndexes.length !== 1) continue;
		pins.push({ previous: previousIndexes[0]!, next: nextIndexes[0]! });
	}
	pins.sort((left, right) => left.previous - right.previous);
	const backbone = increasingBackbone(pins);

	const pairs = new Array<number | undefined>(next.length);
	const addPair = (previousIndex: number, nextIndex: number): void => {
		pairs[nextIndex] = previousIndex;
	};
	let previousStart = 0;
	let nextStart = 0;
	let previousEnd = previous.length;
	let nextEnd = next.length;
	const boundaries: Array<{ previous: number; next: number }> = [...backbone, { previous: previous.length, next: next.length }];
	for (const pin of boundaries) {
		previousEnd = pin.previous;
		nextEnd = pin.next;
		alignGap(previousCanon, nextCanon, previousStart, previousEnd, nextStart, nextEnd, addPair);
		if (pin.previous < previous.length) addPair(pin.previous, pin.next);
		previousStart = pin.previous + 1;
		nextStart = pin.next + 1;
	}
	return pairs;
}

/** Longest strictly increasing subsequence on the next-line index of sorted pins. */
function increasingBackbone(pins: ReadonlyArray<{ previous: number; next: number }>): Array<{ previous: number; next: number }> {
	if (pins.length === 0) return [];
	const tailValues: number[] = [];
	const tailIndexes: number[] = [];
	const previousPin = new Array<number>(pins.length).fill(-1);
	for (let index = 0; index < pins.length; index++) {
		const value = pins[index]!.next;
		let low = 0;
		let high = tailValues.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (tailValues[middle]! < value) low = middle + 1;
			else high = middle;
		}
		tailValues[low] = value;
		tailIndexes[low] = index;
		if (low > 0) previousPin[index] = tailIndexes[low - 1]!;
	}
	const result: Array<{ previous: number; next: number }> = [];
	for (let index = tailIndexes[tailValues.length - 1]!; index >= 0; index = previousPin[index]!) result.push(pins[index]!);
	return result.reverse();
}

function alignGap(
	previousCanon: readonly string[],
	nextCanon: readonly string[],
	previousStart: number,
	previousEnd: number,
	nextStart: number,
	nextEnd: number,
	addPair: (previousIndex: number, nextIndex: number) => void,
): void {
	const previousLength = previousEnd - previousStart;
	const nextLength = nextEnd - nextStart;
	if (previousLength <= 0 || nextLength <= 0) return;
	let identical = previousLength === nextLength;
	if (identical) {
		for (let offset = 0; offset < previousLength; offset++) {
			if (previousCanon[previousStart + offset] !== nextCanon[nextStart + offset]) {
				identical = false;
				break;
			}
		}
	}
	if (identical) {
		for (let offset = 0; offset < previousLength; offset++) addPair(previousStart + offset, nextStart + offset);
		return;
	}
	if (previousLength * nextLength > MAX_GAP_CELLS) return;
	const width = nextLength + 1;
	const table = new Uint32Array((previousLength + 1) * width);
	for (let row = 1; row <= previousLength; row++) {
		for (let column = 1; column <= nextLength; column++) {
			table[row * width + column] = previousCanon[previousStart + row - 1] === nextCanon[nextStart + column - 1]
				? table[(row - 1) * width + column - 1]! + 1
				: Math.max(table[(row - 1) * width + column]!, table[row * width + column - 1]!);
		}
	}
	let row = previousLength;
	let column = nextLength;
	while (row > 0 && column > 0) {
		if (previousCanon[previousStart + row - 1] === nextCanon[nextStart + column - 1]) {
			addPair(previousStart + row - 1, nextStart + column - 1);
			row--;
			column--;
		} else if (table[(row - 1) * width + column]! >= table[row * width + column - 1]!) {
			row--;
		} else {
			column--;
		}
	}
}
