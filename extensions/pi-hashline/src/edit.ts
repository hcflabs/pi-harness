import { writeFile } from "node:fs/promises";
import { withFileMutationQueue, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type, type Static } from "typebox";
import type { HashlineConfig } from "./config.ts";
import { renderEditDiff, type DiffLine, type DiffRows } from "./diff.ts";
import { HashlineError } from "./errors.ts";
import { readTextFile } from "./file.ts";
import { encodeText, joinLines } from "./lines.ts";
import { displayPath, resolveExistingToolPath } from "./paths.ts";
import { anchoredRow } from "./rows.ts";
import type { AnchorStore, FileState } from "./store.ts";
import { parsePayload, requireAnchor } from "./text.ts";
import { literalEscapeHints, unicodeHints } from "./unicode.ts";

export interface EditDetails {
	path: string;
	verb: "replaced" | "inserted" | "undone" | "copied" | "moved";
	sourcePath?: string;
	firstChangedLine: number;
	anchors: string[];
	anchorsOmitted: boolean;
	warnings: string[];
	hints: string[];
}

const replaceSchema = Type.Object({
	remove_from: Type.String({ description: "5-letter anchor of the FIRST line to remove (inclusive)" }),
	remove_to: Type.String({ description: "5-letter anchor of the LAST line to remove (inclusive); use remove_from for one line" }),
	text: Type.String({ description: "Replacement text. An empty string deletes the range." }),
	path: Type.Optional(Type.String({ description: "Optional file path; it must own the anchors when given" })),
});

const insertSchema = Type.Object({
	anchor: Type.String({ description: "5-letter anchor of the line next to which the new lines go" }),
	direction: Type.Union([Type.Literal("after"), Type.Literal("before")], { description: "Insert below (after) or above (before) the anchor line" }),
	text: Type.String({ description: "Text to insert. An empty string inserts one blank line." }),
	path: Type.Optional(Type.String({ description: "Optional file path; it must own the anchor when given" })),
});

const undoSchema = Type.Object({
	path: Type.String({ description: "Path of the file whose last anchored edit to undo" }),
});

function rowLines(state: FileState, from: number, to: number, pathLabel: string): { rows: string[]; anchors: string[] } {
	const start = Math.max(0, from);
	const end = Math.min(state.lines.length - 1, to);
	const rows: string[] = [];
	const anchors: string[] = [];
	for (let line = start; line <= end; line++) {
		rows.push(anchoredRow(state.anchors[line]!, state.lines[line]!, line + 1, pathLabel));
		anchors.push(state.anchors[line]!);
	}
	return { rows, anchors };
}

const PREVIEW_LINES = 40;

function previewRows(state: FileState, pathLabel: string): { rows: string[]; anchors: string[] } {
	return rowLines(state, 0, PREVIEW_LINES - 1, pathLabel);
}

function contextLines(state: FileState, from: number, to: number): DiffLine[] {
	const lines: DiffLine[] = [];
	const start = Math.max(0, from);
	const end = Math.min(state.lines.length - 1, to);
	for (let line = start; line <= end; line++) {
		lines.push({ anchor: state.anchors[line]!, text: state.lines[line]!, line: line + 1 });
	}
	return lines;
}

function withNotes(text: string, warnings: readonly string[], hints: readonly string[]): string {
	const notes = [...warnings.map((warning) => `[W] ${warning}`), ...hints];
	return notes.length ? `${text}\n\n${notes.join("\n")}` : text;
}

/** Read the file again and refresh anchors when disk content differs from the served state. */
async function refreshIfChanged(anchors: AnchorStore, absolutePath: string): Promise<{ state: FileState; changed: boolean }> {
	const decoded = await readTextFile(absolutePath);
	const record = anchors.record(absolutePath);
	if (record && record.content === decoded.text) return { state: record, changed: false };
	return { state: anchors.load(absolutePath, decoded).state, changed: true };
}

