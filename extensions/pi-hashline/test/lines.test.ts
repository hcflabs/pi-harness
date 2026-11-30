import assert from "node:assert/strict";
import test from "node:test";
import { decodeText, decodeTextFile, encodeText, joinLines } from "../src/lines.ts";

test("a CRLF file keeps its line ending and final newline", () => {
	const outcome = decodeTextFile(Buffer.from("one\r\ntwo\r\n"));
	assert.equal(outcome.kind, "text");
	if (outcome.kind !== "text") return;
	assert.deepEqual(outcome.value.lines, ["one", "two"]);
	assert.equal(outcome.value.eol, "\r\n");
	assert.equal(outcome.value.finalNewline, true);
	assert.equal(encodeText(outcome.value), "one\r\ntwo\r\n");
});

test("a file without a final newline keeps that state", () => {
	const decoded = decodeText("one\ntwo");
	assert.equal(decoded.finalNewline, false);
	assert.equal(joinLines(decoded.lines, decoded.eol, decoded.finalNewline), "one\ntwo");
});

test("an empty file is one empty line and encodes as no bytes", () => {
	const decoded = decodeText("");
	assert.deepEqual(decoded.lines, [""]);
	assert.equal(decoded.finalNewline, false);
	assert.equal(joinLines(decoded.lines, decoded.eol, decoded.finalNewline), "");
});

test("a byte order mark is stripped for display and restored on write", () => {
	const outcome = decodeTextFile(Buffer.from([0xef, 0xbb, 0xbf, 0x61, 0x0a]));
	assert.equal(outcome.kind, "text");
	if (outcome.kind !== "text") return;
	assert.equal(outcome.value.bom, true);
	assert.deepEqual(outcome.value.lines, ["a"]);
	assert.equal(encodeText(outcome.value), "\uFEFFa\n");
});

test("binary and UTF-16 files are rejected", () => {
	assert.deepEqual(decodeTextFile(Buffer.from([0x61, 0x00, 0x62])), { kind: "binary" });
	assert.deepEqual(decodeTextFile(Buffer.from([0xff, 0xfe, 0x61, 0x00])), { kind: "utf16" });
});

test("mixed line endings are recorded and normalized to the most common ending", () => {
	const decoded = decodeText("a\r\nb\nc\r\n");
	assert.equal(decoded.mixedEndings, true);
	assert.equal(decoded.eol, "\r\n");
	assert.deepEqual(decoded.lines, ["a", "b", "c"]);
});
