import { extname } from "node:path";
import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { readTextFile } from "./file.ts";
import { displayPath, resolveExistingToolPath } from "./paths.ts";
import { anchoredRow, buildRowBlock } from "./rows.ts";
import type { AnchorStore } from "./store.ts";

const outlineSchema = Type.Object({
	path: Type.String({ description: "Path of the file to outline" }),
	limit: Type.Optional(Type.Number({ description: "Maximum outline rows to return (default 400)" })),
});

const DEFAULT_LIMIT = 400;
const MAX_LIMIT = 2000;

const MARKDOWN_EXTENSIONS = new Set([".md", ".mdx", ".markdown"]);
const SCRIPT_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"]);
const PYTHON_EXTENSIONS = new Set([".py", ".pyi"]);
const GO_EXTENSIONS = new Set([".go"]);
const RUST_EXTENSIONS = new Set([".rs"]);
const BRACED_EXTENSIONS = new Set([".java", ".kt", ".kts", ".cs", ".cpp", ".cc", ".cxx", ".c", ".h", ".hpp", ".swift", ".scala", ".php", ".dart"]);
const RUBY_EXTENSIONS = new Set([".rb", ".rake"]);
const SHELL_EXTENSIONS = new Set([".sh", ".bash", ".zsh"]);
const SQL_EXTENSIONS = new Set([".sql"]);

const HEADING = /^(#{1,6})\s+\S/;
const SCRIPT_SYMBOL = /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|class|interface|type|enum|namespace|module)\s+[A-Za-z_$]/;
const SCRIPT_BINDING = /^(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=/;
const PYTHON_SYMBOL = /^\s*(?:async\s+)?(?:def|class)\s+[A-Za-z_]/;
const GO_SYMBOL = /^(?:type|func|var|const)\s+/;
const RUST_SYMBOL = /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:const\s+)?(?:fn|struct|enum|trait|impl|mod|type|static|macro_rules!)\b/;
const BRACED_SYMBOL = /^\s*(?:(?:public|private|protected|internal|static|final|abstract|override|virtual|sealed|open|async|suspend|inline|data|partial|export)\s+)*(?:class|interface|enum|record|struct|trait|object|fun|func|function|namespace|module|type)\s+[A-Za-z_<]/;
const BRACED_METHOD = /^\s{1,8}(?:(?:public|private|protected|internal|static|final|abstract|override|virtual|synchronized|native|default|async|suspend)\s+)+(?:[A-Za-z_<][\w<>\[\],.? ]*\s+)?[A-Za-z_]\w*\s*\(/;
const RUBY_SYMBOL = /^\s*(?:def|class|module)\s+[A-Za-z_]/;
const SHELL_SYMBOL = /^(?:function\s+[A-Za-z_]\w*\s*(?:\(\s*\))?|(?:export\s+)?[A-Za-z_]\w*\s*\(\s*\)\s*\{)/;
const SQL_SYMBOL = /^\s*(?:CREATE|ALTER)\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW|INDEX|FUNCTION|PROCEDURE|TRIGGER)\b/i;

function outlineMatchers(extension: string): Array<(line: string) => boolean> {
	if (MARKDOWN_EXTENSIONS.has(extension)) return [(line) => HEADING.test(line)];
	if (SCRIPT_EXTENSIONS.has(extension)) return [(line) => SCRIPT_SYMBOL.test(line) || SCRIPT_BINDING.test(line)];
	if (PYTHON_EXTENSIONS.has(extension)) return [(line) => PYTHON_SYMBOL.test(line)];
	if (GO_EXTENSIONS.has(extension)) return [(line) => GO_SYMBOL.test(line)];
	if (RUST_EXTENSIONS.has(extension)) return [(line) => RUST_SYMBOL.test(line)];
	if (BRACED_EXTENSIONS.has(extension)) return [(line) => BRACED_SYMBOL.test(line) || BRACED_METHOD.test(line)];
	if (RUBY_EXTENSIONS.has(extension)) return [(line) => RUBY_SYMBOL.test(line)];
	if (SHELL_EXTENSIONS.has(extension)) return [(line) => SHELL_SYMBOL.test(line)];
	if (SQL_EXTENSIONS.has(extension)) return [(line) => SQL_SYMBOL.test(line)];
	return [];
}

export function createOutlineTool(anchors: AnchorStore): ToolDefinition<typeof outlineSchema, undefined> {
	return {
		name: "outline",
		label: "outline",
		description: "Return an anchor-stamped structural outline of a source file: one anchor│line row for each top-level declaration, class member, Markdown heading, or SQL definition. Use it to find the right lines in a large file, then read the needed range by anchor or line offset without reading the whole file.",
		promptSnippet: "Outline a file's declarations as anchor rows",
		promptGuidelines: [
			"Use outline before reading a large source file. It returns live anchors for declaration rows; use read with offset and limit for the body around a symbol.",
			"outline is heuristic for some languages; if it misses a symbol, use read or grep.",
		],
		parameters: outlineSchema,
		executionMode: "sequential",
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			if (signal?.aborted) throw new Error("Operation aborted");
			const cwd = ctx?.cwd ?? process.cwd();
			const absolutePath = await resolveExistingToolPath(params.path, cwd, signal);
			const decoded = await readTextFile(absolutePath);
			const pathLabel = displayPath(absolutePath, cwd);
			const state = anchors.load(absolutePath, decoded).state;
			const matchers = outlineMatchers(extname(absolutePath).toLowerCase());
			const rows: string[] = [];
			const matchedLines: number[] = [];
			const limitValue = params.limit === undefined ? DEFAULT_LIMIT : Math.max(1, Math.min(MAX_LIMIT, Math.floor(params.limit)));
			for (let line = 0; line < state.lines.length && matchedLines.length < limitValue; line++) {
				const text = state.lines[line]!;
				if (!matchers.some((match) => match(text))) continue;
				matchedLines.push(line);
				rows.push(anchoredRow(state.anchors[line]!, text, line + 1, pathLabel));
			}
			const fallback = matchedLines.length === 0;
			if (fallback) {
				const fallbackCount = Math.min(40, state.lines.length);
				for (let line = 0; line < fallbackCount; line++) {
					matchedLines.push(line);
					rows.push(anchoredRow(state.anchors[line]!, state.lines[line]!, line + 1, pathLabel));
				}
			}
			const block = buildRowBlock(rows);
			anchors.serve(absolutePath, block.anchors);
			const header = `Outline of ${pathLabel} (${state.lines.length} lines)${fallback ? ": no declarations matched; showing the start of the file" : ""}.`;
			const footer = block.truncation.truncated
				? `\n[Outline cut to ${block.rows.length} of ${rows.length} rows. Use limit or narrow with grep.]`
				: matchedLines.length >= limitValue
					? `\n[Outline limited to ${limitValue} rows; use limit for more.]`
					: "";
			return {
				content: [{ type: "text" as const, text: `${header}\n${block.text}${footer}` }],
				details: undefined,
			};
		},
	};
}
