# Hashline and Token-Saving Investigation

Date: 2026-12-26. Sources: the Explicit Edit Benchmark repository and public Hugging Face
badges, npm packages `pi-hashline-edit-pro@7.2.1` and `pi-better-edit@2.25.0`, the local
`@hcflabs/*` extensions, the installed Pi 1.12 docs, and the installed npm extensions in
`~/.pi/agent/npm`.

## What the leaderboard measures

The table is the **Explicit Edit Benchmark** (`alexshpunt/explicit-edit-benchmark`), not a token
count. Its Score is exact-byte edit accuracy:

- 226 deterministic, byte-exact edit tasks across 21 families (find/replace, select subsets,
  block replace/delete/copy/move, literal bytes, Unicode lookalikes, 18 language fixtures).
- `quality = 0.75 × first exact + 0.25 × final exact` after oracle recoveries.
- Leaderboard score is `quality × coverage`. Family badges report the median complete eligible
  configuration, not one run.
- The methodology explicitly says the suite is not a stable ranking and does not prove general
  reasoning; mechanical patterns can favor scripts.

Public badges on 2026-12-26:

| Harness | Score |
| --- | ---: |
| `pi-agent-ide-codemode` | 99.8% |
| `pi-hashline-edit-pro` | 99.3% |
| `pi-better-edit` | 98.8% |
| `dsh-standard` | 98.2% |
| `pi-default` | 98.0% |
| `pi-better-read-edit` | 97.0% |
| `dsh-code` | 96.7% |
| `pi-agent-ide` | 95.0% |
| `pi-hashline-edit` | 93.4% |
| `pi-lean-edit` | 91.7% |
| `pi-str-replace-editor` | 89.6% |
| `codex-cli-default` | 89.2% |
| `pi-apply-patch` | 83.2% |
| `oh-my-pi-default` | 78.0% |
| `opencode-default` | 72.0% |

Takeaways:

- `pi-default` (98.0%) is already close to the top. The main reason to use anchors is not a large
  accuracy jump on ordinary edits; it is token efficiency (`O(R)` edit payloads instead of echoing
  unchanged code) plus fewer re-reads after edits.
- `pi-agent-ide-codemode` is first at 99.8%: scripted batching/filtering in codemode is at least as
  important as the anchor tool alone for mechanical bulk edits.
- The large failures of `str_replace`/`apply-patch`/`oh-my-pi`/`opencode` are mostly edit targeting
  and byte preservation, not token usage.

## What the leading hashline packages do

### `pi-hashline-edit-pro` (7.2.1, MIT, 99.3%)

- Five lowercase anchors from a **curated tokenizer-friendly table** of 1,353,139 anchors. The
  publisher claims the anchor alone is at most two tokens and `anchor│` at most three tokens across
  nine tokenizers. Anchors are allocation-based, not content-derived, so identical lines never
  collide.
- Nine tools: `read`, `replace`, `insert`, `undo_last_change`, `grep` (anchored), `replace_match`,
  `copy`, `move`, and opt-in `outline` (tree-sitter/web-tree-sitter structural outline of a file,
  directory, or glob).
- Token-saving surfaces: `outline` returns only symbol rows; anchored `grep` returns editable rows;
  `copy`/`move` move served ranges without re-emitting text; same-message batches combine edits into
  one diff/undo; write results append full anchored rows; post-edit diffs carry live anchors so the
  next edit needs no read; `autoReadAll` can inject first-turn file rows/outlines.
- State: SQLite-backed persistent anchors, served state, and undo across restarts; cross-file moves
  and batches; per-line EOL/CRLF separator tracking; 100MB / 1,353,139-line file caps.
- Post-hoc recovery hints for literal escapes, lost invisible characters
  (`[H_UNICODE_LOST]`/`[H_UNICODE_SWAPPED]`), pasted diff rows, and reversed ranges. It writes
  `H_` hints without blocking.

### `pi-better-edit` (2.25.0, MITNC-1.1, 98.8%)

- Four-character base62 anchors derived from raw line bytes with `(file, content)`-addressed line
  identity and session-keyed MVCC leases.
- Features aligned with token savings: single or **atomic batches up to 32 edits**, `text_ref`
  copy/cut spans (including cross-file), `outline` read mode, multiple read windows, zero-token
  auto-rebase after exterior edits or formatter rewrites via Patience LIS alignment with a bounded
  fallback, lease persistence across restarts, bash-view interception (`cat`/`sed`/`grep` output
  becomes leased rows), and structural selection-range notes on windowed reads.
