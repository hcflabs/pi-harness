import assert from "node:assert/strict";
import test from "node:test";
import { createOutlineTool } from "../src/outline.ts";
import { AnchorStore } from "../src/store.ts";
import { fixture, runTool, textOf, workspace } from "./support.ts";

test("outline returns anchored declaration rows for a script", async (t) => {
	const directory = await workspace(t);
	await fixture(directory, "a.ts", [
		"import { x } from './x';",
		"export function one() {",
		"  const inner = 1;",
		"}",
		"export class Two {",
		"  method() {}",
		"}",
		"const three = 3;",
		"",
	].join("\n"));
	const store = new AnchorStore();
	const outline = createOutlineTool(store);
	const result = await runTool(outline, { path: "a.ts" }, directory);
	const text = textOf(result);
	assert.match(text, /^Outline of a\.ts \(8 lines\)\./);
	assert.match(text, /^[a-z]{5}│export function one\(\) \{$/m);
	assert.match(text, /^[a-z]{5}│export class Two \{$/m);
	assert.match(text, /^[a-z]{5}│const three = 3;$/m);
	assert.doesNotMatch(text, /inner/);
	const anchors = [...text.matchAll(/^([a-z]{5})│/gm)].map((match) => match[1]!);
	assert.equal(anchors.length, 3);
	assert.equal(store.resolve(anchors[0]!)?.line, 1);
	assert.equal(store.isServed(`${directory}/a.ts`, anchors[0]!), true);
});

test("outline returns markdown headings and falls back when no symbols match", async (t) => {
	const directory = await workspace(t);
	await fixture(directory, "doc.md", "# Title\ntext\n## Section\n");
	await fixture(directory, "notes.txt", "plain one\nplain two\n");
	const store = new AnchorStore();
	const outline = createOutlineTool(store);
	const markdown = textOf(await runTool(outline, { path: "doc.md" }, directory));
	assert.match(markdown, /^[a-z]{5}│# Title$/m);
	assert.match(markdown, /^[a-z]{5}│## Section$/m);
	const fallback = textOf(await runTool(outline, { path: "notes.txt" }, directory));
	assert.match(fallback, /no declarations matched; showing the start of the file/);
	assert.match(fallback, /^[a-z]{5}│plain one$/m);
});
