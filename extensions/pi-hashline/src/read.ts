import { createReadToolDefinition, detectSupportedImageMimeTypeFromFile, type ReadToolDetails, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type, type Static } from "typebox";
import { HashlineError } from "./errors.ts";
import { readTextFile, statFile } from "./file.ts";
import { displayPath, resolveToolPath } from "./paths.ts";
import { anchoredRow, buildRowBlock } from "./rows.ts";
import type { AnchorStore } from "./store.ts";

const readSchema = Type.Object({
	path: Type.String({ description: "Path to the file to read (relative or absolute)" }),
	offset: Type.Optional(Type.Union([Type.Number(), Type.String()], {
		description: "Line number (1-indexed) or a served anchor to start from",
	})),
	limit: Type.Optional(Type.Number({ description: "Maximum number of lines to return from offset" })),
});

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
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			if (signal?.aborted) throw new Error("Operation aborted");
			const cwd = ctx?.cwd ?? process.cwd();
			const absolutePath = resolveToolPath(params.path, cwd);
			await statFile(absolutePath);

			const mimeType = await detectSupportedImageMimeTypeFromFile(absolutePath);
			if (mimeType) {
				const offset = typeof params.offset === "number" ? params.offset : undefined;
				return createReadToolDefinition(cwd).execute(
					_toolCallId,
					{ path: params.path, offset, limit: params.limit },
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
				const owner = anchors.resolve(params.offset.trim());
				if (!owner || owner.path !== absolutePath) {
					throw new HashlineError("E_STALE_ANCHOR", `Anchor ${params.offset} is not live for ${pathLabel}. Read the file again.`);
				}
				start = owner.line;
			} else if (typeof params.offset === "number" && Number.isFinite(params.offset)) {
				start = Math.max(0, Math.floor(params.offset) - 1);
			}
			if (start >= state.lines.length) {
				throw new HashlineError("E_BAD_SHAPE", `Offset ${params.offset} is beyond the end of the file (${state.lines.length} lines).`);
			}
			const requested = typeof params.limit === "number" && Number.isFinite(params.limit)
				? Math.max(0, Math.floor(params.limit))
				: state.lines.length - start;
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