- Accuracy aids: invisible-codepoint disclosure on removed lines, trim-only canon matching for
  re-indentation, fail-closed stale/contested range refusals, echoed-anchor guard, no-op loop guard,
  per-line EOL config.
- Tradeoff: much larger codebase (~13.5k lines), Node >= 24, SQLite/WAL state, and a
  non-commercial license variant (MITNC-1.1), so direct vendoring is not a neutral choice.

### Existing `@hcflabs/pi-hashline` (0.4.0)

- Current source (~1,900 lines) still has no extra runtime dependencies beyond
  `@hcflabs/pi-config-store`; no SQLite, tree-sitter, or WASM.
- Implemented after the investigation:
  - Five-letter anchors minted per line from a session counter; served-only edit authority;
    stale refusal with fresh rows; BOM/EOL preservation; `write` auto-read.
  - Anchored `grep` override: match and context rows carry live anchors served for that file.
  - Heuristic `outline` tool for common languages and Markdown headings, with anchored fallback.
  - `copy` and `move` by anchor range, including cross-file moves with per-file undo records.
  - Patience/LIS line alignment with trim-only canon in `AnchorStore.load`, so exterior edits and
    formatter indentation keep unchanged anchors without a stale retry.
  - `[H_LITERAL_ESCAPE]`, `[H_UNICODE_LOST]`, and `[H_UNICODE_SWAPPED]` hints on edits.
  - Sequential execution mode on all anchored tools and Pi 1.12 path/`directCallError` support.

Remaining gaps against the leaders:

1. **Cross-restart persistence** (SQLite/lease snapshots) and **bash-view interception** are not
   implemented. Both add storage/interception complexity.
2. **Anchor table is uncurated** (`26^5` space). The row prefix is always six characters; unlike the
   curated table, arbitrary sequences can tokenize above the leader's two/three-token bound.
3. **No structured tool results** (`outputSchema`/`structuredContent`). A codemode script calling
   `await tools.read(...)` gets text only, unlike Pi's built-in `read` result contract.
4. **Read is one window per call**; no multi-window read or structural selection-range note.
5. **Outline is heuristic** (regex declarations, not a full parser) and same-message batches still
   commit as separate calls instead of one combined diff/undo.
## Other token-saving techniques in this repository and setup

- **`@hcflabs/pi-auto-compact`** (active; `compaction.enabled: false` in settings):
  - Between completed turns, replaces older successful text-only `read` results with a one-line
    notice when an identical read is still in protected recent context. No model call, no extra
    summary; saves duplicate read context.
  - Otherwise uses Pi's native compaction with the shared `fast` Task Route, then the current model
    fallback, at the configured threshold (default 70%).
  - Emergency guard keeps the newest complete turns and system messages at ~15% of the window.
- **`pi-rtk-optimizer` 0.9.0** (installed): rewrites bash commands via `rtk` and compacts
  `bash`/`read`/`grep` output. Current config: read compaction **off**, smart truncation off, source
  filtering `none`, hard truncation `12000` chars, test/build/git/linter/search aggregation on.
  Keeping read compaction off protects exact anchor rows; `/rtk stats` reports per-tool savings.
- **`pi-mcp-adapter` 7.0.1** (installed; built-in MCP disabled in settings): one ~200-token proxy
  tool instead of per-server MCP tool definitions, lazy server start/stop, on-demand search;
  optional `extract` returns only requested values from large results. Its README notes that Pi
  codemode scripting with the adapter requires `"+codemode"` in `defaultTools`.
- **Pi core `codemode`**: scripts call tools and only printed/filtered output reaches the model;
  `codemode.mode: "only"` hides active direct tools from the request and lists them in the codemode
  section instead (the declarations move rather than disappear, and active direct tools are listed
  regardless of `inlineBudget`). It is currently not enabled in `~/.pi/agent/settings.json`.
  Enabling it is a workflow change (scripts need explicit API lookups and tool results are
  structured/text), so measure on representative tasks first.
- **Pi core tool/output surfaces**: `read`/`grep`/`find` caps (2000 lines / 50KB), `defaultTools`
  pruning, `tool_search` deferred tools, skills/prompt-template lazy loading, prompt-cache warming
  (`cacheWarming: "idle"`), and `@` file paths.
