import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import type { HashlineConfig } from "../src/config.ts";
import { createInsertTool, createReplaceTool } from "../src/edit.ts";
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
	const anchors = rowAnchors(textOf(await runTool(read, { path: "a.ts" }, directory)));
	return { directory, file, store, replace, insert, anchors };
}

test("replace reports a swapped non-breaking space", async (t) => {
	const { directory, replace, anchors } = await setup(t, "a\u00A0b\n");
	const result = await runTool(replace, { remove_from: anchors[0], remove_to: anchors[0], text: "a b" }, directory);
	const text = textOf(result);
	assert.match(text, /\[H_UNICODE_SWAPPED\].*expected "\\u00A0"/);
});

test("replace reports a lost zero-width space", async (t) => {
	const { directory, replace, anchors } = await setup(t, "a\u200Bb\n");
	const result = await runTool(replace, { remove_from: anchors[0], remove_to: anchors[0], text: "ab" }, directory);
	const text = textOf(result);
	assert.match(text, /\[H_UNICODE_LOST\].*missing "\\u200B"/);
});

test("replace reports literal unicode escape text", async (t) => {
	const { directory, file, replace, anchors } = await setup(t, "one\n");
	const result = await runTool(replace, { remove_from: anchors[0], remove_to: anchors[0], text: "\\u200B" }, directory);
	assert.match(textOf(result), /\[H_LITERAL_ESCAPE\]/);
	assert.equal(await readFile(file, "utf8"), "\\u200B");
});

test("insert reports literal unicode escape text", async (t) => {
	const { directory, insert, anchors } = await setup(t, "one\n");
	const result = await runTool(insert, { anchor: anchors[0], direction: "after", text: "\\u00A0" }, directory);
	assert.match(textOf(result), /\[H_LITERAL_ESCAPE\]/);
});
