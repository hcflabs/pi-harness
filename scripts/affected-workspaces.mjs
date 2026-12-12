import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** One testable workspace: its package name, its directory, and the workspace packages it depends on. */
export function workspaceManifests(root = process.cwd()) {
	const manifests = [];
	for (const area of ["extensions", "packages"]) {
		const areaDir = join(root, area);
		if (!existsSync(areaDir)) continue;
		for (const entry of readdirSync(areaDir, { withFileTypes: true })) {
			if (!entry.isDirectory()) continue;
			const dir = `${area}/${entry.name}`;
			const manifestPath = join(root, dir, "package.json");
			if (!existsSync(manifestPath)) continue;
			const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
			if (!manifest.scripts?.test) continue;
			const declared = { ...manifest.dependencies, ...manifest.devDependencies, ...manifest.peerDependencies };
			manifests.push({ name: manifest.name, dir, deps: Object.keys(declared) });
		}
	}
	return manifests;
}

/**
 * Select the workspaces whose tests a change set can affect.
 * A change inside one workspace selects it and every workspace that depends on it, transitively.
 * A change outside every workspace (root config, scripts, lockfile) selects all workspaces.
 * Website-only changes select none: the website has its own validation step.
 */
export function selectAffected(changedFiles, manifests) {
	const names = manifests.map((manifest) => manifest.name);
	const byDir = new Map(manifests.map((manifest) => [`${manifest.dir}/`, manifest.name]));
	const dependents = new Map(names.map((name) => [name, []]));
	for (const manifest of manifests) {
		for (const dep of manifest.deps) {
			if (dependents.has(dep) && dep !== manifest.name) dependents.get(dep).push(manifest.name);
		}
	}
	const selected = new Set();
	let outside = false;
	for (const file of changedFiles) {
		if (file.startsWith("website/")) continue;
		const match = [...byDir.keys()].find((prefix) => file.startsWith(prefix));
		if (match) selected.add(byDir.get(match));
		else outside = true;
	}
	if (outside) return names;
	const queue = [...selected];
	while (queue.length) {
		const name = queue.shift();
		for (const dependent of dependents.get(name) ?? []) {
			if (!selected.has(dependent)) { selected.add(dependent); queue.push(dependent); }
		}
	}
	return names.filter((name) => selected.has(name));
}

/** Changed files between a base revision and HEAD, including uncommitted working-tree changes. */
export function changedFilesSince(base, root = process.cwd()) {
	const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
	// --no-renames lists both sides of a rename, so a file moved out of a workspace still selects it.
	const committed = git(["diff", "--name-only", "--no-renames", base, "HEAD"]).split("\n").filter(Boolean);
	const working = git(["status", "--porcelain"]).split("\n").filter(Boolean)
		.flatMap((line) => line.slice(3).replace(/^"|"$/g, "").split(" -> "));
	return [...new Set([...committed, ...working])];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const base = process.argv[2];
	if (!base) throw new Error("Usage: node scripts/affected-workspaces.mjs <base-revision>");
	const root = process.cwd();
	for (const name of selectAffected(changedFilesSince(base, root), workspaceManifests(root))) console.log(name);
}