import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import type { HashlineConfig } from "../src/config.ts";
import { createTransferTool } from "../src/copy-move.ts";
import { createUndoTool } from "../src/edit.ts";
import { HashlineError } from "../src/errors.ts";
import { createAnchoredReadTool } from "../src/read.ts";
import { AnchorStore } from "../src/store.ts";
import { fixture, rowAnchors, runTool, textOf, workspace } from "./support.ts";

const config = (): HashlineConfig => ({ enabled: true, diffContextLines: 1 });

async function setup(t: Parameters<typeof workspace>[0], content: string) {
	const directory = await workspace(t);
	const file = await fixture(directory, "a.ts", content);
	const store = new AnchorStore();
	const read = createAnchoredReadTool(store);
	const copy = createTransferTool("copy", store, config);
	const move = createTransferTool("move", store, config);
	const undo = createUndoTool(store, config);
	const anchors = rowAnchors(textOf(await runTool(read, { path: "a.ts" }, directory)));
	return { directory, file, store, read, copy, move, undo, anchors };
}

test("copy duplicates an anchored line and serves fresh anchors", async (t) => {
	const { directory, file, store, copy, anchors } = await setup(t, "one\ntwo\nthree\n");
	const result = await runTool(copy, { from: anchors[1], to: anchors[1], anchor: anchors[2], direction: "after" }, directory);
	assert.equal(await readFile(file, "utf8"), "one\ntwo\nthree\ntwo\n");
	assert.match(textOf(result), /^Copied 1 line from a\.ts to line 4 in a\.ts\./);
	assert.equal(store.resolve(anchors[0]!)?.line, 0);
	const added = [...textOf(result).matchAll(/^\+([a-z]{5})│two$/gm)].map((match) => match[1]!);
	assert.equal(added.length, 1);
	assert.equal(store.resolve(added[0]!)?.line, 3);
});

test("copy inserts a range from another file before a destination anchor", async (t) => {
	const { directory, store, copy, read } = await setup(t, "a1\na2\n");
	const b = await fixture(directory, "b.ts", "b1\nb2\n");
	const aAnchors = rowAnchors(textOf(await runTool(read, { path: "a.ts" }, directory)));
	const bAnchors = rowAnchors(textOf(await runTool(read, { path: "b.ts" }, directory)));
	const result = await runTool(copy, { from: aAnchors[0], to: aAnchors[1], anchor: bAnchors[1], direction: "before" }, directory);
	assert.equal(await readFile(joinPath(directory, "a.ts"), "utf8"), "a1\na2\n");
	assert.equal(await readFile(b, "utf8"), "b1\na1\na2\nb2\n");
	const text = textOf(result);
	assert.match(text, /^Copied 2 lines from a\.ts to line 2 in b\.ts\./);
	const added = [...text.matchAll(/^\+([a-z]{5})│a[12]$/gm)].map((match) => match[1]!);
	assert.equal(added.length, 2);
	for (const anchor of added) assert.equal(store.resolve(anchor)?.path, b);
});

test("move relocates an anchored range inside one file", async (t) => {
	const { directory, file, store, move, anchors } = await setup(t, "one\ntwo\nthree\nfour\n");
	const result = await runTool(move, { from: anchors[0], to: anchors[0], anchor: anchors[2], direction: "after" }, directory);
	assert.equal(await readFile(file, "utf8"), "two\nthree\none\nfour\n");
	const text = textOf(result);
	assert.match(text, /^Moved 1 line to line 3 in a\.ts\./);
	assert.match(text, /^Moved lines 1-1 out of a\.ts\./m);
	assert.equal(store.resolve(anchors[0]!), undefined);
	const added = [...text.matchAll(/^\+([a-z]{5})│one$/gm)].map((match) => match[1]!);
	assert.equal(added.length, 1);
	assert.equal(store.resolve(added[0]!)?.line, 2);
});

test("move transfers anchored lines between files and records both undos", async (t) => {
	const { directory, store, move, undo, read } = await setup(t, "a1\na2\n");
	const b = await fixture(directory, "b.ts", "b1\n");
	const aAnchors = rowAnchors(textOf(await runTool(read, { path: "a.ts" }, directory)));
	const bAnchors = rowAnchors(textOf(await runTool(read, { path: "b.ts" }, directory)));
	const result = await runTool(move, { from: aAnchors[0], to: aAnchors[0], anchor: bAnchors[0], direction: "after" }, directory);
	assert.equal(await readFile(joinPath(directory, "a.ts"), "utf8"), "a2\n");
	assert.equal(await readFile(b, "utf8"), "b1\na1\n");
	const text = textOf(result);
	assert.match(text, /^Moved 1 line to line 2 in b\.ts\./);
	assert.match(text, /^Removed moved lines 1-1 from a\.ts\./m);
	assert.equal(store.resolve(aAnchors[0]!), undefined);
	await runTool(undo, { path: "a.ts" }, directory);
	assert.equal(await readFile(joinPath(directory, "a.ts"), "utf8"), "a1\na2\n");
	assert.equal(await readFile(b, "utf8"), "b1\na1\n");
});

test("move refuses a destination anchor inside the source range", async (t) => {
	const { directory, move, anchors } = await setup(t, "one\ntwo\nthree\n");
	await assert.rejects(
		runTool(move, { from: anchors[0], to: anchors[1], anchor: anchors[1], direction: "after" }, directory),
		(error: unknown) => error instanceof HashlineError && error.code === "E_BAD_SHAPE",
	);
});

test("copy rejects stale anchors after a changed line", async (t) => {
	const { directory, copy, file, anchors } = await setup(t, "one\ntwo\n");
	const { writeFile } = await import("node:fs/promises");
	await writeFile(file, "ONE\ntwo\n", "utf8");
	await assert.rejects(
		runTool(copy, { from: anchors[0], to: anchors[0], anchor: anchors[1], direction: "after" }, directory),
		(error: unknown) => error instanceof HashlineError && error.code === "E_STALE_ANCHOR",
	);
});

function joinPath(directory: string, name: string): string {
	return `${directory}/${name}`;
}
