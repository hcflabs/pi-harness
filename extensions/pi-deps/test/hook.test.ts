import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const hook = fileURLToPath(new URL("../hooks/post-checkout.mjs", import.meta.url));

test("rejects Yarn Classic before creating installer state", () => {
	const root = mkdtempSync(join(tmpdir(), "pi-deps-hook-"));
	try {
		execFileSync("git", ["init", "-q"], { cwd: root });
		writeFileSync(join(root, "package.json"), JSON.stringify({ packageManager: "yarn@1.x" }));
		writeFileSync(join(root, "yarn.lock"), "");

		const result = spawnSync(process.execPath, [hook, "0".repeat(40), "new-head", "1"], {
			cwd: root,
			encoding: "utf8",
		});

		assert.equal(result.error, undefined);
		assert.notEqual(result.status, 0, result.stderr);
		assert.match(result.stderr, /Yarn Classic 1\.x is not supported/);
		assert.equal(existsSync(join(root, ".git", "pi-deps")), false);
		assert.equal(existsSync(join(root, ".context", "pi-harness", "pi-deps")), false);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
test("refuses a symlinked state path before creating installer state", () => {
	const root = mkdtempSync(join(tmpdir(), "pi-deps-hook-"));
	try {
		execFileSync("git", ["init", "-q"], { cwd: root });
		writeFileSync(join(root, "package.json"), JSON.stringify({ name: "t", version: "0.0.0" }));
		writeFileSync(join(root, "package-lock.json"), JSON.stringify({ name: "t", version: "0.0.0", lockfileVersion: 3, requires: true, packages: { "": { name: "t", version: "0.0.0" } } }));
		const target = join(root, "elsewhere");
		mkdirSync(target);
		symlinkSync(target, join(root, ".context"));
		const result = spawnSync(process.execPath, [hook, "0".repeat(40), "new-head", "1"], { cwd: root, encoding: "utf8" });
		assert.notEqual(result.status, 0, result.stderr);
		assert.match(result.stderr, /Unsafe state path is preserved/);
		assert.equal(existsSync(join(target, "pi-harness")), false);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("creates state under .context and excludes it from git status", () => {
	const root = mkdtempSync(join(tmpdir(), "pi-deps-hook-"));
	try {
		execFileSync("git", ["init", "-q"], { cwd: root });
		writeFileSync(join(root, "package.json"), JSON.stringify({ name: "t", version: "0.0.0" }));
		writeFileSync(join(root, "package-lock.json"), JSON.stringify({ name: "t", version: "0.0.0", lockfileVersion: 3, requires: true, packages: { "": { name: "t", version: "0.0.0" } } }));
		const result = spawnSync(process.execPath, [hook, "0".repeat(40), "new-head", "1"], { cwd: root, encoding: "utf8" });
		assert.equal(result.status, 0, result.stderr);
		const stateDir = join(root, ".context", "pi-harness", "pi-deps");
		assert.ok(existsSync(stateDir));
		assert.match(readFileSync(join(root, ".git", "info", "exclude"), "utf8"), /^\.context\/$/m);
		assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).includes(".context"), false);
		// Let the detached installer finish before cleanup so it does not write into a removed directory.
		for (let attempt = 0; attempt < 150; attempt++) {
			try {
				const status = JSON.parse(readFileSync(join(stateDir, "status.json"), "utf8"));
				if (status.state !== "running") break;
			} catch { /* partial write; retry */ }
			execFileSync("sleep", ["0.1"]);
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});