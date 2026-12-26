import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import hashlineExtension from "../extensions/hashline.ts";
import { emit, fakePi, fixture, rowAnchors, textOf } from "./support.ts";

async function agentDir(t: TestContext): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), "pi-hashline-agent-"));
	t.after(() => rm(directory, { recursive: true, force: true }));
	return directory;
}

function commandContext(cwd: string, notices: string[]) {
	return {
		cwd,
		ui: {
			notify(message: string) {
				notices.push(message);
			},
		},
	};
}

test("session start registers the anchored tools and turns off the built-in edit tool", async (t) => {
	process.env.PI_CODING_AGENT_DIR = await agentDir(t);
	const fake = fakePi();
	hashlineExtension(fake.pi);
	const cwd = await mkdtemp(join(tmpdir(), "pi-hashline-cwd-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	await emit(fake, "session_start", { reason: "startup" }, commandContext(cwd, []));

	assert.deepEqual([...fake.tools.keys()].sort(), ["copy", "grep", "insert", "move", "outline", "read", "replace", "undo_last_change"]);
	assert.match(fake.tools.get("read")!.description, /anchored rows/);
	assert.match(fake.tools.get("grep")!.description, /5-letter anchors/);
	assert.equal(fake.active.includes("edit"), false);
	assert.ok(fake.active.includes("replace"));
	assert.ok(fake.active.includes("grep"));
	assert.ok(fake.commands.has("hashline"));
});

test("/hashline off restores the built-in read and edit tools", async (t) => {
	process.env.PI_CODING_AGENT_DIR = await agentDir(t);
	const fake = fakePi();
	hashlineExtension(fake.pi);
	const cwd = await mkdtemp(join(tmpdir(), "pi-hashline-cwd-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	const notices: string[] = [];
	await emit(fake, "session_start", { reason: "startup" }, commandContext(cwd, notices));
	await fake.commands.get("hashline")!.handler("off", commandContext(cwd, notices));

	assert.equal(fake.active.includes("edit"), true);
	assert.equal(fake.active.includes("replace"), false);
	assert.equal(fake.active.includes("grep"), false);
	assert.doesNotMatch(fake.tools.get("grep")!.description, /5-letter anchors/);
	assert.doesNotMatch(fake.tools.get("read")!.description, /anchored rows/);
	assert.match(notices.at(-1)!, /disabled/);
});

test("/hashline diff writes the context setting", async (t) => {
	const agent = await agentDir(t);
	process.env.PI_CODING_AGENT_DIR = agent;
	const fake = fakePi();
	hashlineExtension(fake.pi);
	const cwd = await mkdtemp(join(tmpdir(), "pi-hashline-cwd-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	await emit(fake, "session_start", { reason: "startup" }, commandContext(cwd, []));
	await fake.commands.get("hashline")!.handler("diff 4", commandContext(cwd, []));
	const config = JSON.parse(await readFile(join(agent, "config", "pi-hashline", "config.json"), "utf8"));
	assert.equal(config.diffContextLines, 4);
});

test("a disabled config keeps the built-in tools", async (t) => {
	const agent = await agentDir(t);
	process.env.PI_CODING_AGENT_DIR = agent;
	await mkdir(join(agent, "config", "pi-hashline"), { recursive: true });
	await writeFile(join(agent, "config", "pi-hashline", "config.json"), JSON.stringify({ enabled: false }), "utf8");
	const fake = fakePi();
	hashlineExtension(fake.pi);
	const cwd = await mkdtemp(join(tmpdir(), "pi-hashline-cwd-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	await emit(fake, "session_start", { reason: "startup" }, commandContext(cwd, []));
	assert.equal(fake.active.includes("edit"), true);
	assert.equal(fake.active.includes("replace"), false);
});

test("a write result gains anchored rows for the written file", async (t) => {
	process.env.PI_CODING_AGENT_DIR = await agentDir(t);
	const fake = fakePi();
	hashlineExtension(fake.pi);
	const cwd = await mkdtemp(join(tmpdir(), "pi-hashline-cwd-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	await emit(fake, "session_start", { reason: "startup" }, commandContext(cwd, []));
	await fixture(cwd, "written.ts", "const a = 1;\nconst b = 2;\n");
	const [patched] = await emit(fake, "tool_result", {
		toolName: "write",
		isError: false,
		input: { path: "written.ts" },
		content: [{ type: "text", text: "Successfully wrote to written.ts" }],
	}, commandContext(cwd, [])) as Array<{ content: Array<{ type: string; text: string }> }>;
	const text = (patched.content.at(-1) as { text: string }).text;
	assert.match(text, /Anchors for written\.ts:/);
	assert.equal(rowAnchors(text).length, 2);
});

test("a write result keeps a leading @ in the written path", async (t) => {
	process.env.PI_CODING_AGENT_DIR = await agentDir(t);
	const fake = fakePi();
	hashlineExtension(fake.pi);
	const cwd = await mkdtemp(join(tmpdir(), "pi-hashline-cwd-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	await emit(fake, "session_start", { reason: "startup" }, commandContext(cwd, []));
	await mkdir(join(cwd, "@types"), { recursive: true });
	await writeFile(join(cwd, "@types", "global.d.ts"), "declare const a: number;\n", "utf8");
	const [patched] = await emit(fake, "tool_result", {
		toolName: "write",
		isError: false,
		input: { path: "@types/global.d.ts" },
		content: [{ type: "text", text: "Successfully wrote to @types/global.d.ts" }],
	}, commandContext(cwd, [])) as Array<{ content: Array<{ type: string; text: string }> }>;
	const text = (patched.content.at(-1) as { text: string }).text;
	assert.match(text, /Anchors for @types\/global\.d\.ts:/);
	assert.equal(rowAnchors(text).length, 1);
});