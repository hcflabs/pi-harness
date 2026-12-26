import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import type { HashlineConfig } from "../src/config.ts";
import { createInsertTool, createReplaceTool, createUndoTool } from "../src/edit.ts";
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
	const replace = createReplaceTool(store, config);
	const insert = createInsertTool(store, config);
	const undo = createUndoTool(store, config);
	const readResult = await runTool(read, { path: "a.ts" }, directory);
	const anchors = rowAnchors(textOf(readResult));
	return { directory, file, store, replace, insert, undo, anchors };
}

test("replace rewrites a range and keeps the anchors of untouched lines", async (t) => {
	const { directory, file, store, replace, anchors } = await setup(t, "one\ntwo\nthree\nfour\n");
	const result = await runTool(replace, { remove_from: anchors[1], remove_to: anchors[2], text: "TWO\nTHREE" }, directory);
	const text = textOf(result);
	assert.equal(await readFile(file, "utf8"), "one\nTWO\nTHREE\nfour\n");
	assert.match(text, /^Replaced lines 2-3 with 2 lines in a\.ts\./);
	assert.match(text, /\n [a-z]{5}│one\n-[a-z]{5}│two\n-[a-z]{5}│three\n\+[a-z]{5}│TWO\n\+[a-z]{5}│THREE\n [a-z]{5}│four/);
	assert.equal(store.resolve(anchors[0]!)?.line, 0);
	assert.equal(store.resolve(anchors[3]!)?.line, 3);
	assert.equal(store.resolve(anchors[1]!), undefined);
});

test("replace reports a reversed range and applies it in document order", async (t) => {
	const { directory, file, replace, anchors } = await setup(t, "one\ntwo\nthree\n");
	const result = await runTool(replace, { remove_from: anchors[2], remove_to: anchors[0], text: "X" }, directory);
	assert.equal(await readFile(file, "utf8"), "X");
	assert.match(textOf(result), /\[H_RANGE_REVERSED\]/);
});

test("replace reports no change when the text matches the range", async (t) => {
	const { directory, replace, anchors } = await setup(t, "one\ntwo\n");
	const result = await runTool(replace, { remove_from: anchors[0], remove_to: anchors[0], text: "one" }, directory);
	assert.match(textOf(result), /^No changes made/);
});

test("replace rejects a NUL byte before writing", async (t) => {
	const { directory, file, replace, anchors } = await setup(t, "one\n");
	await assert.rejects(
		runTool(replace, { remove_from: anchors[0], remove_to: anchors[0], text: "a\u0000b" }, directory),
		(error: unknown) => error instanceof HashlineError && error.code === "E_BAD_SHAPE",
	);
	assert.equal(await readFile(file, "utf8"), "one\n");
});

test("replace keeps a byte order mark and CRLF line endings", async (t) => {
	const { directory, file, replace, anchors } = await setup(t, "\uFEFFone\r\ntwo\r\n");
	await runTool(replace, { remove_from: anchors[0], remove_to: anchors[0], text: "ONE" }, directory);
	assert.equal(await readFile(file, "utf8"), "\uFEFFONE\r\ntwo\r\n");
});

test("replace can empty a file", async (t) => {
	const { directory, file, replace, anchors } = await setup(t, "one\ntwo\n");
	await runTool(replace, { remove_from: anchors[0], remove_to: anchors[1], text: "" }, directory);
	assert.equal(await readFile(file, "utf8"), "");
});

test("replace refuses an anchor that was never served", async (t) => {
	const directory = await workspace(t);
	await fixture(directory, "a.ts", "one\ntwo\nthree\n");
	const store = new AnchorStore();
	const read = createAnchoredReadTool(store);
	const replace = createReplaceTool(store, config);
	const result = await runTool(read, { path: "a.ts", limit: 1 }, directory);
	const served = rowAnchors(textOf(result));
	const all = store.anchorsOf(join(directory, "a.ts"));
	await assert.rejects(
		runTool(replace, { remove_from: served[0], remove_to: all[2] }, directory),
		(error: unknown) => error instanceof HashlineError && error.code === "E_RANGE_STALE" && error.rows.length === 3,
	);
});

test("replace refreshes anchors after an external change and the retry succeeds", async (t) => {
	const { directory, file, replace, anchors } = await setup(t, "one\ntwo\nthree\n");
	await writeFile(file, "one\nCHANGED\nthree\n", "utf8");
	const error = await runTool(replace, { remove_from: anchors[1], remove_to: anchors[1], text: "two" }, directory).catch((caught: unknown) => caught);
	assert.ok(error instanceof HashlineError);
	assert.equal(error.code, "E_STALE_ANCHOR");
	const fresh = rowAnchors(error.rows.join("\n"));
	assert.equal(fresh.length, 3);
	const retried = await runTool(replace, { remove_from: fresh[1], remove_to: fresh[1], text: "two" }, directory);
	assert.equal(await readFile(file, "utf8"), "one\ntwo\nthree\n");
});

