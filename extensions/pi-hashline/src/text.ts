import { ANCHOR_RE } from "./anchors.ts";
import { HashlineError } from "./errors.ts";

const GUTTER_ROW = /^\d+[:\-]│\s*/;
const DIFF_ROW = /^([+\- ])([a-z]{5})│/;
const BARE_ROW = /^([a-z]{5})│/;

export interface CleanedRow {
	text: string;
	anchor?: string;
	stripped: boolean;
}

/**
 * Remove one served-row prefix from a pasted line: a diff sign and anchor, a
 * line-number gutter, or a bare anchor prefix. Text without a prefix is
 * returned unchanged.
 */
export function cleanRow(line: string): CleanedRow {
	let value = line;
	const gutter = value.match(GUTTER_ROW);
	if (gutter) value = value.slice(gutter[0].length);
	const diff = value.match(DIFF_ROW);
	if (diff) return { text: value.slice(diff[0].length), anchor: diff[2], stripped: true };
	const bare = value.match(BARE_ROW);
	if (bare) return { text: value.slice(bare[0].length), anchor: bare[1], stripped: true };
	return { text: value, stripped: false };
}

/**
 * Read one anchor argument. Accept the bare anchor, a pasted row prefix, or a
 * "abdef (line 12)" suffix that some clients add.
 */
export function cleanAnchorField(value: string): string {
	let field = value.trim().replace(/\s*\(line\s+\d+\)$/i, "");
	const gutter = field.match(GUTTER_ROW);
	if (gutter) field = field.slice(gutter[0].length);
	const diff = field.match(/^[+\- ]([a-z]{5})(?:│[\s\S]*)?$/);
	if (diff) return diff[1]!;
	const bare = field.match(/^([a-z]{5})(?:│[\s\S]*)?$/);
	if (bare) return bare[1]!;
	return field;
}

/** Check one anchor argument and return it unchanged when it is well formed. */
export function requireAnchor(value: string, field: string): string {
	const anchor = cleanAnchorField(value);
	if (!ANCHOR_RE.test(anchor)) {
		throw new HashlineError("E_BAD_SHAPE", `${field} must be one 5-letter lowercase anchor; got ${JSON.stringify(value)}.`);
	}
	return anchor;
}

export interface Payload {
	lines: string[];
	/** True when the text ends with a line break, so its last line terminates the block. */
	trailingNewline: boolean;
	warnings: string[];
}

/**
 * Split replacement text into lines. Escapes are already decoded by the tool
 * call parser; this function only splits on real line breaks and strips pasted
 * row prefixes. An empty replacement removes the range; for insert it adds one
 * blank line.
 */
export function parsePayload(raw: string, options: { emptyAsBlankLine: boolean }): Payload {
	const normalized = raw.replace(/\r\n|\r/g, "\n");
	if (normalized === "") {
		return { lines: options.emptyAsBlankLine ? [""] : [], trailingNewline: false, warnings: [] };
	}
	const trailingNewline = normalized.endsWith("\n");
	const body = trailingNewline ? normalized.slice(0, -1) : normalized;
	const warnings: string[] = [];
	const lines = body.split("\n").map((line) => {
		const cleaned = cleanRow(line);
		if (cleaned.stripped) warnings.push("Removed a served-row prefix from the replacement text.");
		return cleaned.text;
	});
	if (lines.some((line) => line.includes("\u0000"))) {
		throw new HashlineError("E_BAD_SHAPE", "The replacement text contains a NUL byte, which would make the file binary. Use an empty replacement to delete.");
	}
	return { lines, trailingNewline, warnings: [...new Set(warnings)] };
}
