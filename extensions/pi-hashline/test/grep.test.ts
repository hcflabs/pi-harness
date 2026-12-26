import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { anchorGrepText } from "../src/grep.ts";
import { AnchorStore } from "../src/store.ts";
import { fixture, workspace } from "./support.ts";

test("anchored grep adds served anchors to match and context rows", async (t) => {
	const directory = await workspace(t);
	const file = await fixture(directory, "a.ts", "one\ntwo\nthree\n");
	const store = new AnchorStore();
	const text = await anchorGrepText(store, "a.ts:2: two\na.ts-3- three\n", { cwd: directory });
	const matches = [...text.matchAll(/^a\.ts:2: ([a-z]{5})│two$/gm)];
	const contexts = [...text.matchAll(/^a\.ts-3- ([a-z]{5})│three$/gm)];
	assert.equal(matches.length, 1);
	assert.equal(contexts.length, 1);
	assert.equal(store.resolve(matches[0]![1]!)?.path, file);
	assert.equal(store.resolve(matches[0]![1]!)?.line, 1);
	assert.equal(store.resolve(contexts[0]![1]!)?.line, 2);
	assert.equal(store.isServed(file, matches[0]![1]!), true);
	assert.equal(store.isServed(file, contexts[0]![1]!), true);
});

test("anchored grep handles nested paths and leaves notices unchanged", async (t) => {
	const directory = await workspace(t);
	await mkdir(join(directory, "sub"));
	await fixture(directory, "sub/b.ts", "alpha\nbeta\n");
	const store = new AnchorStore();
	const text = await anchorGrepText(store, "sub/b.ts:1: alpha\n\n[100 matches limit reached]\n", { cwd: directory });
	assert.match(text, /^sub\/b\.ts:1: [a-z]{5}│alpha$/m);
	assert.match(text, /\[100 matches limit reached\]/);
});

test("anchored grep leaves missing lines and result-less output unchanged", async (t) => {
	const directory = await workspace(t);
	await fixture(directory, "a.ts", "one\n");
	const store = new AnchorStore();
	assert.equal(await anchorGrepText(store, "No matches found", { cwd: directory }), "No matches found");
	const text = await anchorGrepText(store, "a.ts:99: missing\na.ts:1: one\n", { cwd: directory });
	assert.match(text, /^a\.ts:99: missing$/m);
	assert.match(text, /^a\.ts:1: [a-z]{5}│one$/m);
});

test("anchored grep resolves context rows whose content holds a match-like separator", async (t) => {
	const directory = await workspace(t);
	await fixture(directory, "a.ts", "foo:2: bar\nsecond\n");
	const store = new AnchorStore();
	const text = await anchorGrepText(store, "a.ts-1- foo:2: bar\n", { cwd: directory });
	assert.match(text, /^a\.ts-1- [a-z]{5}│foo:2: bar$/m);
});