/**
 * Anchors are five lowercase letters. The session mints them from a counter
 * through a bijective permutation of the anchor space, so a minted anchor is
 * unique until the counter reaches the space size. Anchors are addresses, not
 * content hashes: two identical lines never share an anchor.
 */

export const ANCHOR_LEN = 5;
export const ANCHOR_SPACE = 26 ** ANCHOR_LEN;
export const ANCHOR_RE = /^[a-z]{5}$/;

const LETTERS = "abcdefghijklmnopqrstuvwxyz";
// Odd and not a multiple of 13, so it is coprime with 26^5.
const STRIDE = 3_051_757;

/** The anchor at one position of the anchor space. */
export function anchorAt(index: number): string {
	let value = index;
	let anchor = "";
	for (let position = 0; position < ANCHOR_LEN; position++) {
		anchor = LETTERS[value % 26]! + anchor;
		value = Math.floor(value / 26);
	}
	return anchor;
}

/** The position of an anchor in the anchor space, or undefined for a malformed anchor. */
export function anchorPosition(anchor: string): number | undefined {
	if (!ANCHOR_RE.test(anchor)) return undefined;
	let value = 0;
	for (const letter of anchor) value = value * 26 + LETTERS.indexOf(letter);
	return value;
}

/** The anchor for one mint counter value. Distinct counters give distinct anchors. */
export function mintedAnchor(counter: number): string {
	return anchorAt((counter * STRIDE) % ANCHOR_SPACE);
}
