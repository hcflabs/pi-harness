import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { createGrepToolDefinition } from "@earendil-works/pi-coding-agent";
import { readTextFile } from "./file.ts";
import { resolveExistingToolPath } from "./paths.ts";
import type { AnchorStore, FileState } from "./store.ts";

const MATCH_LINE = /^(.*?):(\d+): ([\s\S]*)$/;
const CONTEXT_LINE = /^(.*?)-(\d+)- ([\s\S]*)$/;

/**
 * Add served anchors to the match and context rows of built-in grep output.
 * Lines whose file or line cannot be resolved stay as plain grep output.
 */
export async function anchorGrepText(
	anchors: AnchorStore,
	text: string,
	options: { cwd: string; inputPath?: string; signal?: AbortSignal },
): Promise<string> {
	const searchRoot = await resolveExistingToolPath(options.inputPath ?? ".", options.cwd, options.signal);
	let isDirectory = false;
	try {
		isDirectory = (await stat(searchRoot)).isDirectory();
	} catch {
		return text;
	}
	const states = new Map<string, FileState | null>();
	const served = new Map<string, string[]>();
	const loadState = async (absolutePath: string): Promise<FileState | null> => {
		if (states.has(absolutePath)) return states.get(absolutePath)!;
		let state: FileState | null = null;
		try {
			state = anchors.load(absolutePath, await readTextFile(absolutePath)).state;
		} catch {
			state = null;
		}
		states.set(absolutePath, state);
		return state;
	};
	const parse = async (line: string): Promise<{ pathText: string; lineNumber: number; content: string; anchor: string; separator: ":" | "-" } | undefined> => {
		const candidates: Array<{ pathText: string; lineNumber: number; content: string; separator: ":" | "-" }> = [];
		const match = MATCH_LINE.exec(line);
		if (match) candidates.push({ pathText: match[1]!, lineNumber: Number.parseInt(match[2]!, 10), content: match[3]!, separator: ":" });
		const context = CONTEXT_LINE.exec(line);
		if (context) candidates.push({ pathText: context[1]!, lineNumber: Number.parseInt(context[2]!, 10), content: context[3]!, separator: "-" });
		for (const parsed of candidates) {
			if (!Number.isSafeInteger(parsed.lineNumber) || parsed.lineNumber < 1) continue;
			const absolutePath = isDirectory ? resolve(searchRoot, parsed.pathText) : searchRoot;
			const state = await loadState(absolutePath);
			if (!state || parsed.lineNumber > state.lines.length) continue;
			return { ...parsed, anchor: state.anchors[parsed.lineNumber - 1]! };
		}
		return undefined;
	};

	let changed = false;
	const lines: string[] = [];
	for (const line of text.split("\n")) {
		const parsed = await parse(line);
		if (!parsed) {
			lines.push(line);
			continue;
		}
		const absolutePath = isDirectory ? resolve(searchRoot, parsed.pathText) : searchRoot;
		const list = served.get(absolutePath);
		if (list) list.push(parsed.anchor);
		else served.set(absolutePath, [parsed.anchor]);
		const gutter = parsed.separator === ":" ? `${parsed.lineNumber}:` : `${parsed.lineNumber}-`;
		lines.push(`${parsed.pathText}${parsed.separator}${gutter} ${parsed.anchor}\u2502${parsed.content}`);
		changed = true;
	}
	for (const [path, list] of served) anchors.serve(path, list);
	return changed ? lines.join("\n") : text;
}

export function createAnchoredGrepTool(anchors: AnchorStore): ReturnType<typeof createGrepToolDefinition> {
	const builtin = createGrepToolDefinition(process.cwd());
	const tool: ReturnType<typeof createGrepToolDefinition> = {
		...builtin,
		description: "Search file contents for a pattern. Returns matching lines with file paths, line numbers, and 5-letter anchors. Respects .gitignore. Output is truncated to 100 matches or 50KB (whichever is hit first). The anchor on each match or context row is served for that line, so replace or insert can use it without a separate read.",
		promptSnippet: "Search file contents and return anchored rows for matches",
		promptGuidelines: [
			"Use grep to find lines. Every match and context row carries a 5-letter anchor before │; use that anchor in replace or insert without reading the file first.",
		],
		executionMode: "sequential",
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			const result = await builtin.execute(toolCallId, params, signal, onUpdate, ctx);
			const content = result.content ?? [];
			const index = content.findIndex((block) => block.type === "text");
			if (index < 0) return result;
			const block = content[index] as { type: "text"; text: string };
			if (typeof block.text !== "string") return result;
			const transformed = await anchorGrepText(anchors, block.text, {
				cwd: ctx?.cwd ?? process.cwd(),
				inputPath: typeof params.path === "string" ? params.path : undefined,
				signal,
			});
			if (transformed === block.text) return result;
			const nextContent = [...content];
			nextContent[index] = { ...block, text: transformed };
			return { ...result, content: nextContent };
		},
	};
	return tool;
}