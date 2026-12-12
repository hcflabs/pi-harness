import assert from "node:assert/strict";
import test from "node:test";
import { HashlineError } from "../src/errors.ts";
import { createAnchoredReadTool } from "../src/read.ts";
import { AnchorStore } from "../src/store.ts";
import { fixture, rowAnchors, runTool, textOf, workspace } from "./support.ts";

test("read serves one anchor row per line", async (t) => {
	const directory = await workspace(t);
	await fixture(directory, "a.ts", "function hello() {\n  console.log(\"world\");\n}\n");
	const store = new AnchorStore();
	const tool = createAnchoredReadTool(store);
	const result = await runTool(tool, { path: "a.ts" }, directory);
	const text = textOf(result);
	const rows = text.split("\n");
	assert.equal(rows.length, 3);
	assert.match(rows[0]!, /^[a-z]{5}│function hello\(\) \{$/);
	assert.match(rows[1]!, /^[a-z]{5}│ {2}console\.log\("world"\);$/);
	assert.equal(rowAnchors(text).length, 3);
	assert.equal(store.resolve(rowAnchors(text)[0]!)?.path, `${directory}/a.ts`);
});

test("read accepts an anchor as the offset", async (t) => {
	const directory = await workspace(t);
	await fixture(directory, "a.ts", "one\ntwo\nthree\n");
	const store = new AnchorStore();
	const tool = createAnchoredReadTool(store);
	const first = await runTool(tool, { path: "a.ts" }, directory);
	const anchors = rowAnchors(textOf(first));
	const second = await runTool(tool, { path: "a.ts", offset: anchors[1] }, directory);
	assert.match(textOf(second), /^[a-z]{5}│two\n[a-z]{5}│three/);
});

test("read reports how to continue after a limit", async (t) => {
	const directory = await workspace(t);
	await fixture(directory, "a.ts", "one\ntwo\nthree\n");
	const store = new AnchorStore();
	const tool = createAnchoredReadTool(store);
	const result = await runTool(tool, { path: "a.ts", limit: 1 }, directory);
	const text = textOf(result);
	const anchors = rowAnchors(text);
	assert.match(text, /\[2 more lines in file\. Use offset=[a-z]{5} to continue\.\]$/);
	assert.equal(anchors.length, 1, "only served rows carry anchors");
});

test("read serves one empty-line row for an empty file", async (t) => {
	const directory = await workspace(t);
	await fixture(directory, "empty.txt", "");
	const store = new AnchorStore();
	const tool = createAnchoredReadTool(store);
	const result = await runTool(tool, { path: "empty.txt" }, directory);
	assert.match(textOf(result), /^[a-z]{5}│$/);
});

test("read replaces an oversized line with a marker that keeps its anchor", async (t) => {
	const directory = await workspace(t);
	await fixture(directory, "long.txt", `${"x".repeat(60 * 1024)}\n`);
	const store = new AnchorStore();
	const tool = createAnchoredReadTool(store);
	const result = await runTool(tool, { path: "long.txt" }, directory);
	const text = textOf(result);
	assert.match(text, /^[a-z]{5}│\[Line 1 is .*exceeds 50\.0KB; content not shown\./);
	assert.equal(rowAnchors(text).length, 1);
});

test("read reports a missing file and a directory with stable codes", async (t) => {
	const directory = await workspace(t);
	const store = new AnchorStore();
	const tool = createAnchoredReadTool(store);
	await assert.rejects(runTool(tool, { path: "missing.ts" }, directory), (error: unknown) => error instanceof HashlineError && error.code === "E_NOT_FOUND");
	await assert.rejects(runTool(tool, { path: "." }, directory), (error: unknown) => error instanceof HashlineError && error.code === "E_IS_DIRECTORY");
});

test("read rejects a stale anchor offset", async (t) => {
	const directory = await workspace(t);
	await fixture(directory, "a.ts", "one\ntwo\n");
	const store = new AnchorStore();
	const tool = createAnchoredReadTool(store);
	await assert.rejects(
		runTool(tool, { path: "a.ts", offset: "zzzzz" }, directory),
		(error: unknown) => error instanceof HashlineError && error.code === "E_STALE_ANCHOR",
	);
});

test("read accepts a numeric string offset and limit as line numbers", async (t) => {
	const directory = await workspace(t);
	await fixture(directory, "a.ts", "one\ntwo\nthree\n");
	const store = new AnchorStore();
	const tool = createAnchoredReadTool(store);
	const result = await runTool(tool, { path: "a.ts", offset: "2", limit: "1" }, directory);
	assert.match(textOf(result), /^[a-z]{5}│two\n/);
});
