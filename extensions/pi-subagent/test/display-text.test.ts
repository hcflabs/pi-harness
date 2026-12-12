import assert from "node:assert/strict";
import test from "node:test";
import { DISPLAY_TEXT_CONTRACT, hasDisplayControlCharacters } from "../src/display-text.ts";

const schemaPattern = new RegExp(DISPLAY_TEXT_CONTRACT.pattern, "u");

test("display text pattern accepts ordinary names and rejects control characters", () => {
	for (const value of ["implementer", "Task Name", "provider/model-id", "é", "名"]) {
		assert.equal(schemaPattern.test(value), true, `pattern must accept ${JSON.stringify(value)}`);
		assert.equal(hasDisplayControlCharacters(value), false);
	}
	for (const value of ["", "a\u0000b", "\u001F", "a\u007Fb", "a\u009Fb", "\u0080"]) {
		assert.equal(schemaPattern.test(value), false, `pattern must reject ${JSON.stringify(value)}`);
	}
});

test("display text pattern agrees with the control-character detector", () => {
	// The schema pattern and the runtime detector must classify every BMP code point the same way.
	for (let code = 0; code <= 0xFFFF; code++) {
		const value = `a${String.fromCodePoint(code)}b`;
		assert.equal(schemaPattern.test(value), !hasDisplayControlCharacters(value), `code point ${code.toString(16)}`);
	}
});

test("display text pattern contains no lookaround", () => {
	assert.equal(/\(\?<[!=]|\(\?=|\(\?!/.test(DISPLAY_TEXT_CONTRACT.pattern), false);
});