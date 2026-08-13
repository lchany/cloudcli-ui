# Codex Native Session Sharing Design

## Goal

CloudCLI and the unmodified root Codex CLI must create, discover, read, and continue the same native Codex thread. CloudCLI is another Codex client; it does not maintain a second transcript or modify Codex CLI binaries, configuration, or behavior.

## Architecture

Replace the Codex SDK `exec` runtime with a managed `codex app-server --stdio` JSON-RPC client for each active CloudCLI turn. CloudCLI starts the root user's actual Codex executable, optionally through the configured network namespace, initializes the protocol, and uses `thread/start`, `thread/resume`, `turn/start`, and `turn/interrupt`. Codex remains the only writer of its JSONL transcript and state database.

The existing CloudCLI application session ID remains stable in browser URLs and database relationships. The existing `provider_session_id` column stores the native Codex thread ID. New threads use the selected project's directory as `cwd`, so root can enter that same directory and find the thread with ordinary `codex resume` behavior.

The Codex filesystem synchronizer continues to index the shared root `CODEX_HOME`. Watcher changes update sidebar metadata and invalidate the visible session history even while a CloudCLI turn is active. REST history remains authoritative and reconciles live events with persisted transcript messages.

## Runtime Behavior

- Start one managed app-server process per active CloudCLI turn. Stop it after the native `turn/completed` event so the ordinary Codex CLI can acquire the same thread's writer immediately. This lifecycle is required because `thread/unsubscribe` removes the subscription but Codex 0.147 still retains the thread writer until the app-server process exits.
- Independent CloudCLI turns still run concurrently in separate app-server processes; concurrent writers for the same native thread are rejected by Codex itself.
- Fail explicitly when the configured Codex executable or required protocol methods are unavailable. Never fall back to the SDK `exec` path.
- Map native turn/item/delta/approval notifications to the existing provider-neutral websocket messages.
- Route CloudCLI approvals back to the exact native JSON-RPC server request and use `turn/interrupt` for CloudCLI-owned turns.
- Allow a separate CLI process and CloudCLI to send concurrently. Do not add a CloudCLI lock or fork automatically; surface native conflicts and reload persisted history.
- A separate CLI process owns its own approvals and interruption. CloudCLI observes its persisted transcript but does not control that process.

## Safety and Compatibility

- Spawn executable and arguments without shell interpolation.
- Treat the executable path and optional namespace as server configuration, never browser input.
- Validate JSON-RPC envelopes and isolate malformed stdout lines without leaking sensitive payloads.
- Do not write Codex JSONL or SQLite files directly. Session changes occur only through Codex's native protocol.
- Preserve existing app-session mappings and histories; no schema migration is required.

## Verification and Rollout

Automated tests cover protocol correlation, event normalization, approvals, interruption, process failure, watcher refresh, and message reconciliation. Run targeted tests, typecheck, lint, and build.

Deploy only to the current machine. Verify one three-turn handoff: UI creates and writes the thread, root resumes it from the same project directory and writes the next turn, then UI observes that turn and continues the same thread. Confirm one native thread ID, one JSONL path, one CloudCLI mapping, and successful recovery after service restart. Push the verified source to the project repository. Hosts 59 and 145 remain unchanged.
