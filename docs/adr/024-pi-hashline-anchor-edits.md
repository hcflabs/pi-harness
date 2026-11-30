# 024. pi-hashline Anchor-Addressed Edits

- **Status:** accepted
- **Date:** 2026-11-29

## Context

Pi's built-in `read` shows line numbers, and its `edit` tool matches old text. Line numbers move when anything above them changes, so a stale number can hit the wrong line. Text matching can pick a similar-looking line. Both failures are silent.

Anchors remove both failures. Read serves one 5-letter anchor for each line, and an edit addresses lines by anchor. An anchor resolves to one file and one line, or the edit is refused.

## Decision

Add `@hcflabs/pi-hashline` as a new first-class extension package in this repository. This is a new harness capability, built against Pi 1.6 and this repository's package conventions.

**Surface.** While enabled, the package registers `read` in place of Pi's built-in read tool, registers `replace` and `insert`, registers `undo_last_change`, and turns off the built-in `edit` tool. `write`, `bash`, and all other tools stay unchanged. `/hashline` shows or changes the settings.

**Anchor model.** An anchor is a five-letter lowercase address minted from a session counter through a bijective permutation of the anchor space. Anchors belong to line identities, not content hashes, so byte-identical lines never share an anchor. An edit carries the anchors of unchanged lines, mints anchors for changed lines, and serves a post-edit diff with live anchors.

**Refusal.** An edit is refused when an anchor is unknown, was never served, or its range no longer matches the file on disk. The error carries the current anchored rows when the extension can locate them, so the retry needs no separate read. File writes use Pi's `withFileMutationQueue`.

**State.** Anchors, served rows, and one undo record for each file live in memory for one session. A resume or reload starts with no records, so earlier anchors are stale and a read is required. The package writes no generated files.

**Config.** Settings use `@hcflabs/pi-config-store` under the package's Extension Config Home, per [ADR 018](018-extension-config-homes.md) and [ADR 004](004-extension-config-safety.md).

**Scope.** The native core covers anchored read, replace, insert, and undo. It does not cover the outline tool, anchored grep, copy and move, auto-read-all injection, or cross-session anchor persistence.

## Consequences

- Edits land on the intended line or are refused; no fuzzy matching and no line arithmetic.
- The package has no runtime dependency except `@hcflabs/pi-config-store`; it needs no SQLite, tree-sitter, WASM, or diff library.
- The `read` override changes output shape for every consumer of read results. Prompts, skills, and hooks that expect line-numbered output must account for anchor rows.
- Anchors do not survive a resume, fork, or reload. The first edit after a restart fails with current rows, then succeeds.
- Large files are held in memory. The package rejects files over 100MB or 200,000 lines.

## Rejected Alternatives

- **Vendor an existing hashline extension.** Complete behavior, but a large source tree with tests, a SQLite runtime requirement, and dependencies outside this repository's conventions.
- **Additive-only tools.** Keep Pi's read and add `hashline_read` and `hashline_edit`. Least invasive, but the model must choose the anchored tools explicitly, so the anchor rows never reach ordinary reads.
- **Persist anchors in SQLite or session entries.** Restores anchors after a restart, but adds storage, retention, and branch-replay rules for a benefit that one read recovers.
