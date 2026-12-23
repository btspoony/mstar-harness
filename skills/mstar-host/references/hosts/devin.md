# Host Quirks: devin

Per-host runtime traps, payloads, hooks, and delivery limits not inferable from live tool schemas; inspect live tools first via `mstar-host`.

- **Entry & clarify:** `commands/` is not loaded on Devin; invoke `/morning-star-harness:orche`, `/morning-star-harness:pm`, `/morning-star-harness:mgr`, or `/morning-star-harness:drt` and run command docs as request text. Use `message_user` for clarifications and Bot Inbox approvals. All four shared host-hook anchors are no-op.
- **CLI / Desktop dispatch:** call `run_subagent` (collect with `read_subagent`) using `morning-star-harness:<role-id>` profiles from `agents/*.md`.
- **Cloud dispatch & VM isolation:** plugin subagents do not load in Cloud; PM dispatches child VMs via `devin_ticket_manage` / `devin_session_create`. Because `{HARNESS_DIR}` (`.mstar/`, `store.db`) is VM-local, only PM writes store/workflow state; children write named outputs locally, copy them to a tracked transport path, commit to a fresh `mstar-handoff/<plan-id>/<seat>/<dispatch-uuid>` ref (never reused or force-pushed), and push.
- **Cloud handoff import:** PM fetches the ref, pins `refs/mstar-handoff/<dispatch-uuid>`, extracts each file with `git show <sha>:<transport-path>` into a temp file, verifies byte equality via `cmp` with `set -o pipefail`, atomically renames into destination, re-verifies with `cmp`, and only then deletes the remote ref (`git push origin --delete <handoff-ref>`), keeping the local ref until terminal cleanup.
