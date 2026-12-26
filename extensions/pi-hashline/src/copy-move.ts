import { writeFile } from "node:fs/promises";
import { withFileMutationQueue, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { HashlineConfig } from "./config.ts";
import { renderEditDiff, type DiffLine, type DiffRows } from "./diff.ts";
import type { EditDetails } from "./edit.ts";
import { HashlineError } from "./errors.ts";
import { readTextFile } from "./file.ts";
import { encodeText, joinLines } from "./lines.ts";
import { displayPath } from "./paths.ts";
import type { AnchorStore, FileState } from "./store.ts";
import { requireAnchor } from "./text.ts";

const transferSchema = Type.Object({
	from: Type.String({ description: "5-letter anchor of the FIRST line of the source range" }),
	to: Type.String({ description: "5-letter anchor of the LAST line of the source range; use from for one line" }),
	anchor: Type.String({ description: "5-letter anchor of the destination line next to which the source lines go" }),
	direction: Type.Union([Type.Literal("after"), Type.Literal("before")], { description: "Insert the lines below (after) or above (before) the destination anchor" }),
});

function rowLines(state: FileState, from: number, to: number): DiffLine[] {
	const lines: DiffLine[] = [];
	const start = Math.max(0, from);
	const end = Math.min(state.lines.length - 1, to);
	for (let line = start; line <= end; line++) {
		lines.push({ anchor: state.anchors[line]!, text: state.lines[line]!, line: line + 1 });
	}
	return lines;
}

function withNotes(text: string, hints: readonly string[]): string {
	return hints.length ? `${text}\n\n${hints.join("\n")}` : text;
}

async function refreshFile(anchors: AnchorStore, path: string): Promise<FileState> {
	const decoded = await readTextFile(path);
	return anchors.load(path, decoded).state;
}

async function withMutationQueues<T>(paths: readonly string[], run: () => Promise<T>): Promise<T> {
	const unique = [...new Set(paths)].sort();
	const next = (index: number): Promise<T> => index >= unique.length ? run() : withFileMutationQueue(unique[index]!, () => next(index + 1));
	return next(0);
}

function contextAt(state: FileState, index: number, direction: -1 | 1, count: number): DiffLine[] {
	const rows: DiffLine[] = [];
	for (let step = 1; step <= count; step++) {
		const line = index + direction * step;
		if (line < 0 || line >= state.lines.length) break;
		rows.push({ anchor: state.anchors[line]!, text: state.lines[line]!, line: line + 1 });
	}
	if (direction === -1) rows.reverse();
	return rows;
}

function insertionDiff(state: FileState, insertAt: number, count: number, header: string, pathLabel: string, context: number) {
	const rows: DiffRows = {
		contextBefore: contextAt(state, insertAt, -1, context),
		removed: [],
		added: rowLines(state, insertAt, insertAt + count - 1),
		contextAfter: contextAt(state, insertAt + count - 1, 1, context),
	};
	return renderEditDiff(header, rows, pathLabel);
}

function removalDiff(before: FileState, fromLine: number, toLine: number, header: string, pathLabel: string, context: number) {
	const rows: DiffRows = {
		contextBefore: contextAt(before, fromLine, -1, context),
		removed: rowLines(before, fromLine, toLine),
		added: [],
		contextAfter: contextAt(before, toLine, 1, context),
	};
	return renderEditDiff(header, rows, pathLabel);
}

function finalNewlineAfterRemoval(state: FileState, fromLine: number, toLine: number, remainingLines: number): boolean {
	if (remainingLines === 0) return false;
	if (toLine === state.lines.length - 1) return true;
	return state.finalNewline;
}

function emptyLineState(state: FileState, anchors: AnchorStore): { lines: string[]; anchors: string[]; finalNewline: boolean } {
	return { lines: [""], anchors: [anchors.mint()], finalNewline: false };
}

interface TransferRequest {
	from: string;
	to: string;
	anchor: string;
	direction: "after" | "before";
}

export function createTransferTool(
	mode: "copy" | "move",
	anchors: AnchorStore,
	getConfig: () => HashlineConfig,
): ToolDefinition<typeof transferSchema, EditDetails> {
	const verb = mode === "copy" ? "copied" as const : "moved" as const;
	return {
		name: mode,
		label: mode,
		description: mode === "copy"
			? "Copy a range of lines by anchor and insert them after or before a destination anchor. The source stays unchanged. The result is a post-edit diff with fresh anchors."
			: "Move a range of lines by anchor to after or before a destination anchor. The source range is removed and inserted once. The result is a post-edit diff with fresh anchors.",
		promptSnippet: mode === "copy" ? "Copy anchored lines to a destination anchor" : "Move anchored lines to a destination anchor",
		promptGuidelines: [
			mode === "copy"
				? "Use copy to duplicate lines without retyping them. Pass anchors for the source range and the destination line, with direction after or before."
				: "Use move to relocate lines without retyping them. Pass anchors for the source range and the destination line, with direction after or before.",
			"Use only live anchors from read, a post-edit diff, or a stale-anchor error. Never use line numbers.",
		],
		parameters: transferSchema,
		executionMode: "sequential",
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			if (signal?.aborted) throw new Error("Operation aborted");
			const cwd = ctx?.cwd ?? process.cwd();
			const request = params as TransferRequest;
			const from = requireAnchor(request.from, "from");
			const to = requireAnchor(request.to, "to");
			const destinationAnchor = requireAnchor(request.anchor, "anchor");
			const fromOwner = anchors.resolve(from);
			const toOwner = anchors.resolve(to);
			const destinationOwner = anchors.resolve(destinationAnchor);
			if (!fromOwner || !toOwner) {
				throw new HashlineError("E_STALE_ANCHOR", `Anchor ${!fromOwner ? from : to} is not live in this session. Read the file, then use anchors from that read.`);
			}
			if (fromOwner.path !== toOwner.path) {
				throw new HashlineError("E_BAD_SHAPE", "from and to must belong to one file.");
			}
			if (!destinationOwner) {
				throw new HashlineError("E_STALE_ANCHOR", `Anchor ${destinationAnchor} is not live in this session. Read the file, then use anchors from that read.`);
			}
			const sourcePath = fromOwner.path;
			const destinationPath = destinationOwner.path;
			const config = getConfig();

			return await withMutationQueues(mode === "move" ? [sourcePath, destinationPath] : [sourcePath, destinationPath], async () => {
				const source = await refreshFile(anchors, sourcePath);
				const destination = destinationPath === sourcePath ? source : await refreshFile(anchors, destinationPath);
				const nextFrom = anchors.resolve(from);
				const nextTo = anchors.resolve(to);
				const nextDestination = anchors.resolve(destinationAnchor);
				if (!nextFrom || !nextTo || nextFrom.path !== sourcePath || nextTo.path !== sourcePath) {
					const preview = rowLines(source, 0, PREVIEW_LINES - 1).map((row) => anchoredPreview(row));
					anchors.serve(sourcePath, rowLines(source, 0, PREVIEW_LINES - 1).map((row) => row.anchor));
					throw new HashlineError("E_STALE_ANCHOR", `The source changed on disk and its anchors were re-minted. Read ${displayPath(sourcePath, cwd)} again, or use the rows below.`, preview);
				}
				if (!nextDestination || nextDestination.path !== destinationPath) {
					const preview = rowLines(destination, 0, PREVIEW_LINES - 1).map((row) => anchoredPreview(row));
					anchors.serve(destinationPath, rowLines(destination, 0, PREVIEW_LINES - 1).map((row) => row.anchor));
					throw new HashlineError("E_STALE_ANCHOR", `The destination changed on disk and its anchors were re-minted. Read ${displayPath(destinationPath, cwd)} again, or use the rows below.`, preview);
				}
				if (!anchors.isServed(sourcePath, from) || !anchors.isServed(sourcePath, to)) {
					const rows = rowLines(source, nextFrom.line, nextTo.line);
					anchors.serve(sourcePath, rows.map((row) => row.anchor));
					throw new HashlineError("E_RANGE_STALE", "The source anchors were never shown in this session. Use the current rows below for the retry.", rows.map(anchoredPreview));
				}
				if (!anchors.isServed(destinationPath, destinationAnchor)) {
					const rows = rowLines(destination, Math.max(0, nextDestination.line - 1), nextDestination.line + 1);
					anchors.serve(destinationPath, rows.map((row) => row.anchor));
					throw new HashlineError("E_RANGE_STALE", "The destination anchor was never shown in this session. Use the current rows below for the retry.", rows.map(anchoredPreview));
				}

				const hints: string[] = [];
				let fromLine = nextFrom.line;
				let toLine = nextTo.line;
				if (fromLine > toLine) {
					[fromLine, toLine] = [toLine, fromLine];
					hints.push("[H_RANGE_REVERSED] The range was applied in document order.");
				}
				const sourcePathLabel = displayPath(sourcePath, cwd);
				const destinationPathLabel = displayPath(destinationPath, cwd);
				const sourceLines = source.lines.slice(fromLine, toLine + 1);

				if (mode === "move" && sourcePath === destinationPath) {
					const destinationLine = nextDestination.line;
					if (destinationLine >= fromLine && destinationLine <= toLine) {
						throw new HashlineError("E_BAD_SHAPE", "The destination anchor is inside the source range being moved.");
					}
					const count = sourceLines.length;
					const insertOld = request.direction === "after" ? destinationLine + 1 : destinationLine;
					const remainingLines = [...source.lines.slice(0, fromLine), ...source.lines.slice(toLine + 1)];
					const remainingAnchors = [...source.anchors.slice(0, fromLine), ...source.anchors.slice(toLine + 1)];
					const insertAt = insertOld > toLine ? insertOld - count : insertOld;
					const insertedAnchors = sourceLines.map(() => anchors.mint());
					const lines = [...remainingLines.slice(0, insertAt), ...sourceLines, ...remainingLines.slice(insertAt)];
					const nextAnchors = [...remainingAnchors.slice(0, insertAt), ...insertedAnchors, ...remainingAnchors.slice(insertAt)];
					const finalNewline = source.finalNewline;
					const content = joinLines(lines, source.eol, finalNewline);
					if (content === source.content) {
						return noChangeResult(destinationPathLabel, verb, hints);
					}
					const nextState: FileState = { content, lines, anchors: nextAnchors, eol: source.eol, finalNewline, bom: source.bom, mixedEndings: false };
					await writeSingle(anchors, sourcePath, source, nextState, destinationPathLabel);
					const context = Math.max(0, Math.min(10, config.diffContextLines));
					const destinationDiff = insertionDiff(nextState, insertAt, count, `Moved ${count} line${count === 1 ? "" : "s"} to line ${insertAt + 1} in ${destinationPathLabel}.`, destinationPathLabel, context);
					const sourceDiff = removalDiff(source, fromLine, toLine, `Moved lines ${fromLine + 1}-${toLine + 1} out of ${sourcePathLabel}.`, sourcePathLabel, 0);
					anchors.serve(sourcePath, [...destinationDiff.anchors, ...sourceDiff.anchors]);
					const text = withNotes(`${destinationDiff.text}\n\n${sourceDiff.text}`, hints);
					return {
						content: [{ type: "text" as const, text }],
						details: {
							path: destinationPathLabel,
							verb,
							firstChangedLine: insertAt + 1,
							anchors: [...new Set([...destinationDiff.anchors, ...sourceDiff.anchors])],
							anchorsOmitted: destinationDiff.truncated || sourceDiff.truncated,
							warnings: [],
							hints,
						},
					};
				}

				// Copy (same or other file) and cross-file move share the destination insertion.
				const insertAt = request.direction === "after" ? nextDestination.line + 1 : nextDestination.line;
				const insertedAnchors = sourceLines.map(() => anchors.mint());
				const destinationLines = [...destination.lines.slice(0, insertAt), ...sourceLines, ...destination.lines.slice(insertAt)];
				const destinationAnchors = [...destination.anchors.slice(0, insertAt), ...insertedAnchors, ...destination.anchors.slice(insertAt)];
				const destinationFinalNewline = destination.finalNewline;
				const destinationContent = joinLines(destinationLines, destination.eol, destinationFinalNewline);
				if (destinationContent === destination.content && mode === "copy") {
					return noChangeResult(destinationPathLabel, verb, hints);
				}
				const destinationNext: FileState = {
					content: destinationContent,
					lines: destinationLines,
					anchors: destinationAnchors,
					eol: destination.eol,
					finalNewline: destinationFinalNewline,
					bom: destination.bom,
					mixedEndings: false,
				};

				let sourceNext: FileState | undefined;
				if (mode === "move") {
					const remainingLines = [...source.lines.slice(0, fromLine), ...source.lines.slice(toLine + 1)];
					const remainingAnchors = [...source.anchors.slice(0, fromLine), ...source.anchors.slice(toLine + 1)];
					let lines = remainingLines;
					let anchorsForSource = remainingAnchors;
					let finalNewline = finalNewlineAfterRemoval(source, fromLine, toLine, remainingLines.length);
					if (lines.length === 0) {
						const empty = emptyLineState(source, anchors);
						lines = empty.lines;
						anchorsForSource = empty.anchors;
						finalNewline = empty.finalNewline;
					}
					sourceNext = {
						content: joinLines(lines, source.eol, finalNewline),
						lines,
						anchors: anchorsForSource,
						eol: source.eol,
						finalNewline,
						bom: source.bom,
						mixedEndings: false,
					};
				}

				if (sourceNext) {
					await writeTwo(anchors, [
						{ path: sourcePath, before: source, after: sourceNext },
						{ path: destinationPath, before: destination, after: destinationNext },
					], destinationPathLabel);
				} else {
					await writeSingle(anchors, destinationPath, destination, destinationNext, destinationPathLabel);
				}

				const context = Math.max(0, Math.min(10, config.diffContextLines));
				const destinationHeader = mode === "copy"
					? `Copied ${sourceLines.length} line${sourceLines.length === 1 ? "" : "s"} from ${sourcePathLabel} to line ${insertAt + 1} in ${destinationPathLabel}.`
					: `Moved ${sourceLines.length} line${sourceLines.length === 1 ? "" : "s"} to line ${insertAt + 1} in ${destinationPathLabel}.`;
				const destinationDiff = insertionDiff(destinationNext, insertAt, sourceLines.length, destinationHeader, destinationPathLabel, context);
				let text = destinationDiff.text;
				let allAnchors = destinationDiff.anchors;
				let truncated = destinationDiff.truncated;
				if (mode === "move" && sourceNext) {
					const sourceDiff = removalDiff(source, fromLine, toLine, `Removed moved lines ${fromLine + 1}-${toLine + 1} from ${sourcePathLabel}.`, sourcePathLabel, 0);
					text += `\n\n${sourceDiff.text}`;
					allAnchors = [...destinationDiff.anchors, ...sourceDiff.anchors];
					truncated = truncated || sourceDiff.truncated;
					anchors.serve(sourcePath, sourceDiff.anchors);
				}
				anchors.serve(destinationPath, destinationDiff.anchors);
				return {
					content: [{ type: "text" as const, text: withNotes(text, hints) }],
					details: {
						path: destinationPathLabel,
						verb,
						firstChangedLine: insertAt + 1,
						anchors: allAnchors,
						anchorsOmitted: truncated,
						warnings: [],
						hints,
						...(mode === "move" && sourcePath !== destinationPath ? { sourcePath: sourcePathLabel } : {}),
					},
				};
			});
		},
	};
}

