import assert from "node:assert/strict";
import test from "node:test";
import { pairLines } from "../src/align.ts";
import { decodeText } from "../src/lines.ts";
import { AnchorStore } from "../src/store.ts";

test("alignment preserves unique lines across separated changes", () => {
	const previous = ["one", "two", "three", "four", "five"];
	const next = ["ONE", "two", "THREE", "four", "five"];
	const pairs = pairLines(previous, next);
	assert.equal(pairs[1], 1);
	assert.equal(pairs[3], 3);
	assert.equal(pairs[4], 4);
	assert.equal(pairs[0], undefined);
	assert.equal(pairs[2], undefined);
});

test("separated external edits keep unchanged interior anchors", () => {
	const store = new AnchorStore();
	const first = store.load("/tmp/a.ts", decodeText("one\ntwo\nthree\nfour\nfive\n")).state;
	const second = store.load("/tmp/a.ts", decodeText("ONE\ntwo\nTHREE\nfour\nfive\n")).state;
	assert.equal(second.anchors[1], first.anchors[1]);
	assert.equal(second.anchors[3], first.anchors[3]);
	assert.equal(second.anchors[4], first.anchors[4]);
	assert.notEqual(second.anchors[0], first.anchors[0]);
	assert.notEqual(second.anchors[2], first.anchors[2]);
});

test("formatter indentation keeps anchors", () => {
	const store = new AnchorStore();
	const first = store.load("/tmp/a.ts", decodeText("function a() {\n  return 1;\n}\n")).state;
	const second = store.load("/tmp/a.ts", decodeText("function a() {\n    return 1;\n}\n")).state;
	assert.deepEqual(second.anchors, first.anchors);
});

test("unchanged duplicate runs keep anchors", () => {
	const store = new AnchorStore();
	const first = store.load("/tmp/a.ts", decodeText("a\na\nb\n")).state;
	const second = store.load("/tmp/a.ts", decodeText("a\na\nc\n")).state;
	assert.equal(second.anchors[0], first.anchors[0]);
	assert.equal(second.anchors[1], first.anchors[1]);
	assert.notEqual(second.anchors[2], first.anchors[2]);
});
