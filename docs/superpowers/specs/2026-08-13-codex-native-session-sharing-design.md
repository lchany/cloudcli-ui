# Codex Native Session Sharing Design

## Goal

CloudCLI and the unmodified root Codex CLI must create, discover, read, and continue the same native Codex thread. CloudCLI is another Codex client; it does not maintain a second transcript or modify Codex CLI binaries, configuration, or behavior.

The two clients share history through sequential writer handoff. They do not write the same thread concurrently. A CloudCLI browser page may remain open while the native CLI owns the thread because the page itself does not hold the writer.

## Architecture

Replace the Codex SDK `exec` runtime with a managed `codex app-server --stdio` JSON-RPC client for each active CloudCLI turn. CloudCLI starts the root user's actual Codex executable, optionally through the configured network namespace, initializes the protocol, and uses `thread/start`, `thread/resume`, `turn/start`, and `turn/interrupt`. Codex remains the only writer of its JSONL transcript and state database.

The existing CloudCLI application session ID remains stable in browser URLs and database relationships. The existing `provider_session_id` column stores the native Codex thread ID. New threads use the selected project's directory as `cwd`, so root can enter that same directory and find the thread with ordinary `codex resume` behavior.

The Codex filesystem synchronizer continues to index the shared root `CODEX_HOME`. Watcher changes update sidebar metadata and invalidate the visible session history even while a CloudCLI turn is active. REST history remains authoritative and reconciles live events with persisted transcript messages.

## Runtime Behavior

- Start one managed app-server process per active CloudCLI turn. Stop it after `turn/completed`, failure, or interruption, and wait for the child process to exit before reporting that the CloudCLI turn has released its writer. This lifecycle is required because removing a notification subscription does not release the native thread writer while the app-server process remains alive.
- Independent CloudCLI turns still run concurrently in separate app-server processes; concurrent writers for the same native thread are rejected by Codex itself.
- Fail explicitly when the configured Codex executable or required protocol methods are unavailable. Never fall back to the SDK `exec` path.
- Map native turn/item/delta/approval notifications to the existing provider-neutral websocket messages.
- Route CloudCLI approvals back to the exact native JSON-RPC server request and use `turn/interrupt` for CloudCLI-owned turns.
- When the native CLI already owns a thread, map Codex's active-writer conflict to a dedicated busy result. Tell the user to finish or exit the CLI and retry the same message. Do not fork, create a replacement thread, kill the CLI, or write the transcript directly.
- A separate CLI process owns its own approvals and interruption. CloudCLI observes its persisted transcript but does not control that process.

## Writer Handoff

1. CloudCLI resolves the stored native thread ID and starts a short-lived app-server.
2. The app-server calls `thread/start` for a new conversation or `thread/resume` for an existing conversation, then calls `turn/start`.
3. Codex writes the user message, assistant response, and tool events to its native session store.
4. CloudCLI waits for the terminal turn event, stops the app-server, and waits for process exit.
5. The unmodified Codex CLI can then resume the same native thread and read the CloudCLI turn.
6. After the CLI writes additional turns and exits, the existing filesystem synchronizer refreshes CloudCLI history. The next CloudCLI send repeats the same handoff in the other direction.

Only the active Codex process owns the writer. Browser connections, open tabs, session watchers, and history reads do not extend writer ownership.

## Safety and Compatibility

- Spawn executable and arguments without shell interpolation.
- Treat the executable path and optional namespace as server configuration, never browser input.
- Validate JSON-RPC envelopes and isolate malformed stdout lines without leaking sensitive payloads.
- Do not write Codex JSONL or SQLite files directly. Session changes occur only through Codex's native protocol.
- Preserve existing app-session mappings and histories; no schema migration is required.

## Verification and Rollout

Automated tests cover protocol correlation, event normalization, approvals, interruption, process failure, watcher refresh, and message reconciliation. Run targeted tests, typecheck, lint, and build.

Deploy only to the current machine. Verify one three-turn handoff: UI creates and writes the thread; after CloudCLI releases the writer, root resumes it from the same project directory and sees the complete UI turn; root writes the next turn and exits; then UI observes that turn and continues the same thread. Confirm one native thread ID, one JSONL path, one CloudCLI mapping, no remaining CloudCLI writer after each completed turn, and successful recovery after service restart.

Also verify the conflict path: keep the native CLI open on the thread, attempt a CloudCLI send, and confirm CloudCLI reports the thread as busy without forking or changing history. Exit the CLI, retry the same message, and confirm the turn succeeds. Push the verified source to the project repository. Hosts 59 and 145 remain unchanged.
