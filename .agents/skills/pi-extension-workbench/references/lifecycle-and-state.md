# Lifecycle and State

Read matching installed `docs/extensions.md` sections: `Understand the runtime
lifecycle`, `Events and concurrency`, `State`, or `Errors and cleanup`.
Verify payloads and result contracts in installed event declarations.
Example paths below are relative to `examples/extensions/`.

| Need | Event/API | Example |
|---|---|---|
| Start cwd/session-bound resources | `session_start` | `file-trigger.ts`, `ssh.ts` |
| Release timers, watchers, processes, sockets | `session_shutdown` | `mac-system-theme.ts`, `gondolin/index.ts` |
| Guard session transitions/compaction | Matching `session_before_*` | `confirm-destructive.ts`, `dirty-repo-guard.ts` |
| Restore branch-dependent state | `session_start`, `session_tree`, `getBranch()` | `todo.ts`, `tools.ts` |
| Modify structured prompt/conversation | `before_agent_start`, `context` | `pirate.ts`, `plan-mode/index.ts` |
| Request final continuation / observe settlement | `agent_before_settle` / `agent_settled` | `git-checkpoint.ts`, `notify.ts` |
| Intercept tools or shell | `tool_call`, `tool_result`, `user_bash` | `permission-gate.ts`, `interactive-shell.ts` |
| Transform input | `input` | `input-transform-streaming.ts` |
| Customize or trigger compaction | `session_before_compact`, `ctx.compact()` | `custom-compaction.ts`, `trigger-compact.ts` |
| Customize `/tree` branch summaries | `session_before_tree` | `docs/compaction.md` |
| Compute runtime resource paths / gate project startup | `resources_discover`, `project_trust` | `dynamic-resources/index.ts`, `project-trust.ts` |
| Observe raw provider streams | `provider_stream_event` | `debug-provider.ts` |
| Read provider response status / `retry-after` | `after_provider_response` | Installed `Events` section |

## Pitfalls

- Factories may be async and may run without a session. Register there, but start
  long-lived resources at `session_start` or on demand. Cleanup must be
  idempotent across cancellation, reload, replacement, and exit.
- A session replacement retires the previous model runtime: Pi 1.11
  `AgentSessionRuntime` calls `ModelRuntime.dispose()`, which stops catalog
  refreshes and auth resolution and waits for in-flight credential writes. A
  factory that shares a model runtime must return the same live one and never a
  retired runtime; dispose a runtime you retire.
- Module variables are caches. Persist branch-aware tool state in result
  `details`, non-model data with `appendEntry`, and model content with
  `sendMessage`. Rebuild from `getBranch()`, not all file entries; abandoned
  branches are alternative histories. Verify affected fork/tree/switch paths.
- Event return contracts differ: explicit cancellation, blocking, transformation,
  and notification are not interchangeable. Input transformation must account
  for steering (`streamingBehavior`) without slow preprocessing.
- Prefer structured `systemPromptOptions` changes. Full prompt replacement can
  change cache behavior. Since Pi 1.9 the prompt carries a `model` section that
  names the model it is sent to, and `ctx.getSystemPrompt()` follows model
  switches (Pi 1.10); replay a captured prompt only under the same model.
  `context` excludes system/tool messages; `context_with_system` owns the full
  request transcript and must preserve a leading system message. Do not
  accidentally mutate stored history.
- Since Pi 1.8, `session_before_tree` `preparation.entriesToSummarize` includes
  the selected user or custom message, and `preparation.commonAncestorId` is its
  parent. Do not add that message again.
- `SessionManager.open(path)` without `sessionDir` creates `/new`, `/fork`, and
  `/clone` sessions in the default folder of the session's cwd (Pi 1.8). Pass
  `sessionDir` to keep them beside the opened file. Use
  `getCustomSessionDir()` to read a custom session directory.
- `before_agent_start` also fires for `sendMessage(..., { triggerTurn: true })`
  runs. Check `event.messageType === "user"` before reading `prompt` or
  `images`; `"custom"` runs carry `message` instead.
- `agent_end` is not necessarily final. Actionable boundary continuations need
  a terminating condition; `agent_settled` is final and notification-only.
  In Pi 1.1.0, use `event.aborted` to identify cancelled runs at settlement;
  `ctx.signal` is not available there. A false `aborted` value does not prove
  provider success.
- Honor compaction cancellation and expose failures through its error callback
  or `session_compact_failed`. Avoid duplicate compaction requests.
- Sibling tool calls can run concurrently; do not assume another result exists.
  `ctx.signal` may be absent outside a turn. Slow provider-stream handlers delay
  consumption; treat raw event data as read-only and never log credentials.
