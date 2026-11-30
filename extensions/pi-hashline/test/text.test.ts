import assert from "node:assert/strict";
import test from "node:test";
import { HashlineError } from "../src/errors.ts";
import { cleanAnchorField, cleanRow, parsePayload, requireAnchor } from "../src/text.ts";

test("cleanRow strips served-row prefixes", () => {
	assert.deepEqual(cleanRow("abdef│text"), { text: "text", anchor: "abdef", stripped: true });
	assert.deepEqual(cleanRow("+abdef│text"), { text: "text", anchor: "abdef", stripped: true });
	assert.deepEqual(cleanRow(" abdef│text"), { text: "text", anchor: "abdef", stripped: true });
	assert.deepEqual(cleanRow("12:│ abdef│text"), { text: "text", anchor: "abdef", stripped: true });
	assert.deepEqual(cleanRow("plain text"), { text: "plain text", stripped: false });
});

test("cleanAnchorField accepts pasted row shapes", () => {
	assert.equal(cleanAnchorField("abdef"), "abdef");
	assert.equal(cleanAnchorField("abdef (line 12)"), "abdef");
	assert.equal(cleanAnchorField("12:│ abdef│content"), "abdef");
	assert.equal(cleanAnchorField("+abdef│content"), "abdef");
	assert.equal(cleanAnchorField("-abdef│content"), "abdef");
});

test("requireAnchor rejects a malformed anchor with a stable code", () => {
	assert.equal(requireAnchor("abdef", "remove_from"), "abdef");
	assert.throws(() => requireAnchor("ABDEF", "remove_from"), (error: unknown) => error instanceof HashlineError && error.code === "E_BAD_SHAPE");
	assert.throws(() => requireAnchor("abc", "anchor"), (error: unknown) => error instanceof HashlineError && error.code === "E_BAD_SHAPE");
});

test("parsePayload splits text and records the trailing newline", () => {
	assert.deepEqual(parsePayload("one\ntwo", { emptyAsBlankLine: false }), { lines: ["one", "two"], trailingNewline: false, warnings: [] });
	assert.deepEqual(parsePayload("one\ntwo\n", { emptyAsBlankLine: false }), { lines: ["one", "two"], trailingNewline: true, warnings: [] });
	assert.deepEqual(parsePayload("\n", { emptyAsBlankLine: false }), { lines: [""], trailingNewline: true, warnings: [] });
	assert.deepEqual(parsePayload("", { emptyAsBlankLine: false }), { lines: [], trailingNewline: false, warnings: [] });
	assert.deepEqual(parsePayload("", { emptyAsBlankLine: true }), { lines: [""], trailingNewline: false, warnings: [] });
});

test("parsePayload strips a pasted anchor prefix and reports it", () => {
	const payload = parsePayload("abdef│const x = 1;\n", { emptyAsBlankLine: false });
	assert.deepEqual(payload.lines, ["const x = 1;"]);
	assert.equal(payload.warnings.length, 1);
});

test("parsePayload rejects a NUL byte", () => {
	assert.throws(() => parsePayload("a\u0000b", { emptyAsBlankLine: false }), (error: unknown) => error instanceof HashlineError && error.code === "E_BAD_SHAPE");
});