test("replace refuses a path that does not own the anchors", async (t) => {
	const directory = await workspace(t);
	await fixture(directory, "a.ts", "one\n");
	await fixture(directory, "b.ts", "two\n");
	const store = new AnchorStore();
	const read = createAnchoredReadTool(store);
	const replace = createReplaceTool(store, config);
	const a = rowAnchors(textOf(await runTool(read, { path: "a.ts" }, directory)));
	await assert.rejects(
		runTool(replace, { remove_from: a[0], remove_to: a[0], text: "x", path: "b.ts" }, directory),
		(error: unknown) => error instanceof HashlineError && error.code === "E_PATH_MISMATCH",
	);
});

test("insert adds lines without removing the anchor line", async (t) => {
	const { directory, file, insert, anchors } = await setup(t, "one\ntwo\n");
	const result = await runTool(insert, { anchor: anchors[0], direction: "after", text: "inserted" }, directory);
	assert.equal(await readFile(file, "utf8"), "one\ninserted\ntwo\n");
	assert.match(textOf(result), /^Inserted 1 lines after line 1 in a\.ts\./);
	assert.match(textOf(result), /\n [a-z]{5}│one\n\+[a-z]{5}│inserted\n [a-z]{5}│two/);
});

test("insert with empty text adds one blank line", async (t) => {
	const { directory, file, insert, anchors } = await setup(t, "one\ntwo\n");
	await runTool(insert, { anchor: anchors[0], direction: "after", text: "" }, directory);
	assert.equal(await readFile(file, "utf8"), "one\n\ntwo\n");
});

test("undo restores the content and the anchors of the last edit", async (t) => {
	const { directory, file, store, replace, undo, anchors } = await setup(t, "one\ntwo\nthree\n");
	await runTool(replace, { remove_from: anchors[1], remove_to: anchors[1], text: "TWO" }, directory);
	const result = await runTool(undo, { path: "a.ts" }, directory);
	assert.equal(await readFile(file, "utf8"), "one\ntwo\nthree\n");
	assert.equal(store.resolve(anchors[1]!)?.line, 1);
	assert.match(textOf(result), /^Undid the last edit in a\.ts\./);
	assert.match(textOf(result), /\n\+[a-z]{5}│two/);
});

test("undo refuses when the file changed after the edit", async (t) => {
	const { directory, file, replace, undo, anchors } = await setup(t, "one\n");
	await runTool(replace, { remove_from: anchors[0], remove_to: anchors[0], text: "two" }, directory);
	await writeFile(file, "other\n", "utf8");
	await assert.rejects(
		runTool(undo, { path: "a.ts" }, directory),
		(error: unknown) => error instanceof HashlineError && error.code === "E_UNDO_STALE",
	);
});

test("undo without a record reports E_UNDO_NONE", async (t) => {
	const { directory, undo } = await setup(t, "one\n");
	await assert.rejects(
		runTool(undo, { path: "a.ts" }, directory),
		(error: unknown) => error instanceof HashlineError && error.code === "E_UNDO_NONE",
	);
});

test("replace accepts a Unicode-space path that owns the anchors", async (t) => {
	const directory = await workspace(t);
	await fixture(directory, "会議　メモ.md", "one\ntwo\n");
	const store = new AnchorStore();
	const read = createAnchoredReadTool(store);
	const replace = createReplaceTool(store, config);
	const anchors = rowAnchors(textOf(await runTool(read, { path: "会議　メモ.md" }, directory)));
	await runTool(replace, { remove_from: anchors[0], remove_to: anchors[0], text: "ONE", path: "会議　メモ.md" }, directory);
	assert.equal(await readFile(join(directory, "会議　メモ.md"), "utf8"), "ONE\ntwo\n");
});

test("replace rebases over separated external changes without a retry", async (t) => {
	const { directory, file, replace, anchors } = await setup(t, "one\ntwo\nthree\nfour\nfive\n");
	await writeFile(file, "ONE\ntwo\nTHREE\nfour\nfive\n", "utf8");
	const result = await runTool(replace, { remove_from: anchors[3], remove_to: anchors[3], text: "FOUR" }, directory);
	assert.equal(await readFile(file, "utf8"), "ONE\ntwo\nTHREE\nFOUR\nfive\n");
	assert.match(textOf(result), /\[H_FILE_CHANGED\]/);
});

test("replace tolerates a formatter indentation change", async (t) => {
	const { directory, file, replace, anchors } = await setup(t, "one\n  two\nthree\n");
	await writeFile(file, "one\n    two\nthree\n", "utf8");
	await runTool(replace, { remove_from: anchors[1], remove_to: anchors[1], text: "  TWO" }, directory);
	assert.equal(await readFile(file, "utf8"), "one\n  TWO\nthree\n");
});