const PREVIEW_LINES = 40;

function anchoredPreview(row: DiffLine): string {
	return `${row.anchor}\u2502${row.text}`;
}

function noChangeResult(pathLabel: string, verb: EditDetails["verb"], hints: string[]) {
	return {
		content: [{ type: "text" as const, text: `No changes made to ${pathLabel}.` }],
		details: {
			path: pathLabel,
			verb,
			firstChangedLine: 1,
			anchors: [],
			anchorsOmitted: false,
			warnings: [],
			hints,
		},
	};
}

async function writeSingle(anchors: AnchorStore, path: string, before: FileState, after: FileState, pathLabel: string): Promise<void> {
	const previousUndo = anchors.undoEntry(path);
	anchors.saveUndo(path, { path, before, after });
	try {
		await writeFile(path, encodeText(after), "utf8");
	} catch (error) {
		if (previousUndo) anchors.saveUndo(path, previousUndo);
		else anchors.clearUndo(path);
		throw new HashlineError("E_WRITE_FAILED", `Writing ${pathLabel} failed: ${(error as Error).message}`);
	}
	anchors.setRecord(path, after);
}

async function writeTwo(
	anchors: AnchorStore,
	entries: Array<{ path: string; before: FileState; after: FileState }>,
	pathLabel: string,
): Promise<void> {
	const previousUndos = entries.map((entry) => anchors.undoEntry(entry.path));
	entries.forEach((entry) => anchors.saveUndo(entry.path, { path: entry.path, before: entry.before, after: entry.after }));
	const written: Array<{ path: string; before: FileState }> = [];
	try {
		for (const entry of entries) {
			await writeFile(entry.path, encodeText(entry.after), "utf8");
			written.push({ path: entry.path, before: entry.before });
		}
	} catch (error) {
		for (const item of written) {
			await writeFile(item.path, encodeText(item.before), "utf8").catch(() => {});
		}
		entries.forEach((entry, index) => {
			const previous = previousUndos[index];
			if (previous) anchors.saveUndo(entry.path, previous);
			else anchors.clearUndo(entry.path);
		});
		throw new HashlineError("E_WRITE_FAILED", `Writing ${pathLabel} failed: ${(error as Error).message}`);
	}
	// Source first removes moved anchors from the index; destination then installs its fresh anchors.
	for (const entry of entries) anchors.setRecord(entry.path, entry.after);
}
