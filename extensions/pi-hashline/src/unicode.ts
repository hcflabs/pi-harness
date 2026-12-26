/**
 * Invisible, lookalike, and spacing characters that often disappear when a
 * model rewrites a line. These checks report hints only; they never block an
 * edit because such a change can be intentional.
 */
const SUBSTITUTES = new Map<string, string>([
	["\u00A0", " "], ["\u2000", " "], ["\u2001", " "], ["\u2002", " "], ["\u2003", " "],
	["\u2004", " "], ["\u2005", " "], ["\u2006", " "], ["\u2007", " "], ["\u2008", " "],
	["\u2009", " "], ["\u200A", " "], ["\u202F", " "], ["\u205F", " "], ["\u3000", " "],
	["\u200B", ""], ["\u200C", ""], ["\u200D", ""], ["\u2060", ""], ["\uFEFF", ""], ["\u00AD", ""],
	["\u2010", "-"], ["\u2011", "-"], ["\u2012", "-"], ["\u2013", "-"], ["\u2014", "-"], ["\u2015", "-"],
	["\u2043", "-"], ["\u2212", "-"], ["\uFE58", "-"], ["\uFE63", "-"], ["\uFF0D", "-"],
	["\u2018", "'"], ["\u2019", "'"], ["\u201A", "'"], ["\u201B", "'"],
	["\u201C", "\""], ["\u201D", "\""], ["\u201E", "\""], ["\u201F", "\""],
	["\u0430", "a"], ["\u0435", "e"], ["\u043E", "o"], ["\u0440", "p"], ["\u0441", "c"],
	["\u0443", "y"], ["\u0445", "x"], ["\u0456", "i"], ["\u0458", "j"], ["\u0455", "s"],
	["\u0410", "A"], ["\u0415", "E"], ["\u041E", "O"], ["\u0420", "P"], ["\u0421", "C"],
	["\u0425", "X"], ["\u0406", "I"], ["\u0408", "J"], ["\u0405", "S"],
	["\u03B1", "a"], ["\u03BF", "o"], ["\u03B5", "e"], ["\u03C1", "p"], ["\u03C4", "t"], ["\u03B9", "i"],
]);

const MAX_HINTS = 3;
const LITERAL_ESCAPE = /\\u\{[0-9A-Fa-f]+\}|\\u[0-9A-Fa-f]{4}|\\x[0-9A-Fa-f]{2}/g;

function isSpecial(character: string): boolean {
	const code = character.codePointAt(0)!;
	return SUBSTITUTES.has(character) || (code >= 0x0300 && code <= 0x036f);
}

function quoteCharacter(character: string): string {
	const code = character.codePointAt(0)!;
	return code >= 0x20 && code < 0x7f ? JSON.stringify(character) : `"\\u${code.toString(16).toUpperCase().padStart(4, "0")}"`;
}

function firstLineWith(lines: readonly string[], character: string): { line: number; column: number } | undefined {
	for (let line = 0; line < lines.length; line++) {
		const column = lines[line]!.indexOf(character);
		if (column >= 0) return { line, column };
	}
	return undefined;
}

/** Hints for literal escape text such as `\u200B` that reached the file as backslashes. */
export function literalEscapeHints(lines: readonly string[], anchors: readonly string[] = []): string[] {
	const hints: string[] = [];
	const seen = new Set<string>();
	for (let line = 0; line < lines.length && hints.length < MAX_HINTS; line++) {
		const text = lines[line]!;
		for (const match of text.matchAll(LITERAL_ESCAPE)) {
			const escape = match[0];
			if (seen.has(escape)) continue;
			seen.add(escape);
			const anchor = anchors[line];
			const where = anchor ? `${anchor}\u2502 line ${line + 1}` : `added line ${line + 1}`;
			hints.push(`[H_LITERAL_ESCAPE] ${where} contains literal ${escape}; the file received the backslash characters as written.`);
			if (hints.length >= MAX_HINTS) break;
		}
	}
	return hints;
}

/** Compare a replaced range with replacement text for lost or swapped special characters. */
export function unicodeHints(
	removedLines: readonly string[],
	addedLines: readonly string[],
	addedAnchors: readonly string[] = [],
): string[] {
	const removedText = removedLines.join("\n");
	const addedText = addedLines.join("\n");
	const removedChars = [...new Set(removedText)].filter(isSpecial);
	const hints: string[] = [];
	for (const character of removedChars) {
		if (hints.length >= MAX_HINTS) break;
		const removedCount = [...removedText].filter((item) => item === character).length;
		const addedCount = [...addedText].filter((item) => item === character).length;
		if (addedCount >= removedCount) continue;
		const inRemoved = firstLineWith(removedLines, character);
		if (!inRemoved) continue;
		const addedLineIndex = Math.min(inRemoved.line, Math.max(0, addedLines.length - 1));
		const addedLine = addedLines[addedLineIndex];
		const anchor = addedAnchors[addedLineIndex];
		const substitute = SUBSTITUTES.get(character) ?? "";
		const substituteColumn = addedLine !== undefined && substitute !== "" ? addedLine.indexOf(substitute) : -1;
		if (anchor && addedLine !== undefined && substitute !== "" && substituteColumn >= 0) {
			hints.push(`[H_UNICODE_SWAPPED] ${anchor}\u2502 has ${quoteCharacter(substitute)} at col ${substituteColumn + 1}; expected ${quoteCharacter(character)}.`);
		} else {
			const where = anchor ? `${anchor}\u2502` : "the replacement";
			hints.push(`[H_UNICODE_LOST] ${where} is missing ${quoteCharacter(character)}; the removed line had it at col ${inRemoved.column + 1}.`);
		}
	}
	return hints;
}
