import { lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;
const NARROW_NO_BREAK_SPACE = "\u202F";

/** Convert Git Bash, MSYS, Cygwin, and WSL drive paths to a form native Windows APIs accept. */
function normalizeWindowsShellPath(filePath: string): string {
	if (!filePath.startsWith("/") || filePath.startsWith("//") || filePath.includes("\\")) return filePath;
	const match = filePath.match(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i);
	if (!match) return filePath;
	const suffix = match[2]?.replaceAll("/", "\\");
	return `${match[1]!.toUpperCase()}:\\${suffix ?? ""}`;
}

/** Resolve a path the way `write` does: as written, with `~`, `file://`, and Windows shell paths expanded. */
export function resolveToolPath(input: string, cwd: string): string {
	let value = input;
	if (process.platform === "win32") value = normalizeWindowsShellPath(value);
	if (value === "~") value = homedir();
	else if (value.startsWith("~/") || (process.platform === "win32" && value.startsWith("~\\"))) {
		value = join(homedir(), value.slice(2));
	}
	if (/^file:\/\//.test(value)) {
		try {
			value = fileURLToPath(value);
		} catch {
			// Report the path as written; the filesystem check will name the failure.
		}
	}
	return isAbsolute(value) ? resolve(value) : resolve(cwd, value);
}

/** The spellings Pi's file tools try for a path that names an existing entry. */
function variants(filePath: string): string[] {
	const decomposed = filePath.normalize("NFD");
	return [
		filePath,
		filePath.replace(/ (AM|PM)\./gi, `${NARROW_NO_BREAK_SPACE}$1.`),
		decomposed,
		filePath.replace(/'/g, "\u2019"),
		decomposed.replace(/'/g, "\u2019"),
	];
}

function forms(filePath: string): string[] {
	return [...variants(filePath), ...variants(filePath.replace(UNICODE_SPACES, " "))];
}

/** Places a read path may name, in try order: as written, then macOS and Unicode-space variants. */
export function readPathCandidates(input: string, cwd: string): string[] {
	const spellings = (/^file:\/\//.test(input)
		? (() => {
			try {
				const decoded = fileURLToPath(input);
				return [decoded, ...forms(decoded)];
			} catch {
				return [input];
			}
		})()
		: forms(input));
	const seen = new Set<string>();
	const candidates: string[] = [];
	for (const spelling of spellings) {
		const absolutePath = resolveToolPath(spelling, cwd);
		if (seen.has(absolutePath)) continue;
		seen.add(absolutePath);
		candidates.push(absolutePath);
	}
	return candidates;
}

/**
 * Resolve an existing entry the way Pi's file tools do: the path as written first, then the
 * spellings a model commonly gets wrong. Any entry named as written wins, so its own error is
 * reported instead of another spelling's file.
 */
export async function resolveExistingToolPath(input: string, cwd: string, signal?: AbortSignal): Promise<string> {
	const candidates = readPathCandidates(input, cwd);
	for (const candidate of candidates) {
		if (signal?.aborted) throw new Error("Operation aborted");
		try {
			await lstat(candidate);
			return candidate;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") return candidate;
		}
	}
	return candidates[0] ?? resolveToolPath(input, cwd);
}

/** A short path for messages: relative inside the session directory, absolute otherwise. */
export function displayPath(absolutePath: string, cwd: string): string {
	const relativePath = relative(cwd, absolutePath);
	return relativePath && !relativePath.startsWith("..") ? relativePath : absolutePath;
}
