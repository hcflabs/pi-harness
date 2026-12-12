import assert from "node:assert/strict";
import test from "node:test";
import { selectAffected } from "./affected-workspaces.mjs";

const manifests = [
	{ name: "@hcflabs/pi-herdr", dir: "packages/pi-herdr", deps: [] },
	{ name: "@hcflabs/pi-process", dir: "packages/pi-process", deps: [] },
	{ name: "@hcflabs/pi-herdr-tools", dir: "extensions/pi-herdr-tools", deps: ["@hcflabs/pi-herdr", "@hcflabs/pi-process"] },
	{ name: "@hcflabs/pi-subagent", dir: "extensions/pi-subagent", deps: ["@hcflabs/pi-herdr"] },
	{ name: "@hcflabs/pi-memory", dir: "extensions/pi-memory", deps: [] },
];
const all = manifests.map((manifest) => manifest.name);

test("a workspace change selects the workspace and its transitive dependents", () => {
	assert.deepEqual(selectAffected(["packages/pi-herdr/src/index.ts"], manifests),
		["@hcflabs/pi-herdr", "@hcflabs/pi-herdr-tools", "@hcflabs/pi-subagent"]);
	assert.deepEqual(selectAffected(["extensions/pi-memory/extensions/memory.ts"], manifests), ["@hcflabs/pi-memory"]);
});

test("a root change selects every workspace", () => {
	for (const file of ["package.json", "pnpm-lock.yaml", "scripts/test-workspaces.mjs", "tsconfig.json", "extensions/README-template.md"]) {
		assert.deepEqual(selectAffected([file], manifests), all, file);
	}
});

test("website-only changes select no test workspace", () => {
	assert.deepEqual(selectAffected(["website/src/index.astro", "website/public/install.sh"], manifests), []);
});

test("mixed changes combine selections and an empty change set selects nothing", () => {
	assert.deepEqual(selectAffected(["extensions/pi-memory/README.md", "packages/pi-process/src/index.ts"], manifests),
		["@hcflabs/pi-process", "@hcflabs/pi-herdr-tools", "@hcflabs/pi-memory"]);
	assert.deepEqual(selectAffected([], manifests), []);
});

test("external dependencies do not create workspace edges", () => {
	const withExternal = [{ name: "@hcflabs/a", dir: "packages/a", deps: ["proper-lockfile", "@hcflabs/a"] },
		{ name: "@hcflabs/b", dir: "packages/b", deps: ["@hcflabs/a"] }];
	assert.deepEqual(selectAffected(["packages/a/src/index.ts"], withExternal), ["@hcflabs/a", "@hcflabs/b"]);
});