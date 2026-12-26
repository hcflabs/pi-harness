# Pi Version Upgrade

Audit every published `@earendil-works/pi-*` release, including patches and versions already accepted by peer ranges. Pi patches can add features and breaking changes.

Set `TARGET` to the target version and `BASE` to the last audited version below. Record both, the `origin/main` SHA, decisions, and validation status in `.context/progress.md`.

## 1. Inspect published artifacts

Unpack each relevant package at `TARGET`; add other owning packages to the loop when needed:

```bash
set -e
tmp="$(mktemp -d)"
for package in pi-coding-agent pi-agent-core pi-ai pi-tui; do
  mkdir "$tmp/$package"
  npm pack "@earendil-works/$package@$TARGET" --pack-destination "$tmp/$package"
  tar -xzf "$tmp/$package"/*.tgz -C "$tmp/$package"
done
```

Use `$tmp/<package>/package` only for APIs that package owns. `pi-coding-agent/package/CHANGELOG.md` holds the release notes. A release note is a lead, not proof: verify behavior against the target's published docs, examples, and types. Stop if the target is unpublished or its artifact lacks the claimed API.

## 2. Audit and implement

Read every changelog section in `(BASE, TARGET]`, including `Breaking Changes`. Compare each item with each extension's README and entry points. Search sources, tests, and the owning artifact for exact API, flag, setting, or event names. Include `packages/*` support libraries when an item affects them. Record one decision per item, in this priority order:

