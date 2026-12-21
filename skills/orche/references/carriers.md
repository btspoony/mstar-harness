# Carrier detail
Detail under `channel.md`. Read carrier skill/schema for flags; never invent. No mixed carrier (`herdr-core`/`herdr`/`tern`/`tmux`/`rex`/`orca`): ids and commands stay in the carrier.

## herdr-core (`hc`)
- Detect: `$HC_TERMINAL_ID`; `--skill`, `templates`, `machine ls`.
- Launch: `hc run --bg`; read returned id (never predict).
- Drive/observe: `send`, `wait`, `read`, `get`.
- Cleanup: `kill` + `rm` only yours.

## herdr
- Detect: `HERDR_ENV=1`; `--skill`, `--help`.
- Launch: split, read id, wait for prompt, `agent start`.
- Drive/observe: `agent prompt`, `agent read`, `agent get`.
- Cleanup: close only yours.

## Tern
- Detect: `TERM_PROGRAM=tern` with `$TERN_PANE`.
- Launch: `tern split "$TERN_PANE" right|down --json --cwd <cwd> -- <cmd>` or `tern new tab --json --cwd <cwd> -- <cmd>`; keep full returned block id (no short/anchor id).
- Drive/observe: `tern send <id> paste <t>` + `tern send <id> keys enter`; `tern capture <id>`, `tern wait <id>`, `tern process <id>`.
- Cleanup: `tern close <id>` only for the created block.

## tmux
- Detect: `$TMUX` and `$TMUX_PANE`.
- Launch: `tmux split-window -P -F '#{pane_id}' -t <target> -c <cwd> -- <cmd>` or `tmux new-window -P -F '#{pane_id}' -c <cwd> -- <cmd>`; keep only the returned pane id.
- Drive/observe: `tmux send-keys -l -t <id> <t>` + `tmux send-keys -t <id> Enter`; `tmux capture-pane -p -t <id>`; status `tmux display-message -p -t <id> '#{pane_dead} #{pane_current_command}'`.
- Cleanup: `tmux kill-pane -t <id>` for a `split-window` pane; `tmux kill-window -t <window_id>` (derived via `tmux display-message -p -t <id> '#{window_id}'`) only when the launch was `new-window` — never kill the pre-existing window that holds a split pane.

## Rex
- Detect: `$REX_BLOCK`; `rex whoami --json`, `rex skill show`, `rex hosts check --json`.
- Launch: `rex split -b "$REX_BLOCK" --split=right|below --focus=false -c <cwd> --json -- <cmd>` or `window new`/`window run`, `session.new_layer`/`float_block`; take full `.block_ids[0]` (never `.anchor_id`/short); no `--keep-open`.
- Drive: `rex api call -s "$REX_BLOCK" block.event` (`paste`, `block_id`) or `rex send -b <id>` + `rex send-key -b <id> enter`; never drive your own `$REX_BLOCK`.
- Observe: `rex block call -b <id> program_status|process|modes`, `rex events -s <s> --json`/`do --for`, else `rex capture -b <id> --trim --unwrap`/`wait --for`; remote `-S <h|ssh://H>` + `-s` + `cd`.
- Cleanup: `rex block close` / `rex window close` only yours.

## Orca
- Detect: `$ORCA_TERMINAL_HANDLE` / `TERM_PROGRAM=Orca`; `orca status --json` (`graph.state=ready`), `orca skills get orca-cli|orchestration`, `orca agent installed --json`.
- Launch leads: `orca agent launch --agent <id> --worktree <sel> --prompt <t>` or `orca worktree create --no-parent --agent`; verify `orca worktree current` path (Folder `~`/unlisted CLI -> `orca terminal create|split --command "cd <abs> && <cli>"`).
- Launch leaves (opt): `orca orchestration worker-start --environment local --spec-file <abs> --worktree <sel> --agent <id>` (never wrap `pm`/`mgr` in Tasks).
- Drive: `orca orchestration send --to <term|orca_session_id:<id>|dispatch:<id>> --body-file <p>` (`reply --id`; remote `--on`, local `--environment local`); never `terminal send` or own handle.
- Observe: `agent list|show|read`, `worker-show|read`, `inbox`, `check --peek`, else `terminal read --screen`/`wait --for`; silence/`unverifiable` != exit. Optional `worktree set` (Git worktrees only).
- Cleanup: `worker-stop|release|abandon` (mind `*_unknown`), else `terminal close --terminal <id>` (no `--all`/`worktree rm current`).

## dsh
- Detect: `team_task_*` / `send_message`.
- Launch/drive: teammate/subagent; `send_message`; observe.
- Cleanup: none.
