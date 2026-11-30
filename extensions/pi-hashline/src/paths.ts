import { homedir } from "node:os";
import { isAbsolute, relative, resolve } from "node:path";

/**
 * Resolve a tool path argument against the session directory. Accept a leading
 * "@" like the built-in tools, and expand a leading "~" for the home directory.
 */
export function resolveToolPath(input: string, cwd: string): string {
	let value = input.trim();
	if (value.startsWith("@")) value = value.slice(1);
	if (value === "~") value = homedir();
	else if (value.startsWith("~/")) value = homedir() + value.slice(1);
	return isAbsolute(value) ? value : resolve(cwd, value);
}

/** A short path for messages: relative inside the session directory, absolute otherwise. */
export function displayPath(absolutePath: string, cwd: string): string {
	const relativePath = relative(cwd, absolutePath);
	return relativePath && !relativePath.startsWith("..") ? relativePath : absolutePath;
}