export function createReplaceTool(anchors: AnchorStore, getConfig: () => HashlineConfig): ToolDefinition<typeof replaceSchema, EditDetails> {
	return {
		name: "replace",
		label: "replace",
		description: "Replace a range of lines by anchor. Pass the anchors of the first and last line to remove, and the replacement text. An empty text deletes the range. The result is a post-edit diff with fresh anchors.",
		promptSnippet: "Replace lines by anchor and return a post-edit diff",
		promptGuidelines: [
			"Use replace to change whole lines. Pass remove_from and remove_to anchors from read, and put the exact new text in text; use the same anchor twice for one line.",
			"Use replace only with anchors from read, an earlier replace or insert diff, or a stale-anchor error. Never use line numbers.",
		],
		parameters: replaceSchema,
		executionMode: "sequential",
		prepareArguments(args) {
			const input = (args ?? {}) as { text?: unknown };
			return (Array.isArray(input.text) && input.text.every((item) => typeof item === "string")
				? { ...(args as object), text: input.text.join("\n") }
				: args) as Static<typeof replaceSchema>;
		},
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			if (signal?.aborted) throw new Error("Operation aborted");
			const cwd = ctx?.cwd ?? process.cwd();
			const from = requireAnchor(params.remove_from, "remove_from");
			const to = requireAnchor(params.remove_to, "remove_to");
			const fromOwner = anchors.resolve(from);
			const toOwner = anchors.resolve(to);
			if (!fromOwner || !toOwner) {
				throw new HashlineError("E_STALE_ANCHOR", `Anchor ${!fromOwner ? from : to} is not live in this session. Read the file, then use anchors from that read.`);
			}
			if (fromOwner.path !== toOwner.path) {
				throw new HashlineError("E_BAD_SHAPE", "remove_from and remove_to must belong to one file.");
			}
			const absolutePath = fromOwner.path;
			if (params.path !== undefined) {
				const provided = await resolveExistingToolPath(params.path, cwd, signal);
				if (provided !== absolutePath) {
					throw new HashlineError("E_PATH_MISMATCH", `path ${params.path} does not own anchor ${from}; the anchor belongs to ${displayPath(absolutePath, cwd)}.`);
				}
			}
			const pathLabel = displayPath(absolutePath, cwd);
			const config = getConfig();

			return await withFileMutationQueue(absolutePath, async () => {
				const refreshed = await refreshIfChanged(anchors, absolutePath);
				const record = refreshed.state;
				const nextFrom = anchors.resolve(from);
				const nextTo = anchors.resolve(to);
				if (!nextFrom || !nextTo || nextFrom.path !== absolutePath || nextTo.path !== absolutePath) {
					const preview = previewRows(record, pathLabel);
					anchors.serve(absolutePath, preview.anchors);
					throw new HashlineError("E_STALE_ANCHOR", `The file changed on disk and its anchors were re-minted. Read ${pathLabel} again, or use the rows below.`, preview.rows);
				}

				let fromLine = nextFrom.line;
				let toLine = nextTo.line;
				const hints: string[] = refreshed.changed
					? ["[H_FILE_CHANGED] The file changed on disk since it was read; this edit used the current content."]
					: [];
				if (fromLine > toLine) {
					[fromLine, toLine] = [toLine, fromLine];
					hints.push("[H_RANGE_REVERSED] The range was applied in document order.");
				}
				if (!anchors.isServed(absolutePath, from) || !anchors.isServed(absolutePath, to)) {
					const range = rowLines(record, fromLine, toLine, pathLabel);
					anchors.serve(absolutePath, range.anchors);
					throw new HashlineError("E_RANGE_STALE", "These anchors were never shown in this session. Use the current rows below for the retry.", range.rows);
				}

				const payload = parsePayload(params.text, { emptyAsBlankLine: false });
				const insertedAnchors = payload.lines.map(() => anchors.mint());
				let lines = [...record.lines.slice(0, fromLine), ...payload.lines, ...record.lines.slice(toLine + 1)];
				let nextAnchors = [...record.anchors.slice(0, fromLine), ...insertedAnchors, ...record.anchors.slice(toLine + 1)];
				const finalNewline = toLine === record.lines.length - 1 ? payload.trailingNewline : record.finalNewline;
				if (lines.length === 0) {
					lines = [""];
					nextAnchors = [anchors.mint()];
				}
				const content = joinLines(lines, record.eol, finalNewline);
				if (content === record.content) {
					return {
						content: [{ type: "text" as const, text: `No changes made to ${pathLabel}.` }],
						details: { path: pathLabel, verb: "replaced" as const, firstChangedLine: fromLine + 1, anchors: [], anchorsOmitted: false, warnings: payload.warnings, hints },
					};
				}

				hints.push(...unicodeHints(record.lines.slice(fromLine, toLine + 1), payload.lines, insertedAnchors));
				hints.push(...literalEscapeHints(payload.lines, insertedAnchors));
				const nextState: FileState = {
					content,
					lines,
					anchors: nextAnchors,
					eol: record.eol,
					finalNewline,
					bom: record.bom,
					mixedEndings: false,
				};
				const previousUndo = anchors.undoEntry(absolutePath);
				anchors.saveUndo(absolutePath, { path: absolutePath, before: record, after: nextState });
				try {
					await writeFile(absolutePath, encodeText(nextState), "utf8");
				} catch (error) {
					if (previousUndo) anchors.saveUndo(absolutePath, previousUndo);
					else anchors.clearUndo(absolutePath);
					throw new HashlineError("E_WRITE_FAILED", `Writing ${pathLabel} failed: ${(error as Error).message}`);
				}
				anchors.setRecord(absolutePath, nextState);

				const context = Math.max(0, Math.min(10, config.diffContextLines));
				const rows: DiffRows = {
					contextBefore: contextLines(record, fromLine - context, fromLine - 1),
					removed: contextLines(record, fromLine, toLine),
					added: payload.lines.map((text, index) => ({ anchor: insertedAnchors[index]!, text, line: fromLine + 1 + index })),
					contextAfter: contextLines(nextState, fromLine + payload.lines.length, fromLine + payload.lines.length + context - 1),
				};
				const diff = renderEditDiff(`Replaced lines ${fromLine + 1}-${toLine + 1} with ${payload.lines.length} lines in ${pathLabel}.`, rows, pathLabel);
				anchors.serve(absolutePath, diff.anchors);
				return {
					content: [{ type: "text" as const, text: withNotes(diff.text, payload.warnings, hints) }],
					details: {
						path: pathLabel,
						verb: "replaced" as const,
						firstChangedLine: fromLine + 1,
						anchors: diff.anchors,
						anchorsOmitted: diff.truncated,
						warnings: payload.warnings,
						hints,
					},
				};
			});
		},
	};
}

