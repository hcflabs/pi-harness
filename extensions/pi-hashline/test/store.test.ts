import assert from "node:assert/strict";
import test from "node:test";
import { decodeText } from "../src/lines.ts";
import { AnchorStore } from "../src/store.ts";

test("a loaded file gets one live anchor per line", () => {
	const store = new AnchorStore();
	const { state } = store.load("/tmp/a.ts", decodeText("one\ntwo\nthree\n"));
	assert.equal(state.anchors.length, 3);
	for (const anchor of state.anchors) {
		assert.equal(store.resolve(anchor)?.path, "/tmp/a.ts");
	}
	assert.equal(new Set(state.anchors).size, 3);
});

test("unchanged lines keep their anchors when a file changes", () => {
	const store = new AnchorStore();
	const first = store.load("/tmp/a.ts", decodeText("one\ntwo\nthree\n")).state;
	const second = store.load("/tmp/a.ts", decodeText("one\ntwo changed\nthree\n")).state;
	assert.equal(second.anchors[0], first.anchors[0]);
	assert.equal(second.anchors[2], first.anchors[2]);
	assert.notEqual(second.anchors[1], first.anchors[1]);
	assert.equal(store.resolve(first.anchors[1]), undefined);
});

test("a changed file drops served anchors that are no longer live", () => {
	const store = new AnchorStore();
	const first = store.load("/tmp/a.ts", decodeText("one\ntwo\n")).state;
	store.serve("/tmp/a.ts", first.anchors);
	const second = store.load("/tmp/a.ts", decodeText("one\nchanged\n")).state;
	assert.equal(store.isServed("/tmp/a.ts", second.anchors[0]), true);
	assert.equal(store.isServed("/tmp/a.ts", first.anchors[1]), false);
});

test("a record replaces the previous anchors for one file only", () => {
	const store = new AnchorStore();
	const a = store.load("/tmp/a.ts", decodeText("one\n")).state;
	const b = store.load("/tmp/b.ts", decodeText("one\n")).state;
	const next = { ...a, content: "changed\n", lines: ["changed"], anchors: [store.mint()] };
	store.setRecord("/tmp/a.ts", next);
	assert.equal(store.resolve(a.anchors[0]), undefined);
	assert.equal(store.resolve(next.anchors[0])?.path, "/tmp/a.ts");
	assert.equal(store.resolve(b.anchors[0])?.path, "/tmp/b.ts");
});

test("undo records are single-level for each file", () => {
	const store = new AnchorStore();
	const before = store.load("/tmp/a.ts", decodeText("one\n")).state;
	const after = { ...before, content: "two\n", lines: ["two"] };
	store.saveUndo("/tmp/a.ts", { path: "/tmp/a.ts", before, after });
	assert.equal(store.undoEntry("/tmp/a.ts")?.before, before);
	store.clearUndo("/tmp/a.ts");
	assert.equal(store.undoEntry("/tmp/a.ts"), undefined);
});

test("clear drops records and undo", () => {
	const store = new AnchorStore();
	const state = store.load("/tmp/a.ts", decodeText("one\n")).state;
	store.saveUndo("/tmp/a.ts", { path: "/tmp/a.ts", before: state, after: state });
	store.clear();
	assert.equal(store.record("/tmp/a.ts"), undefined);
	assert.equal(store.resolve(state.anchors[0]), undefined);
	assert.equal(store.undoEntry("/tmp/a.ts"), undefined);
});
