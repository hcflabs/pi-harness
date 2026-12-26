import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import test from "node:test";

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const piBin = resolve(packageRoot, "node_modules/.bin/pi");
const extension = resolve(packageRoot, "extensions/hashline.ts");

test("real Pi serves anchored rows and applies an anchored replace", { timeout: 60_000 }, async () => {
	const root = await mkdtemp(join(tmpdir(), "pi-hashline-e2e-"));
	const requests: string[] = [];
	const server = createServer(async (request, response) => {
		let body = "";
		for await (const chunk of request) body += chunk;
		requests.push(body);
		const turn = requests.length;
		const send = (delta: object, finish_reason: string | null) => response.write(
			`data: ${JSON.stringify({ id: `turn-${turn}`, model: "model", choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
		);
		response.writeHead(200, { "content-type": "text/event-stream" });
		if (turn === 1) {
			send({ role: "assistant", tool_calls: [{ index: 0, id: "read-1", type: "function", function: { name: "read", arguments: JSON.stringify({ path: "a.ts" }) } }] }, null);
			send({}, "tool_calls");
		} else if (turn === 2) {
			const anchor = body.match(/([a-z]{5})│one/)?.[1];
			assert.ok(anchor, "the read result contains the anchor for the first line");
			send({ role: "assistant", tool_calls: [{ index: 0, id: "replace-1", type: "function", function: { name: "replace", arguments: JSON.stringify({ remove_from: anchor, remove_to: anchor, text: "ONE" }) } }] }, null);
			send({}, "tool_calls");
		} else if (turn === 3) {
			send({ role: "assistant", tool_calls: [{ index: 0, id: "edit-1", type: "function", function: { name: "edit", arguments: JSON.stringify({ path: "a.ts" }) } }] }, null);
			send({}, "tool_calls");
		} else {
			send({ role: "assistant", content: "Done." }, null);
			send({}, "stop");
		}
		response.write(`data: ${JSON.stringify({ id: "usage", model: "model", choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })}\n\n`);
		response.end("data: [DONE]\n\n");
	});
	let child: ReturnType<typeof spawn> | undefined;
	try {
		await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
		const address = server.address();
		assert.ok(address && typeof address !== "string");
		await writeFile(join(root, "settings.json"), JSON.stringify({
			defaultProvider: "fake", defaultModel: "model", defaultThinkingLevel: "off",
			defaultProjectTrust: "never", quietStartup: true, compaction: { enabled: false },
		}));
		await writeFile(join(root, "models.json"), JSON.stringify({ providers: { fake: {
			baseUrl: `http://127.0.0.1:${address.port}/v1`, api: "openai-completions", apiKey: "test",
			models: [{ id: "model", contextWindow: 100_000, maxTokens: 512 }],
		} } }));
		await writeFile(join(root, "a.ts"), "one\ntwo\n");
		child = spawn(piBin, ["--mode", "rpc", "--no-extensions", "-e", extension, "--no-skills",
			"--no-context-files", "--model", "fake/model", "--session-dir", join(root, "sessions")], {
			cwd: root, env: { ...process.env, PI_CODING_AGENT_DIR: root }, stdio: ["pipe", "pipe", "pipe"],
		});
		let stderr = "";
		child.stderr!.on("data", (chunk) => { stderr += chunk; });
		const lines = createInterface({ input: child.stdout! })[Symbol.asyncIterator]();
		const readUntil = async (predicate: (event: Record<string, unknown>) => boolean) => {
			for (;;) {
				const next = await lines.next();
				assert.equal(next.done, false, `Pi exited: ${stderr.slice(-1000)}`);
				const event = JSON.parse(next.value) as Record<string, unknown>;
				if (predicate(event)) return event;
			}
		};
		child.stdin!.write(`${JSON.stringify({ type: "prompt", message: "Rename one to ONE." })}\n`);
		await readUntil((event) => event.type === "agent_settled");
		assert.equal(requests.length, 4, "read, replace, the disabled edit call, then the final reply");
		assert.match(requests[3]!, /replace or insert/);
		assert.equal(await readFile(join(root, "a.ts"), "utf8"), "ONE\ntwo\n");
		child.stdin!.write(`${JSON.stringify({ id: "entries", type: "get_entries" })}\n`);
		const response = await readUntil((event) => event.type === "response" && event.id === "entries");
		const entries = (response.data as { entries: Array<Record<string, unknown>> }).entries;
		const toolResults = entries.filter((entry) => entry.type === "message" && (entry.message as { role?: string }).role === "toolResult");
		assert.equal(toolResults.length, 3);
		const readResult = JSON.stringify(toolResults[0]);
		const replaceResult = JSON.stringify(toolResults[1]);
		assert.match(readResult, /[a-z]{5}│one/);
		assert.match(replaceResult, /Replaced lines 1-1 with 1 lines in a\.ts\./);
		assert.match(JSON.stringify(toolResults[2]), /replace or insert/);
	} finally {
		child?.kill();
		await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
		await rm(root, { recursive: true, force: true });
	}
});
