import { anchoredRow, buildRowBlock, rowAnchor } from "./rows.ts";

export interface DiffLine {
	anchor: string;
	text: string;
	line: number;
}

export interface DiffRows {
	contextBefore: DiffLine[];
	removed: DiffLine[];
	added: DiffLine[];
	contextAfter: DiffLine[];
}

export interface RenderedDiff {
	text: string;
	/** Anchors of the rows the model can edit from: added and context rows. */
	anchors: string[];
	truncated: boolean;
	rowCount: number;
}

/**
 * Render a post-edit diff. Removed rows keep their dead anchors; added and
 * context rows carry the live anchors the next edit can use.
 */
export function renderEditDiff(header: string, rows: DiffRows, displayPath: string): RenderedDiff {
	const rendered: string[] = [];
	const push = (prefix: string, line: DiffLine) => rendered.push(prefix + anchoredRow(line.anchor, line.text, line.line, displayPath));
	for (const line of rows.contextBefore) push(" ", line);
	for (const line of rows.removed) push("-", line);
	for (const line of rows.added) push("+", line);
	for (const line of rows.contextAfter) push(" ", line);

	const block = buildRowBlock(rendered);
	const anchors = block.rows
		.filter((row) => !row.startsWith("-"))
		.map((row) => rowAnchor(row))
		.filter((anchor): anchor is string => anchor !== undefined);
	let text = `${header}\n${block.text}`;
	if (block.truncation.truncated) {
		text += `\n\n[Diff cut to ${block.rows.length} of ${rendered.length} rows. Use read for the full file.]`;
	}
	return { text, anchors, truncated: block.truncation.truncated, rowCount: rendered.length };
}