| Decision | Action |
| --- | --- |
| `remove` | Pi now provides the behavior. Delete our version in this release: [retire the extension](../releasing.md#retire-a-package), or delete the function or internal code and point the README to Pi's replacement. |
| `change` | Adapt to required changes, or improve performance with fewer hooks, scans, subprocesses, renders, or workarounds. |
| `none` | No extension is affected. |

Do not add runtime version checks. Choose peer ranges with [Pi peer ranges](../releasing.md#pi-peer-ranges).

Implement `remove` items first, then `change` items; record before and after measurements for performance changes in the PR.

### Audit the workbench skill

Also compare each item with [pi-extension-workbench](../../.agents/skills/pi-extension-workbench/SKILL.md) and its `references/`. Record a `change` decision when an item adds, renames, removes, or changes the contract of an event, API, doc, or example that the skill names, or adds a native API that the skill should prefer to custom code. Then check that each doc and example that the skill cites exists in the target artifact:

```bash
(
  cd .agents/skills/pi-extension-workbench
  rg -oN --no-filename '`[A-Za-z0-9_./-]+\.(ts|md)`' SKILL.md references | tr -d '`' | sort -u |
    while read -r path; do
      case "$path" in docs/* | examples/* | dist/*) ;; *) path="examples/extensions/$path" ;; esac
      test -e "$tmp/pi-coding-agent/package/$path" || echo "missing: $path"
    done
)
```

Replace or remove each missing citation. Set the `Last reviewed against Pi` comment in `SKILL.md` to `TARGET`, also when all skill decisions are `none`. Run `python3 .agents/skills/pi-extension-workbench/scripts/validate.py`.

## 3. Test the target

Before you release, test the final commit at the target. Each workspace resolves its own pinned Pi packages, so use a temporary workspace override. The trap restores the files also when a check fails:

```bash
(
  set -e
  trap 'git checkout -- pnpm-workspace.yaml pnpm-lock.yaml && pnpm install --frozen-lockfile' EXIT
  printf '\noverrides:\n' >> pnpm-workspace.yaml
  for package in pi-agent-core pi-ai pi-coding-agent pi-tui; do
    printf "  '@earendil-works/%s': %s\n" "$package" "$TARGET" >> pnpm-workspace.yaml
  done
  pnpm install && pnpm test && pnpm run typecheck
  PI_BIN="$PWD/extensions/pi-subagent/node_modules/.bin/pi" node evals/run.ts --model <provider/id>
)
```

If pnpm rejects the target under `minimumReleaseAge`, add the target to `minimumReleaseAgeExclude` in the same temporary edit. Fix failures in a new commit and repeat the target test. Run live or interactive TUI tests only when the changed behavior needs them. The last command runs the skill evals with the target Pi before the trap restores the original install (see [evals/README.md](../../evals/README.md)). Report failing cases. Then release with [docs/releasing.md](../releasing.md).

Add an audit log entry, even when every decision is `none`. Report decisions, workbench skill changes, the target-run result, untested live or interactive behavior, and npm deprecations pending maintainer action.

## Audit log

Add one entry per audit: the version range, the date, and each `remove` or `change` decision with its changelog item. `none` items need no entry. The last entry's upper version is `BASE`.

- `1.0.1` to `1.0.4` (2026-10-07): all `none`.
- `1.0.4` to `1.1.0` (2026-10-09): `change` for "Added `aborted` to `agent_settled`": `@hcflabs/pi-memory` drops deferred work from cancelled runs, and `@hcflabs/pi-prompt-creator` skips automatic analysis after cancellation. All other items `none`. Every Pi-dependent workspace now uses one Pi `1.1.0` package graph, which removes mixed `pi-ai` and `pi-tui` type identities. With the raised floor, `@hcflabs/pi-subagent` also removed its obsolete Pi `1.0.0` rejection of `oauth.clientRegistration` `cimd`.
- `1.1.0` to `1.2.0` (2026-10-13): `change` for "`before_agent_start` also fires for `pi.sendMessage(..., { triggerTurn: true })` runs; `BeforeAgentStartEvent` is a union on `messageType`": `@hcflabs/pi-herdr-tools` automatic rename ignores custom-message runs, which have no `prompt`. All other items `none`; the peer floor stays `^1.1.0`. Reviewed later (2026-10-15): the workbench skill gets `change` for the `before_agent_start` union, the busy starting run, and `reachesTools`.
- `1.2.0` to `1.3.0` (2026-10-16): `change` for the workbench skill only: "Resumed sessions keep their active tools" adds native restoration and CLI selection guidance; "Fixed tool calls whose final arguments are malformed JSON" adds native rejection and `ToolCall.argumentsError` preservation guidance. All runtime items `none`; the peer floor stays at `1.1.0`. Published artifacts match the installed target, and all skill citations exist. Full target tests, typechecks, and live or interactive checks remain pending.
- Floor note (2026-10-18): the dependency update in #459 raised the peer floor and the Pi `devDependencies` to `1.3.0`. That change had no audit entry. On 2026-10-25, the installer `PI_MIN_VERSION` was raised from `1.1.0` to `1.3.0` to match.
- `1.3.0` to `1.4.0` (2026-10-23): `change` for the workbench skill only: "Fixed resumed sessions and `/tree` navigation leaving extension tools inactive" adds the `defaultActive: false` exception to the restoration guidance. All runtime items `none`: no extension uses `before_provider_headers`, `generateSummary()`, `reserveTokens` for summary output, the `pi-ai/models` subpath, or a dialog workaround. The peer floor and the Pi `devDependencies` stay at `1.3.0`. All skill citations exist in the target artifact. With a `1.4.0` override, `pnpm test` (675 pass, 1 skipped) and `pnpm run typecheck` pass. Skill evals and live or interactive checks remain pending.
- `1.4.0` to `1.6.0` (2026-11-20): the peer floor, the Pi `devDependencies`, and the installer `PI_MIN_VERSION` rise to `1.6.0`. The runtime changes need `1.5.1`. The maintainer chose `1.6.0` to align the floor with the validated target. Each Pi-dependent package gets a minor release. Decisions:
  - `change` for "`cacheWarming` now defaults to `idle`" (1.5.1): Pi appends a `usage` entry for each cache warm, and the entry moves the session leaf. `@hcflabs/pi-advisor`, the `@hcflabs/pi-herdr-tools` recap, and `@hcflabs/pi-auto-compact` ignore trailing `usage` entries when they compare leaves. `@hcflabs/pi-footer` counts `usage` entries in its session totals.
  - `change` for "cancellation during lazy provider loading is reported as an abort" (1.5.1): `@hcflabs/pi-auto-compact` also hides the empty `aborted` message that its own compaction causes.
  - `change` for "tool argument validation runs on `@earendil-works/pi-schema`" (1.5.0): `StringEnum` returns a pi-schema type, and TypeBox `Static` cannot infer it. `@hcflabs/pi-subagent` uses a local `Type.Unsafe` string enum in `git-read.ts` and `workflow.ts`.
  - `change` for "MCP OAuth uses the Client ID Metadata Document by default" (1.5.0): `@hcflabs/pi-subagent` role MCP config accepts `oauth.clientRegistration: "auto"`.
  - `change` for "`keyText()`/`keyHint()` from the render context" (1.5.0): `@hcflabs/pi-session-recall` uses `context.keyHint`.
  - `change` for the `custom()` `blocked` option (1.5.0 inline, 1.5.1 overlay): `@hcflabs/pi-task-models`, `@hcflabs/pi-memory`, and `@hcflabs/pi-subagent` report blocked status while their dialogs wait.
  - `change` for "`render()` returns `readonly string[]`" (1.6.0) and "`ExecResult.truncated`" (1.5.0): test types only.
  - `change` for the workbench skill: pi-schema validation, the `StringEnum` and `Static` limit, `pi.exec` exit codes and `truncated`, readonly render output, injected `keyHint`, `blocked`, `pi.events` errors, reload rejection, `switchSession` prompt, grep and read operations, and package changelogs. The removed `sandbox/` example citation becomes `gondolin/index.ts`.
  - All other items `none`. No item is `remove`.
  - Deferred: package `CHANGELOG.md` files for the 1.5.0 update notices, and the `pgrep` fail-open path in `@hcflabs/pi-herdr-tools`.
  - With Pi `1.6.0`, `pnpm test` (1508 pass, 2 skipped), `pnpm run typecheck`, `docs:validate`, and `pack:check` pass. Skill evals and live or interactive checks remain pending.
- `1.6.0` to `1.7.0` (2026-11-30): the peer floor, the Pi `devDependencies`, and the installer `PI_MIN_VERSION` rise to `1.7.0`. No runtime item needs the target; the floor aligns with the validated target, as the maintainer chose for `1.6.0`. Each Pi-dependent package gets a minor release. Decisions:
  - `change` for the workbench skill only: "Dialog status kind for extensions" (1.6.1) adds `blockedKind` to `select()`, `confirm()`, and `input()`, with `"question"` and `"permission"` defaults; "`full_output_error` in the bash tool's structured output and `fullOutputError`" (1.6.1) gives the reason when truncated output is not saved; "`after_provider_response` also fires for HTTP error responses and each retried attempt" (1.6.1) lets a handler read the status and `retry-after`.
  - `none` for the 1.6.1 breaking change "`showCacheMissNotices` replaced by one setting per transcript notice": no extension reads either API.
  - `none` for the 1.7.0 breaking change "install telemetry removed (`enableInstallTelemetry`, `PI_TELEMETRY`)": no extension reads them.
  - `none` for the remaining 1.6.1 and 1.7.0 items: provider defaults, `compat.supportsStrictMode`, codemode decision models and image generation, the find tool path patterns, RPC and diagnostic reporting, and OSC 7577 program resume have no consumer surface. No item is `remove`.
  - `@hcflabs/pi-ask-question` keeps its `select()` and `input()` calls unchanged: Pi already reports `"question"` for them.
  - All skill citations exist in the target artifact. `python3 .agents/skills/pi-extension-workbench/scripts/validate.py` passes.
  - With Pi `1.7.0`, `pnpm run typecheck`, `docs:validate` (including the installer tests), `pack:check` (21 packages), and `check:package-versions` pass. The `@hcflabs/pi-subagent` suite passes on its own (750 tests, 749 pass, 1 skipped). The full `pnpm test` run is flaky: it failed on 4, then 1, of the `ephemeral.test.ts` timing tests, which spawn plain Node runner scripts and fail with "timed out after 0s" under the parallel workspace load. Skill evals and live or interactive checks remain pending.- `1.7.0` to `1.8.0` (2026-12-04): the peer floor, the Pi `devDependencies`, and the installer `PI_MIN_VERSION` rise to `1.8.0`, because `pi.appendUsage()` is new in `1.8.0`. Each Pi-dependent package gets a minor release. Decisions:
  - `change` for "`pi.appendUsage()`": `@hcflabs/pi-task-models` adds `appendTaskUsage()`. `@hcflabs/pi-advisor` reviews, `@hcflabs/pi-memory` review, preparation, and promotion calls, the `@hcflabs/pi-herdr-tools` rename and recap calls, and the `@hcflabs/pi-prompt-creator` drafting child record their usage in the session. The entry kind is the task ID. The footer and `/session` count these entries; the existing trailing-`usage` leaf checks keep advisor and recap results valid.
  - `none` for the breaking change "`getShellConfig()` returns `commandTransport: \"env\"`": no package spawns the shell from `getShellConfig()`.
  - `none` for the breaking change "`SessionManager.open(path)` without `sessionDir`": the `@hcflabs/pi-herdr-tools` clone passes `sessionDir` explicitly, and `@hcflabs/pi-session-recall` reads session files directly.
  - `none` for the breaking change "`openrouter-images` renamed to `openrouter-chat-images`": no package names an image API.
  - `none` for MCP `2026-07-28` and the `protocol` field: the `@hcflabs/pi-subagent` Role MCP loader keeps unknown fields, and a new test proves that `protocol` reaches the native transport.
  - `none` for `session_before_tree` `entriesToSummarize` and the `/tree` leaf fix: no package handles `session_before_tree`.
  - `none` for the remaining items: provider retries, llama.cpp, decision models, codemode, TUI key and cursor fixes, WSL detection, terminal-loss exit, and the same-tick `prompt()` fix have no consumer surface or workaround here. No item is `remove`.
  - `change` for the workbench skill: `pi.appendUsage()` and the leaf rule, `getShellConfig()` `commandTransport`, `SessionManager.open()` `sessionDir` and `getCustomSessionDir()`, `session_before_tree` preparation, and the MCP `protocol` field and schema.
  - Deferred: `@hcflabs/pi-subagent` direct and isolated workers report only total tokens and cost, without a provider and model, so they do not call `pi.appendUsage()` yet.
- `1.8.0` to `1.10.0` (2026-12-12): the peer floor, the Pi `devDependencies`, and the installer `PI_MIN_VERSION` stay at `1.8.0`: no runtime item needs the target, so the upgrade alone releases no package. Decisions:
  - `none` for the 1.10.0 breaking change "`codemode` tool's `reachesTools` returns no tools": no extension declares `reachesTools`, and none registers tools late from a `tool_call` handler.
  - `none` for `pi.registerPendingNamespace()` / `pi.getPendingNamespaces()` (1.10.0): no namespace here registers tools late.
  - `none` for the system prompt's `model` section (1.9.1) and the `ctx.getSystemPrompt()` model-switch fix (1.10.0): `@hcflabs/pi-herdr-tools` replays the parent prompt only when the child model equals the parent's (`decideCacheMode`); `@hcflabs/pi-memory` and `@hcflabs/pi-add-dir` write structured `systemPromptOptions.sections`.
  - `none` for "`pi.getAllTools()` reports each tool's `outputSchema`" (1.9.0): additive metadata.
  - `none` for the remaining items: GPT-6.3 Astra, llama.cpp thinking levels, rendering speed, Radius memberships and default model, Google AI Ultra sign-in, codemode `api()` and section moves and `inlineBudget` default, ranked and labelled models, MCP pending-namespace waits, exported session header usage counts, `ProviderModelConfig` exports, and the remaining fixes have no consumer surface. No item is `remove`.
  - `change` for the workbench skill only: `getAllTools()` `outputSchema` (1.9.0); codemode's `reachesTools` returns `[]` and `pi.registerPendingNamespace()` replaces late registration from `tool_call` (1.10.0); the system prompt's `model` section and `ctx.getSystemPrompt()` following model switches (1.9.1/1.10.0). All skill citations exist in the target artifact; `validate.py` passes.
  - With a Pi `1.10.0` override, `pnpm run typecheck` and the full `pnpm test` pass (23 suites, 0 failures). Skill evals and live or interactive checks remain pending.
- `1.10.0` to `1.12.0` (2026-12-26): the peer floor, the Pi `devDependencies`, and the installer `PI_MIN_VERSION` rise to `1.12.0`. Each Pi-dependent package gets a minor release. Decisions:
  - `change` for "file tools keep a leading `@` and Unicode spaces in paths" and the matching fixes (1.11.0): `@hcflabs/pi-hashline` keeps paths as written, no longer strips `@` or trims spaces, and resolves an existing file with Pi's macOS and Unicode-space variants for `read`, `replace`, `insert`, and `undo_last_change`. Tests cover literal `@` names, U+3000 names, and plain-space, decomposed, curly-apostrophe, and U+202F variants.
  - `change` for "`ToolDefinition.directCallError(name, loadout)`" (1.11.0): the `@hcflabs/pi-hashline` read tool returns `read` plus `replace`/`insert` guidance for a direct call to the disabled `edit` tool. The end-to-end test calls `edit` through real Pi and checks the error.
  - `none` for "the `read` tool names the file in an image result" (1.11.0): `@hcflabs/pi-hashline` delegates images to `createReadToolDefinition`, which names the file.
  - `none` for Radius default models, the `(sub)`/`(payg)` footer label, and the pay-as-you-go warning (1.11.0): extensions have no billing-label API, and `@hcflabs/pi-footer` shows its own numeric cost.
  - `none` for decision and image models in `models.json`, `classifierModelOverrides`/`imageModelOverrides`, `ModelRuntime.dispose()`, provider API lists, and `directCallError` in other tools (1.11.0): `getAvailable()` returns chat models, and no extension constructs a `ModelRuntime`, registers a provider, or orchestrates other tools.
  - `none` for `markdown.showLinkUrls`, clickable Markdown file links, the compaction notice, footer session-name caching, cached theme colors, thinking-level selector text, llama.cpp routing, Claude 5.6 schema handling, autocomplete, and the 1.12.0 fixes: no extension has a consumer surface or workaround for them. `@` completion and powershell telemetry are core surfaces. No item is `remove`.
  - `change` for the workbench skill: `directCallError` and `prepareLoadout`, file tool path rules and custom operations lookup, codemode direct-call guidance and script API limits, decision/image models and provider API lists, `ModelRuntime.dispose()`, Unicode-space extension paths, Markdown file links, and theme color invalidation.
  - Local Pi settings: removed the obsolete `powerline` block from `~/.pi/agent/settings.json`, and added the Pi schema URLs to `settings.json`, `models.json`, and `mcp.json`. The installed npm packages in `~/.pi/agent/npm` are already at their latest versions.
  - All skill citations exist in the `1.12.0` artifact; `python3 .agents/skills/pi-extension-workbench/scripts/validate.py` passes.
  - With Pi `1.12.0`, `pnpm test` (23 suites, 0 failures), `pnpm run typecheck`, `docs:validate`, `pack:check`, and `check:package-versions` pass. Skill evals and live or interactive checks remain pending.