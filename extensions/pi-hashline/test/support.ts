import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext, ExtensionToolContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { TestContext } from "node:test";

/** A temporary session directory that is removed after the test. */
export async function workspace(t: TestContext): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), "pi-hashline-test-"));
	t.after(() => rm(directory, { recursive: true, force: true }));
	return directory;
}

/** Write one fixture file and return its absolute path. */
export async function fixture(directory: string, name: string, content: string): Promise<string> {
	const path = join(directory, name);
	await writeFile(path, content, "utf8");
	return path;
}

export function toolContext(cwd: string): ExtensionToolContext {
	return {
		cwd,
		mode: "rpc",
		hasUI: false,
		model: undefined,
		tools: [],
		executeTool: async () => ({ content: [], details: undefined }),
		ui: {
			notify(message: string) {
				notifications.push(message);
			},
			setWidget() {},
			select: async () => undefined,
			confirm: async () => true,
			input: async () => undefined,
			custom: async () => undefined,
		},
	} as unknown as ExtensionToolContext;
}

export const notifications: string[] = [];

export async function runTool(tool: ToolDefinition<any, any>, params: unknown, cwd: string) {
	return await tool.execute("call", params as never, undefined, undefined, toolContext(cwd));
}

/** The first text block of a tool result. */
export function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
	return result.content.find((block) => block.type === "text")?.text ?? "";
}

/** Parse the anchors from anchored rows. */
export function rowAnchors(text: string): string[] {
	return [...text.matchAll(/^(?:[+\- ])?([a-z]{5})│/gm)].map((match) => match[1]!);
}

export interface FakePi {
	pi: ExtensionAPI;
	tools: Map<string, ToolDefinition<any, any>>;
	active: string[];
	handlers: Map<string, Array<(...args: any[]) => unknown>>;
	commands: Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>;
}

/** A minimal ExtensionAPI double for registration and lifecycle tests. */
export function fakePi(initialTools = ["read", "bash", "edit", "write"]): FakePi {
	const tools = new Map<string, ToolDefinition<any, any>>();
	const active = [...initialTools];
	const handlers = new Map<string, Array<(...args: any[]) => unknown>>();
	const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
	const pi = {
		registerTool(tool: ToolDefinition<any, any>) {
			tools.set(tool.name, tool);
		},
		on(name: string, handler: (...args: any[]) => unknown) {
			const list = handlers.get(name) ?? [];
			list.push(handler);
			handlers.set(name, list);
			return () => {};
		},
		registerCommand(name: string, options: { handler: (args: string, ctx: unknown) => Promise<void> }) {
			commands.set(name, options);
		},
		getActiveTools() {
			return [...active];
		},
		setActiveTools(names: string[]) {
			active.splice(0, active.length, ...names);
		},
	};
	return { pi: pi as unknown as ExtensionAPI, tools, active, handlers, commands };
}

/** Run every registered handler for one event. */
export async function emit(fake: FakePi, name: string, ...args: unknown[]): Promise<unknown[]> {
	const results: unknown[] = [];
	for (const handler of fake.handlers.get(name) ?? []) results.push(await handler(...args));
	return results;
}
