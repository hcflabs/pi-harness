import { pairLines } from "./align.ts";
import { ANCHOR_SPACE, mintedAnchor } from "./anchors.ts";
import type { LineEnding } from "./lines.ts";

/**
 * One file as the session last served or edited it. Anchors belong to the line
 * identities in this state: an edit carries the anchors of untouched lines and
 * mints anchors for changed lines.
 */
export interface FileState {
	content: string;
	lines: string[];
	anchors: string[];
	eol: LineEnding;
	finalNewline: boolean;
	bom: boolean;
	mixedEndings: boolean;
}

/** The single-level undo record for one file. */
export interface UndoEntry {
	path: string;
	before: FileState;
	after: FileState;
}

export interface LoadResult {
	state: FileState;
	/** True when the file content differs from the previous session state. */
	changed: boolean;
}

/** Session state for anchored reads, edits, and undo. */
export class AnchorStore {
	#counter = 0;
	#files = new Map<string, FileState>();
	#served = new Map<string, Set<string>>();
	#index = new Map<string, { path: string; line: number }>();
	#undo = new Map<string, UndoEntry>();

	/** Mint one anchor that no earlier mint in this session used. */
	mint(): string {
		if (this.#counter >= ANCHOR_SPACE) {
			throw new Error(`[E_ANCHOR_LIMIT] The session used all ${ANCHOR_SPACE} anchors; start a new session.`);
		}
		return mintedAnchor(this.#counter++);
	}

	/** Drop every record. Anchors from the previous conversation become stale. */
	clear(): void {
		this.#files.clear();
		this.#served.clear();
		this.#index.clear();
		this.#undo.clear();
	}

	record(path: string): FileState | undefined {
		return this.#files.get(path);
	}

	servedAnchors(path: string): ReadonlySet<string> {
		return this.#served.get(path) ?? new Set<string>();
	}

	isServed(path: string, anchor: string): boolean {
		return this.#served.get(path)?.has(anchor) ?? false;
	}

	/** Resolve an anchor to the file and line that own it. */
	resolve(anchor: string): { path: string; line: number } | undefined {
		return this.#index.get(anchor);
	}

	/** Record a file the session now serves, carrying anchors of unchanged lines. */
	load(path: string, decoded: {
		text: string;
		lines: string[];
		eol: LineEnding;
		finalNewline: boolean;
		bom: boolean;
		mixedEndings: boolean;
	}): LoadResult {
		const previous = this.#files.get(path);
		if (previous && previous.content === decoded.text) {
			return { state: previous, changed: false };
		}
		const lines = [...decoded.lines];
		const anchors = previous ? this.#alignedAnchors(previous, lines) : lines.map(() => this.mint());
		const state: FileState = {
			content: decoded.text,
			lines,
			anchors,
			eol: decoded.eol,
			finalNewline: decoded.finalNewline,
			bom: decoded.bom,
			mixedEndings: decoded.mixedEndings,
		};
		this.setRecord(path, state);
		return { state, changed: previous !== undefined };
	}

	/** Replace the record for one file and rebuild the anchor index for it. */
	setRecord(path: string, state: FileState): void {
		const previous = this.#files.get(path);
		if (previous) {
			for (const anchor of previous.anchors) {
				if (this.#index.get(anchor)?.path === path) this.#index.delete(anchor);
			}
		}
		this.#files.set(path, state);
		for (let line = 0; line < state.anchors.length; line++) {
			this.#index.set(state.anchors[line]!, { path, line });
		}
		const live = new Set(state.anchors);
		const served = this.#served.get(path);
		if (served) {
			for (const anchor of served) {
				if (!live.has(anchor)) served.delete(anchor);
			}
		}
	}

	/** Mark anchors as shown to the model. */
	serve(path: string, anchors: readonly string[]): void {
		if (!anchors.length) return;
		let served = this.#served.get(path);
		if (!served) {
			served = new Set<string>();
			this.#served.set(path, served);
		}
		for (const anchor of anchors) served.add(anchor);
	}

	/** Keep anchors of unchanged line identities and mint anchors for new or changed lines. */
	#alignedAnchors(previous: FileState, lines: readonly string[]): string[] {
		const pairs = pairLines(previous.lines, lines);
		return lines.map((_line, index) => {
			const previousIndex = pairs[index];
			return previousIndex === undefined ? this.mint() : previous.anchors[previousIndex]!;
		});
	}

	/** Anchors of lines in a range of one file. */
	anchorsInRange(path: string, from: number, to: number): string[] {
		const state = this.#files.get(path);
		if (!state) return [];
		return state.anchors.slice(from, to + 1);
	}

	/** Anchors of every line in one file. */
	anchorsOf(path: string): string[] {
		return this.#files.get(path)?.anchors ?? [];
	}

	saveUndo(path: string, entry: UndoEntry): void {
		this.#undo.set(path, entry);
	}

	undoEntry(path: string): UndoEntry | undefined {
		return this.#undo.get(path);
	}

	clearUndo(path: string): void {
		this.#undo.delete(path);
	}
}
