# Run origin, elapsed and resume (disclosure)

Hosted-subagent adapters inject no `MSTAR_RUN_ORIGIN` and measure no elapsed; each row states remaining support — `omp` alone wires `MSTAR_RUN_CAPACITY` from `getContextUsage()`, the rest declare unsupported. Plan recovery reads the file-native run ledger; host session resume is separate. `unverified` means no observed host fact.

| Entry | `MSTAR_RUN_ORIGIN` forwarding | elapsed | remaining | plan recovery | host session resume |
|---|---|---|---|---|---|
| CLI child | inherited from the lead env when supplied; otherwise unsupported | own clock only when an origin exists | host-published `MSTAR_RUN_CAPACITY`; absent → unsupported | `mstar run status --run <id>` + actual Git/evidence state | N/A (CLI child) |
| `stepcode` | not wired — declare unsupported | not wired — declare unsupported | not wired — declare unsupported | `mstar run status --run <id>` | unverified |
| `qoder` | not wired — declare unsupported | not wired — declare unsupported | not wired — declare unsupported | `mstar run status --run <id>` | unverified |
| `devin` | not wired — declare unsupported | not wired — declare unsupported | not wired — declare unsupported | `mstar run status --run <id>` | unverified |
| `agy` | not wired — declare unsupported | not wired — declare unsupported | not wired — declare unsupported | `mstar run status --run <id>` | unverified |
| `cursor` | not wired — declare unsupported | not wired — declare unsupported | not wired — declare unsupported | `mstar run status --run <id>` | `Task.resume: <host_agent_id>` |
| `opencode` | not wired — declare unsupported | not wired — declare unsupported | not wired — declare unsupported | `mstar run status --run <id>` | unverified |
| `omp` | not wired — declare unsupported | not wired — declare unsupported | wired through `MSTAR_RUN_CAPACITY` from `getContextUsage()` at tool call; no reading → unsupported | `mstar run status --run <id>` | unverified — `-r/--resume` in help only |
| `dsh` | not wired — declare unsupported | not wired — declare unsupported | not wired — declare unsupported | `mstar run status --run <id>` | unverified |
| `kimi` | not wired — declare unsupported | not wired — declare unsupported | not wired — declare unsupported | `mstar run status --run <id>` | unverified |
| `zcode` | not wired — declare unsupported | not wired — declare unsupported | not wired — declare unsupported | `mstar run status --run <id>` | unverified |
| `codex` | not wired — declare unsupported | not wired — declare unsupported | not wired — declare unsupported | `mstar run status --run <id>` | observed `codex exec resume <thread-id>`; resume turn printed an approval-policy `WARNING` despite `-a never` — pass `--config 'approval_policy="never"'` |
| `claude` | not wired — declare unsupported | not wired — declare unsupported | not wired — declare unsupported | `mstar run status --run <id>` | unverified |
