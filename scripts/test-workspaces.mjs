import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { changedFilesSince, selectAffected, workspaceManifests } from "./affected-workspaces.mjs";

const packageManagerExecPath = process.env.npm_execpath;
if (!packageManagerExecPath) throw new Error("Package manager executable is required to run workspace tests.");

const concurrency = 2;
const argv = process.argv.slice(2);
// --affected limits the run to workspaces a base revision can affect; BASE_SHA names the base.
const affectedMode = argv[0] === "--affected";
const testArgs = affectedMode ? argv.slice(1) : argv;
const workspaces = ["extensions", "packages"]
	.flatMap((root) => readdirSync(root, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && existsSync(`${root}/${entry.name}/package.json`))
		.map((entry) => JSON.parse(readFileSync(`${root}/${entry.name}/package.json`, "utf8"))))
	.filter((manifest) => manifest.scripts?.test)
	.map((manifest) => manifest.name);

if (!workspaces.length) throw new Error("No workspace test scripts found.");

const selectedWorkspaces = affectedMode
	? selectAffected(changedFilesSince(process.env.BASE_SHA || "origin/main"), workspaceManifests())
	: workspaces;
const prioritizedWorkspaces = ["@hcflabs/pi-subagent"];
const scheduledWorkspaces = [
	...prioritizedWorkspaces.filter((workspace) => workspaces.includes(workspace) && selectedWorkspaces.includes(workspace)),
	...workspaces.filter((workspace) => selectedWorkspaces.includes(workspace) && !prioritizedWorkspaces.includes(workspace)),
];
if (!scheduledWorkspaces.length) {
	console.log("No affected workspaces; skipping workspace tests.");
	process.exit(0);
}
const failures = [];

function run(workspace) {
	return new Promise((resolve) => {
		const args = ["--filter", workspace, "run", "test"];
		if (workspace === "@hcflabs/pi-subagent") args.push("--", "--test-concurrency=2", ...testArgs);
		else if (testArgs.length) args.push("--", ...testArgs);
		const child = spawn(packageManagerExecPath, args, { stdio: "inherit" });
		child.once("error", (error) => {
			console.error(`Failed to start tests for ${workspace}: ${error.message}`);
			resolve(1);
		});
		child.once("exit", (code) => resolve(code ?? 1));
	});
}

let next = 0;
async function worker() {
	while (next < scheduledWorkspaces.length) {
		const workspace = scheduledWorkspaces[next++];
		const code = await run(workspace);
		if (code !== 0) failures.push({ workspace, code });
	}
}

await Promise.all(Array.from({ length: Math.min(concurrency, scheduledWorkspaces.length) }, worker));

if (failures.length) {
	for (const { workspace, code } of failures) {
		console.error(`Workspace test failed: ${workspace} (exit ${code})`);
	}
	process.exitCode = 1;
}
