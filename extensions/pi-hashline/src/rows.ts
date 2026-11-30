import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, formatSize, truncateHead, type TruncationResult } from "@earendil-works/pi-coding-agent";

/** A single row over this size is replaced by a marker that keeps its anchor. */
export const MAX_ROW_BYTES = 50 * 1024;

export const MAX_OUTPUT_LINES = DEFAULT_MAX_LINES;
export const MAX_OUTPUT_BYTES = DEFAULT_MAX_BYTES;

const ROW_ANCHOR = /^(?:[+\- ])?([a-z]{5})│/;

/** The anchor at the start of an anchored row, if the row has one. */
export function rowAnchor(row: string): string | undefined {
	return row.match(ROW_ANCHOR)?.[1];
}

/**
 * Render one line as an anchored row. A line over the row limit becomes a
 * marker that keeps the anchor, so the line stays editable through it.
 */
export function anchoredRow(anchor: string, text: string, lineNumber: number, displayPath: string): string {
	if (Buffer.byteLength(text, "utf8") > MAX_ROW_BYTES) {
		return `${anchor}│[Line ${lineNumber} is ${formatSize(Buffer.byteLength(text, "utf8"))}, exceeds ${formatSize(MAX_ROW_BYTES)}; content not shown. Use bash: sed -n '${lineNumber}p' '${displayPath}' | head -c 51200]`;
	}
	return `${anchor}│${text}`;
}

export interface RowBlock {
	text: string;
	rows: string[];
	anchors: string[];
	truncation: TruncationResult;
}

/** Join rows and cut them to the tool output limit. */
export function buildRowBlock(rows: readonly string[]): RowBlock {
	const truncation = truncateHead(rows.join("\n"), { maxLines: MAX_OUTPUT_LINES, maxBytes: MAX_OUTPUT_BYTES });
	const shown = truncation.content === "" ? [] : truncation.content.split("\n");
	const anchors = shown.map((row) => rowAnchor(row)).filter((anchor): anchor is string => anchor !== undefined);
	return { text: truncation.content, rows: shown, anchors, truncation };
}
