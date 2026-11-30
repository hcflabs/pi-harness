import assert from "node:assert/strict";
import test from "node:test";
import { ANCHOR_RE, ANCHOR_SPACE, anchorAt, anchorPosition, mintedAnchor } from "../src/anchors.ts";

test("anchors are five lowercase letters and decode back to their position", () => {
	for (const index of [0, 1, 25, 26, 675, ANCHOR_SPACE - 1]) {
		const anchor = anchorAt(index);
		assert.match(anchor, ANCHOR_RE);
		assert.equal(anchorPosition(anchor), index);
	}
	assert.equal(anchorAt(0), "aaaaa");
	assert.equal(anchorPosition("nope"), undefined);
});

test("minted anchors are unique across a large run", () => {
	const seen = new Set<string>();
	for (let counter = 0; counter < 20_000; counter++) {
		const anchor = mintedAnchor(counter);
		assert.match(anchor, ANCHOR_RE);
		assert.equal(seen.has(anchor), false, `duplicate anchor ${anchor} at ${counter}`);
		seen.add(anchor);
	}
});