export function createInsertTool(anchors: AnchorStore, getConfig: () => HashlineConfig): ToolDefinition<typeof insertSchema, EditDetails> {
	return {
		name: "insert",
		label: "insert",
		description: "Insert lines after or before an existing line, addressed by anchor. Nothing is removed. An empty text inserts one blank line. The result is a post-edit diff with fresh anchors.",
		promptSnippet: "Insert lines next to an anchor and return a post-edit diff",
		promptGuidelines: [
			"Use insert to add lines without removing anything. Pass an anchor from read or a post-edit diff, direction after or before, and the exact text.",
			"Use insert only with live anchors; never use line numbers.",
		],
		parameters: insertSchema,
		executionMode: "sequential",
		prepareArguments(args) {
			const input = (args ?? {}) as { text?: unknown };
			return (Array.isArray(input.text) && input.text.every((item) => typeof item === "string")
				? { ...(args as object), text: input.text.join("\n") }
				: args) as Static<typeof insertSchema>;
		},
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			if (signal?.aborted) throw new Error("Operation aborted");
			const cwd = ctx?.cwd ?? process.cwd();
			const anchor = requireAnchor(params.anchor, "anchor");
			const owner = anchors.resolve(anchor);
			if (!owner) throw new HashlineError("E_STALE_ANCHOR", `Anchor ${anchor} is not live in this session. Read the file, then use anchors from that read.`);
			const absolutePath = owner.path;
			if (params.path !== undefined) {
				const provided = await resolveExistingToolPath(params.path, cwd, signal);
				if (provided !== absolutePath) {
					throw new HashlineError("E_PATH_MISMATCH", `path ${params.path} does not own anchor ${anchor}; the anchor belongs to ${displayPath(absolutePath, cwd)}.`);
				}
			}
			const pathLabel = displayPath(absolutePath, cwd);
			const config = getConfig();

			return await withFileMutationQueue(absolutePath, async () => {
				const refreshed = await refreshIfChanged(anchors, absolutePath);
				const record = refreshed.state;
				const next = anchors.resolve(anchor);
				if (!next || next.path !== absolutePath) {
					const preview = previewRows(record, pathLabel);
					anchors.serve(absolutePath, preview.anchors);
					throw new HashlineError("E_STALE_ANCHOR", `The file changed on disk and its anchors were re-minted. Read ${pathLabel} again, or use the rows below.`, preview.rows);
				}
				if (!anchors.isServed(absolutePath, anchor)) {
					const range = rowLines(record, Math.max(0, next.line - 1), next.line + 1, pathLabel);
					anchors.serve(absolutePath, range.anchors);
					throw new HashlineError("E_RANGE_STALE", `Anchor ${anchor} was never shown in this session. Use the current rows below for the retry.`, range.rows);
				}

				const payload = parsePayload(params.text, { emptyAsBlankLine: true });
				const insertAt = params.direction === "after" ? next.line + 1 : next.line;
				const insertedAnchors = payload.lines.map(() => anchors.mint());
				const lines = [...record.lines.slice(0, insertAt), ...payload.lines, ...record.lines.slice(insertAt)];
				const nextAnchors = [...record.anchors.slice(0, insertAt), ...insertedAnchors, ...record.anchors.slice(insertAt)];
				const finalNewline = insertAt === record.lines.length ? payload.trailingNewline : record.finalNewline;
				const content = joinLines(lines, record.eol, finalNewline);
				if (content === record.content) {
					return {
						content: [{ type: "text" as const, text: `No changes made to ${pathLabel}.` }],
						details: { path: pathLabel, verb: "inserted" as const, firstChangedLine: insertAt + 1, anchors: [], anchorsOmitted: false, warnings: payload.warnings, hints: [] },
					};
				}
				const nextState: FileState = { content, lines, anchors: nextAnchors, eol: record.eol, finalNewline, bom: record.bom, mixedEndings: false };
				const previousUndo = anchors.undoEntry(absolutePath);
				anchors.saveUndo(absolutePath, { path: absolutePath, before: record, after: nextState });
				try {
					await writeFile(absolutePath, encodeText(nextState), "utf8");
				} catch (error) {
					if (previousUndo) anchors.saveUndo(absolutePath, previousUndo);
					else anchors.clearUndo(absolutePath);
					throw new HashlineError("E_WRITE_FAILED", `Writing ${pathLabel} failed: ${(error as Error).message}`);
				}
				anchors.setRecord(absolutePath, nextState);

				const context = Math.max(0, Math.min(10, config.diffContextLines));
				const rows: DiffRows = {
					contextBefore: contextLines(record, insertAt - context, insertAt - 1),
					removed: [],
					added: payload.lines.map((text, index) => ({ anchor: insertedAnchors[index]!, text, line: insertAt + 1 + index })),
					contextAfter: contextLines(nextState, insertAt + payload.lines.length, insertAt + payload.lines.length + context - 1),
				};
				const diff = renderEditDiff(`Inserted ${payload.lines.length} lines ${params.direction} line ${next.line + 1} in ${pathLabel}.`, rows, pathLabel);
				anchors.serve(absolutePath, diff.anchors);
				const hints = refreshed.changed ? ["[H_FILE_CHANGED] The file changed on disk since it was read; this edit used the current content."] : [];
				hints.push(...literalEscapeHints(payload.lines, insertedAnchors));
				return {
					content: [{ type: "text" as const, text: withNotes(diff.text, payload.warnings, hints) }],
					details: {
						path: pathLabel,
						verb: "inserted" as const,
						firstChangedLine: insertAt + 1,
						anchors: diff.anchors,
						anchorsOmitted: diff.truncated,
						warnings: payload.warnings,
						hints,
					},
				};
			});
		},
	};
}

