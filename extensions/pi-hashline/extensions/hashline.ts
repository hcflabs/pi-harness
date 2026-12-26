import { createGrepToolDefinition, createReadToolDefinition, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { formatConfigIssues, registerConfigReporting } from "@hcflabs/pi-config-store";
import { createHashlineConfigStore, DEFAULT_CONFIG, type HashlineConfig } from "../src/config.ts";
import { createTransferTool } from "../src/copy-move.ts";
import { createInsertTool, createReplaceTool, createUndoTool } from "../src/edit.ts";
import { readTextFile } from "../src/file.ts";
import { createAnchoredGrepTool } from "../src/grep.ts";
import { createOutlineTool } from "../src/outline.ts";
import { displayPath, resolveToolPath } from "../src/paths.ts";
import { anchoredFileRows, createAnchoredReadTool } from "../src/read.ts";
import { buildRowBlock } from "../src/rows.ts";
import { AnchorStore } from "../src/store.ts";

const ANCHORED_TOOL_NAMES = ["replace", "insert", "undo_last_change", "copy", "move", "outline"];

function statusText(config: HashlineConfig, configPath: string): string {
	return config.enabled
		? `pi-hashline enabled. Anchored read, grep, and outline with replace, insert, copy, move, and undo_last_change; built-in edit is off. Diff context: ${config.diffContextLines}. Config: ${configPath}`
		: `pi-hashline disabled. Built-in read, grep, and edit are active. Config: ${configPath}`;
}

export default function hashlineExtension(pi: ExtensionAPI): void {
	const configStore = createHashlineConfigStore();
	const reporter = registerConfigReporting(pi, [configStore]);
	const anchors = new AnchorStore();
	let config: HashlineConfig = { ...DEFAULT_CONFIG };
	let active = false;
	let removedEdit = false;
	let grepAdded = false;

	const readTool = createAnchoredReadTool(anchors);
	const grepTool = createAnchoredGrepTool(anchors);
	const outlineTool = createOutlineTool(anchors);
	const replaceTool = createReplaceTool(anchors, () => config);
	const insertTool = createInsertTool(anchors, () => config);
	const copyTool = createTransferTool("copy", anchors, () => config);
	const moveTool = createTransferTool("move", anchors, () => config);
	const undoTool = createUndoTool(anchors, () => config);
	const builtinRead = createReadToolDefinition(process.cwd());
	const builtinGrep = createGrepToolDefinition(process.cwd());

	function disableBuiltinEdit(): void {
		const current = pi.getActiveTools();
		if (!current.includes("edit")) return;
		removedEdit = true;
		pi.setActiveTools([...new Set([...current.filter((name) => name !== "edit"), ...ANCHORED_TOOL_NAMES, "read"])]);
	}

	function enable(): void {
		active = true;
		grepAdded = !pi.getActiveTools().includes("grep");
		pi.registerTool(readTool);
		pi.registerTool(grepTool);
		pi.registerTool(outlineTool);
		pi.registerTool(replaceTool);
		pi.registerTool(insertTool);
		pi.registerTool(copyTool);
		pi.registerTool(moveTool);
		pi.registerTool(undoTool);
		disableBuiltinEdit();
		const current = pi.getActiveTools();
		pi.setActiveTools([...new Set([...current, ...ANCHORED_TOOL_NAMES, "read", "grep"])]);
	}

	function disable(): void {
		active = false;
		pi.registerTool(builtinRead);
		pi.registerTool(builtinGrep);
		const current = pi.getActiveTools().filter((name: string) => !ANCHORED_TOOL_NAMES.includes(name) && !(name === "grep" && grepAdded));
		pi.setActiveTools(removedEdit ? [...new Set([...current, "edit"])] : current);
		grepAdded = false;
	}

	function apply(next: HashlineConfig): void {
		config = next;
		if (next.enabled) enable();
		else disable();
	}

	pi.on("session_start", async (_event, ctx) => {
		anchors.clear();
		const loaded = configStore.loadSync();
		reporter.report(ctx, configStore, loaded);
		apply(loaded.status === "ok" ? loaded.value : { ...DEFAULT_CONFIG, enabled: false });
	});

	// Another extension can activate the built-in edit tool after startup.
	pi.on("before_agent_start", () => {
		if (active) disableBuiltinEdit();
	});

	// After a write, serve the written file so the next edit needs no read.
	pi.on("tool_result", async (event, ctx) => {
		if (!active || event.toolName !== "write" || event.isError) return;
		const input = event.input as { path?: unknown } | undefined;
		if (typeof input?.path !== "string") return;
		try {
			const absolutePath = resolveToolPath(input.path, ctx.cwd);
			const decoded = await readTextFile(absolutePath);
			const { state } = anchors.load(absolutePath, decoded);
			const pathLabel = displayPath(absolutePath, ctx.cwd);
			const block = buildRowBlock(anchoredFileRows(state, pathLabel));
			anchors.serve(absolutePath, block.anchors);
			const footer = block.truncation.truncated
				? `\n[${state.lines.length} lines written; use read for the rest.]`
				: "";
			return { content: [...event.content, { type: "text" as const, text: `\n\nAnchors for ${pathLabel}:\n${block.text}${footer}` }] };
		} catch {
			return;
		}
	});

	pi.registerCommand("hashline", {
		description: "Show or change anchored editing settings",
		handler: async (args, ctx) => {
			const loaded = configStore.loadSync();
			reporter.report(ctx, configStore, loaded);
			if (loaded.status !== "ok") {
				ctx.ui.notify(`pi-hashline disabled (${configStore.path}): ${formatConfigIssues(loaded.issues)}`, "error");
				return;
			}
			const input = args.trim();
			if (input === "" || input === "status") {
				ctx.ui.notify(statusText(loaded.value, configStore.path), "info");
				return;
			}
			if (input === "on" || input === "off") {
				const next = { ...loaded.value, enabled: input === "on" };
				await configStore.save(next);
				apply(next);
				ctx.ui.notify(statusText(next, configStore.path), "info");
				return;
			}
			const diff = input.match(/^diff\s+(\d+)$/);
			if (diff) {
				const value = Number(diff[1]);
				if (value > 10) throw new Error("Usage: /hashline diff <0-10>");
				const next = { ...loaded.value, diffContextLines: value };
				await configStore.save(next);
				apply(next);
				ctx.ui.notify(`pi-hashline diff context lines: ${value}.`, "info");
				return;
			}
			throw new Error("Usage: /hashline [status|on|off|diff <0-10>]");
		},
	});
}
