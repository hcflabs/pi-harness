/**
 * The line model behind anchored reads and edits. A file is a list of lines
 * plus the line ending and the end-of-file state, so an edit can rewrite the
 * file without losing its line ending or its final newline.
 */

export type LineEnding = "\n" | "\r\n" | "\r";

export interface DecodedText {
	/** The file text without a byte order mark, with its original line endings. */
	text: string;
	lines: string[];
	eol: LineEnding;
	finalNewline: boolean;
	bom: boolean;
	mixedEndings: boolean;
}

export type DecodeOutcome =
	| { kind: "text"; value: DecodedText }
	| { kind: "binary" }
	| { kind: "utf16" };

const UTF8_BOM = [0xef, 0xbb, 0xbf];
const UTF32_BOMS = [
	[0xff, 0xfe, 0x00, 0x00],
	[0x00, 0x00, 0xfe, 0xff],
];
const UTF16_BOMS = [
	[0xff, 0xfe],
	[0xfe, 0xff],
];

function startsWith(buffer: Buffer, bytes: readonly number[]): boolean {
	if (buffer.length < bytes.length) return false;
	return bytes.every((byte, index) => buffer[index] === byte);
}

/** Decode a file buffer, or report why the file cannot be anchored. */
export function decodeTextFile(buffer: Buffer): DecodeOutcome {
	if (UTF32_BOMS.some((bom) => startsWith(buffer, bom))) return { kind: "utf16" };
	if (UTF16_BOMS.some((bom) => startsWith(buffer, bom))) return { kind: "utf16" };
	if (buffer.includes(0)) return { kind: "binary" };
	const bom = startsWith(buffer, UTF8_BOM);
	const text = buffer.toString("utf8", bom ? UTF8_BOM.length : 0);
	return { kind: "text", value: decodeText(text, bom) };
}

/** Split text into anchored lines and record how the file terminates them. */
export function decodeText(text: string, bom = false): DecodedText {
	const counts = { "\r\n": 0, "\r": 0, "\n": 0 };
	for (const match of text.matchAll(/\r\n|\r|\n/g)) counts[match[0] as LineEnding]++;
	const kinds = (Object.keys(counts) as LineEnding[]).filter((kind) => counts[kind] > 0);
	const eol: LineEnding = kinds.length === 0
		? "\n"
		: kinds.reduce((best, kind) => (counts[kind] > counts[best] ? kind : best), kinds[0]!);
	const finalNewline = /(?:\r\n|\r|\n)$/.test(text);
	const lines = text.split(/\r\n|\r|\n/);
	if (finalNewline) lines.pop();
	if (lines.length === 0) lines.push("");
	return { text, lines, eol, finalNewline, bom, mixedEndings: kinds.length > 1 };
}

/** Join lines with one line ending. An empty file has no lines and no newline. */
export function joinLines(lines: readonly string[], eol: LineEnding, finalNewline: boolean): string {
	if (lines.length === 0) return "";
	return lines.join(eol) + (finalNewline ? eol : "");
}

/** The file bytes for a decoded file, including its byte order mark. */
export function encodeText(value: Pick<DecodedText, "lines" | "eol" | "finalNewline" | "bom">): string {
	return (value.bom ? "\uFEFF" : "") + joinLines(value.lines, value.eol, value.finalNewline);
}