- **`@hcflabs/pi-subagent`**: runs delegated work in separate contexts/checkouts and returns bounded
  progress/results, keeping Main's context small. **`@hcflabs/pi-herdr-tools`** side threads
  (`btw`) and short recaps use separate contexts. **`@hcflabs/pi-task-models`** routes ancillary
  model calls (compaction, review, rename, prompt drafting) to cheaper configured profiles.
- **`@hcflabs/pi-session-recall`**: local SQLite/trigram search; transcripts enter context only on
  demand, with 1–10 result caps, bounded scroll windows, and output character budgets.
- **`@hcflabs/pi-memory` / `@hcflabs/pi-notes`**: durable memory is capped Markdown stores reviewed
  by a separate task model; notes are a UI widget only and add no model-context tokens.
- **`@hcflabs/pi-add-dir`**: context files capped at 64 KiB each and cached.
- **`@hcflabs/pi-advisor` / `@hcflabs/pi-prompt-creator` / `@hcflabs/pi-auto-compact`**: bounded
  prompt/model work in this repository uses explicit size caps and separate task routes.
- **`@hcflabs/pi-undo`**: branch rewind removes abandoned conversation branches from active context.
- **`@hcflabs/pi-footer`**: shows context percentage/cost, not a token saver by itself; useful for
  measuring changes.

Recent first-turn requests in this project (`--Users-cj-code-pi-harness--` sessions) reported about
24–26k input tokens including the user message, so fixed prompt and tool-definition cost is material.
Measure with `/session` or session usage before and after changing tool exposure or codemode.

## Prioritized recommendations

1. **Measure first (no code change):** use `/rtk stats` and `/session` token/cost usage on a few
   representative tasks; record baseline. Keep `pi-rtk-optimizer` read compaction off while
   `pi-hashline` is active.
2. **Already implemented in `pi-hashline`:** Unicode/literal hints, Patience/LIS trim-only anchor
   carry, anchored `grep`, heuristic `outline`, and `copy`/`move` by anchor range. Additional
   candidates are structured tool results for codemode, curated tokenizer anchors, cross-restart
   persistence, bash-view interception, and combined same-message batch diffs/undo.
3. **Tool-definition pruning / codemode:** consider `defaultTools` pruning for unused extension
   tools (e.g. only loading Role tools in child sessions) and evaluate `+codemode` on bulk-edit
   tasks. Compare first-turn input tokens and edit accuracy before enabling globally.
4. **Do not vendor `pi-better-edit` or `pi-hashline-edit-pro` wholesale:** both bring a large
   dependency/storage surface (SQLite, hashers, parsers) and different license/serviceability
   tradeoffs; `pi-better-edit` is MITNC-1.1 and Node >= 24. Borrow specific techniques instead.

## Sources

- Explicit Edit Benchmark: <https://github.com/alexshpunt/explicit-edit-benchmark>
  - Methodology: <https://raw.githubusercontent.com/alexshpunt/explicit-edit-benchmark/main/docs/methodology.md>
  - Tasks: <https://raw.githubusercontent.com/alexshpunt/explicit-edit-benchmark/main/docs/tasks.md>
  - Badges: `https://huggingface.co/datasets/alexshpunt/explicit-edit-benchmark/resolve/main/badges/<harness>.json`
- `pi-hashline-edit-pro`: <https://pi.dev/packages/pi-hashline-edit-pro> / <https://github.com/YuGiMob/pi-hashline-edit-pro>
- `pi-better-edit`: <https://pi.dev/packages/pi-better-edit> / <https://github.com/Rianico/pi-better-edit>
- Pi codemode and settings docs: installed `@earendil-works/pi-coding-agent@1.12.0` `docs/codemode.md`, `docs/settings.md`
- Local sources: `extensions/pi-hashline`, `extensions/pi-auto-compact`, `extensions/pi-subagent`,
  `extensions/pi-session-recall`, `extensions/pi-memory`, `extensions/pi-add-dir`,
  `extensions/pi-herdr-tools`, `extensions/pi-task-models`, `docs/adr/024-pi-hashline-anchor-edits.md`
- Installed extensions: `~/.pi/agent/npm/node_modules/pi-rtk-optimizer`, `~/.pi/agent/npm/node_modules/pi-mcp-adapter`
