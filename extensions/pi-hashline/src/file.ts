import { readFile, stat } from "node:fs/promises";
import { HashlineError } from "./errors.ts";
import { decodeTextFile, type DecodedText } from "./lines.ts";

/** Files above these limits are rejected, because an edit holds the whole file in memory. */
export const MAX_FILE_BYTES = 100 * 1024 * 1024;
export const MAX_FILE_LINES = 200_000;

function fileError(error: unknown): never {
	if ((error as NodeJS.ErrnoException).code === "ENOENT") {
		throw new HashlineError("E_NOT_FOUND", `File not found: ${(error as NodeJS.ErrnoException).path ?? ""}`);
	}
	throw error;
}

/** Stat one path, or fail with a stable code for a missing path or a directory. */
export async function statFile(path: string) {
	let info;
	try {
		info = await stat(path);
	} catch (error) {
		fileError(error);
	}
	if (info.isDirectory()) throw new HashlineError("E_IS_DIRECTORY", `Path is a directory: ${path}`);
	if (!info.isFile()) throw new HashlineError("E_NOT_FOUND", `Path is not a regular file: ${path}`);
	return info;
}

/** Read a text file and decode it, or fail with a stable code. */
export async function readTextFile(path: string): Promise<DecodedText> {
	const info = await statFile(path);
	if (info.size > MAX_FILE_BYTES) {
		throw new HashlineError("E_FILE_TOO_LARGE", `File is larger than ${MAX_FILE_BYTES / (1024 * 1024)}MB: ${path}`);
	}
	const buffer = await readFile(path).catch(fileError);
	const outcome = decodeTextFile(buffer);
	if (outcome.kind === "binary") throw new HashlineError("E_BINARY", `File is binary and has no lines to anchor: ${path}`);
	if (outcome.kind === "utf16") throw new HashlineError("E_UTF16", `File is UTF-16 or UTF-32 text; edit it as UTF-8 first: ${path}`);
	if (outcome.value.lines.length > MAX_FILE_LINES) {
		throw new HashlineError("E_FILE_TOO_LARGE", `File has more than ${MAX_FILE_LINES} lines: ${path}`);
	}
	return outcome.value;
}
