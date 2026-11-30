/**
 * Every tool failure names one stable code, so a reader can tell a stale
 * anchor from a bad request. Anchor failures carry the current anchored rows
 * when the extension can locate them, so a retry needs no separate read.
 */

export class HashlineError extends Error {
	readonly code: string;
	readonly rows: readonly string[];

	constructor(code: string, message: string, rows: readonly string[] = []) {
		super(rows.length ? `[${code}] ${message}\n\n${rows.join("\n")}` : `[${code}] ${message}`);
		this.name = "HashlineError";
		this.code = code;
		this.rows = rows;
	}
}
