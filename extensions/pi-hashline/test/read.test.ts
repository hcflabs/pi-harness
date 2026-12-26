import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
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

test("read keeps a leading @ in paths and does not fall back to the stripped path", async (t) => {
	const directory = await workspace(t);
	await mkdir(join(directory, "@types"), { recursive: true });
	await mkdir(join(directory, "types"), { recursive: true });
	await writeFile(join(directory, "@types", "global.d.ts"), "literal-at\n", "utf8");
	await writeFile(join(directory, "types", "global.d.ts"), "stripped\n", "utf8");
	const store = new AnchorStore();
	const tool = createAnchoredReadTool(store);
	const result = await runTool(tool, { path: "@types/global.d.ts" }, directory);
	assert.match(textOf(result), /^[a-z]{5}│literal-at$/m);
	assert.doesNotMatch(textOf(result), /stripped/);
	assert.equal(store.resolve(rowAnchors(textOf(result))[0]!)?.path, join(directory, "@types", "global.d.ts"));
});

test("read keeps Unicode spaces in a name as written", async (t) => {
	const directory = await workspace(t);
	await writeFile(join(directory, "会議　メモ.md"), "unicode-space\n", "utf8");
	const store = new AnchorStore();
	const tool = createAnchoredReadTool(store);
	const result = await runTool(tool, { path: "会議　メモ.md" }, directory);
	assert.match(textOf(result), /^[a-z]{5}│unicode-space$/m);
	assert.equal(store.resolve(rowAnchors(textOf(result))[0]!)?.path, join(directory, "会議　メモ.md"));
});

test("read finds a plain-space file when the path has a Unicode space or macOS spelling", async (t) => {
	const directory = await workspace(t);
	await writeFile(join(directory, "notes a.md"), "plain-space\n", "utf8");
	await writeFile(join(directory, "Capture d’écran.txt"), "curly\n", "utf8");
	await writeFile(join(directory, "Shot 1.00.00 AM.md"), "narrow\n", "utf8");
	const store = new AnchorStore();
	const tool = createAnchoredReadTool(store);
	assert.match(textOf(await runTool(tool, { path: "notes　a.md" }, directory)), /^[a-z]{5}│plain-space$/m);
	assert.match(textOf(await runTool(tool, { path: "Capture d'écran.txt" }, directory)), /^[a-z]{5}│curly$/m);
	assert.match(textOf(await runTool(tool, { path: "Shot 1.00.00\u202FAM.md" }, directory)), /^[a-z]{5}│narrow$/m);
});

test("direct call error for edit names replace and insert", () => {
	const store = new AnchorStore();
	const tool = createAnchoredReadTool(store);
	assert.match(tool.directCallError?.("edit", {} as never) ?? "", /replace or insert/);
	assert.equal(tool.directCallError?.("bash", {} as never), undefined);
});