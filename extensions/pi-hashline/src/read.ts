import { createReadToolDefinition, detectSupportedImageMimeTypeFromFile, type ReadToolDetails, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type, type Static } from "typebox";
import { HashlineError } from "./errors.ts";
import { readTextFile, statFile } from "./file.ts";
import { displayPath, resolveExistingToolPath } from "./paths.ts";
import { anchoredRow, buildRowBlock } from "./rows.ts";
import type { AnchorStore } from "./store.ts";

const readSchema = Type.Object({
	path: Type.String({ description: "Path to the file to read (relative or absolute)" }),
	offset: Type.Optional(Type.Union([Type.Number(), Type.String()], {
		description: "Line number (1-indexed) or a served anchor to start from",
	})),
	limit: Type.Optional(Type.Number({ description: "Maximum number of lines to return from offset" })),
});

/** Parse a count that may arrive as a number or a numeric string; undefined when absent or not finite. */
function parseOptionalCount(value: unknown): number | undefined {
	const parsed = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number.parseInt(value.trim(), 10) : value;
	return typeof parsed === "number" && Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : undefined;
}

export type AnchoredReadInput = Static<typeof readSchema>;

/** Register the anchored read tool, which replaces the built-in read tool. */
export function createAnchoredReadTool(
	anchors: AnchorStore,
): ToolDefinition<typeof readSchema, ReadToolDetails | undefined> {
	return {
		name: "read",
		label: "read",
		description: `Read a text file as anchored rows. Every row is anchor│content: a 5-letter anchor, then the line text. Edit by anchor with replace or insert, never by line number. Output is cut at 2000 lines or 50KB. Images are sent as attachments. Binary and UTF-16 files are rejected.`,
		promptSnippet: "Read file contents as anchor│content rows",
		promptGuidelines: [
			"Use read to examine files. Every read row starts with a 5-letter anchor before │. Use that anchor in replace and insert; never count lines.",
			"Use read again when replace or insert reports a stale anchor or a row that was never shown.",
		],
		parameters: readSchema,
		executionMode: "sequential",
		directCallError(toolName) {
			if (toolName === "edit") {
				return "The edit tool is off while pi-hashline is active. Call read, then replace or insert with the row anchors.";
			}
			return undefined;
		},
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			if (signal?.aborted) throw new Error("Operation aborted");
			const cwd = ctx?.cwd ?? process.cwd();
			const absolutePath = await resolveExistingToolPath(params.path, cwd, signal);
			await statFile(absolutePath);

			const mimeType = await detectSupportedImageMimeTypeFromFile(absolutePath);
			if (mimeType) {
				const offset = parseOptionalCount(params.offset);
				return createReadToolDefinition(cwd).execute(
					_toolCallId,
					{ path: params.path, offset, limit: parseOptionalCount(params.limit) },
					signal,
					_onUpdate,
					ctx,
				);
			}

			const decoded = await readTextFile(absolutePath);
			const { state } = anchors.load(absolutePath, decoded);
			const pathLabel = displayPath(absolutePath, cwd);

			let start = 0;
			if (typeof params.offset === "string") {
				const trimmed = params.offset.trim();
				if (/^\d+$/.test(trimmed)) {
					start = Math.max(0, Number.parseInt(trimmed, 10) - 1);
				} else {
					const owner = anchors.resolve(trimmed);
					if (!owner || owner.path !== absolutePath) {
						throw new HashlineError("E_STALE_ANCHOR", `Anchor ${params.offset} is not live for ${pathLabel}. Read the file again.`);
					}
					start = owner.line;
				}
			} else if (typeof params.offset === "number" && Number.isFinite(params.offset)) {
				start = Math.max(0, Math.floor(params.offset) - 1);
			}
			if (start >= state.lines.length) {
				throw new HashlineError("E_BAD_SHAPE", `Offset ${params.offset} is beyond the end of the file (${state.lines.length} lines).`);
			}
			const limitValue = parseOptionalCount(params.limit);
			const requested = limitValue ?? state.lines.length - start;
			const end = Math.min(state.lines.length, start + requested);

			const rows: string[] = [];
			for (let line = start; line < end; line++) {
				rows.push(anchoredRow(state.anchors[line]!, state.lines[line]!, line + 1, pathLabel));
			}
			const block = buildRowBlock(rows);
			anchors.serve(absolutePath, block.anchors);

			let text = block.text;
			const shown = block.rows.length;
			const totalLines = state.lines.length;
			const nextLine = start + shown;
			if (block.truncation.truncated) {
				text += `\n\n[Showing lines ${start + 1}-${start + shown} of ${totalLines}. Use offset=${state.anchors[nextLine]} to continue.]`;
			} else if (nextLine < totalLines) {
				text += `\n\n[${totalLines - nextLine} more lines in file. Use offset=${state.anchors[nextLine]} to continue.]`;
			}

			const details = block.truncation.truncated
				? {
					truncation: {
						...block.truncation,
						totalLines,
						outputLines: shown,
					},
				}
				: undefined;
			return { content: [{ type: "text", text }], details };
		},
	};
}

/** The anchored rows for a whole file, used by the write echo. */
export function anchoredFileRows(state: { lines: string[]; anchors: string[] }, pathLabel: string): string[] {
	return state.lines.map((line, index) => anchoredRow(state.anchors[index]!, line, index + 1, pathLabel));
}