export function createUndoTool(anchors: AnchorStore, getConfig: () => HashlineConfig): ToolDefinition<typeof undoSchema, EditDetails> {
	return {
		name: "undo_last_change",
		label: "undo_last_change",
		description: "Revert the most recent anchored replace or insert on one file. The undo record is single-level and lasts for this session.",
		promptSnippet: "Undo the last anchored edit on a file",
		promptGuidelines: [
			"Use undo_last_change to revert the most recent replace or insert on one file. Pass the file path. Use read or a new edit when the undo reports a stale file.",
		],
		parameters: undoSchema,
		executionMode: "sequential",
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			if (signal?.aborted) throw new Error("Operation aborted");
			const cwd = ctx?.cwd ?? process.cwd();
			const absolutePath = await resolveExistingToolPath(params.path, cwd, signal);
			const pathLabel = displayPath(absolutePath, cwd);
			const config = getConfig();

			return await withFileMutationQueue(absolutePath, async () => {
				const entry = anchors.undoEntry(absolutePath);
				if (!entry) throw new HashlineError("E_UNDO_NONE", `No undo record for ${pathLabel} in this session.`);
				const decoded = await readTextFile(absolutePath).catch((error: unknown) => {
					if (error instanceof HashlineError && error.code === "E_NOT_FOUND") return undefined;
					throw error;
				});
				if (decoded && decoded.text !== entry.after.content) {
					throw new HashlineError("E_UNDO_STALE", `${pathLabel} changed since its last anchored edit, so undo would overwrite those changes. Read the file and edit again, or revert the other change first.`);
				}
				const restored: FileState = { ...entry.before, mixedEndings: false };
				try {
					await writeFile(absolutePath, encodeText(restored), "utf8");
				} catch (error) {
					throw new HashlineError("E_WRITE_FAILED", `Writing ${pathLabel} failed: ${(error as Error).message}`);
				}
				anchors.setRecord(absolutePath, restored);
				anchors.clearUndo(absolutePath);

				const prefix = commonPrefix(entry.before.lines, entry.after.lines);
				const suffix = commonSuffix(entry.before.lines, entry.after.lines, prefix);
				const context = Math.max(0, Math.min(10, config.diffContextLines));
				const rows: DiffRows = {
					contextBefore: contextLines(restored, prefix - context, prefix - 1),
					removed: contextLines(entry.after, prefix, entry.after.lines.length - suffix - 1),
					added: contextLines(restored, prefix, restored.lines.length - suffix - 1),
					contextAfter: contextLines(restored, restored.lines.length - suffix, restored.lines.length - suffix + context - 1),
				};
				const diff = renderEditDiff(`Undid the last edit in ${pathLabel}.`, rows, pathLabel);
				anchors.serve(absolutePath, diff.anchors);
				return {
					content: [{ type: "text" as const, text: diff.text }],
					details: {
						path: pathLabel,
						verb: "undone" as const,
						firstChangedLine: prefix + 1,
						anchors: diff.anchors,
						anchorsOmitted: diff.truncated,
						warnings: [],
						hints: [],
					},
				};
			});
		},
	};
}

function commonPrefix(left: readonly string[], right: readonly string[]): number {
	let index = 0;
	while (index < left.length && index < right.length && left[index] === right[index]) index++;
	return index;
}

function commonSuffix(left: readonly string[], right: readonly string[], prefix: number): number {
	let count = 0;
	while (
		count < left.length - prefix &&
		count < right.length - prefix &&
		left[left.length - 1 - count] === right[right.length - 1 - count]
	) count++;
	return count;
}
