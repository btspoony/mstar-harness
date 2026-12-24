# Local vs Cloud / Hook-Less Enforcement Matrix

Local hooks catch mistakes early inside interactive or unattended sessions, but they are host-dependent and opt-outable. Across every host — especially cloud and hook-less environments — CI (`scripts/check.sh` and GitHub Actions) and `.github/CODEOWNERS` (enforced by GitHub branch protection's "Require review from Code Owners", not CI scripts) form the universal unbypassable backstop when branch protection marks those CI checks and CODEOWNERS reviews as required.

| Host / Surface | `PreToolUse` process hooks (`git-guard`, `mstar-write-gate` / tamper-lock) | `Stop` auto-verify hook (`mstar-verify-stop` + `scripts/check.sh`) | Native plugin tool gates | Universal unbypassable backstop |
|---|---|---|---|---|
| `zcode` (CLI only; not desktop) | Wired via `hooks/hooks.json` (`MSTAR_BRANCH_GUARD=off` / `MSTAR_WRITE_GATE=off`) | Wired via `hooks/hooks.json` (autonomous-only: `CLAUDE_CODE_REMOTE=true`, `MSTAR_AUTONOMOUS_STOP=1`, or `.mstar-autonomous-stop`; 3-try breaker; `MSTAR_AUTONOMOUS_STOP=0`/`=off`) | — | CI + `.github/CODEOWNERS` + protected default branch |
| `qoder` | `.qoder-plugin/hooks.json` (`MSTAR_BRANCH_GUARD=off`/`MSTAR_WRITE_GATE=off`) | `.qoder-plugin/hooks.json` (`mstar-verify-stop.mjs`) | — | CI + `.github/CODEOWNERS` + protected default branch |
| `opencode` (`@mstar-harness/opencode-v2`) | Not wired (no file-style process hooks) | Not wired | `Tool.Error` refusals on `write`/`edit`/`subagent` (excludes `patch`, `shell`, Code Mode) + caller-scoped anti-recursion | CI + `.github/CODEOWNERS` + protected default branch |
| `dsh` (`@mstar-harness/dsh`) | Not wired (no file-style process hooks) | Not wired | `roleGate` + `dispatchBinding` anti-recursion | CI + `.github/CODEOWNERS` + protected default branch |
| `omp` (`@mstar-harness/omp`) | Not wired (no file-style process hooks) | Not wired | Blocking `hooks/pre/mstar-gates.js` `tool_call` gate on `write`/`edit`/`task` + `ctx.agent` caller-scoped anti-recursion | CI + `.github/CODEOWNERS` + protected default branch |
| `stepcode`, `devin` (CLI/Desktop & Cloud VMs), `agy`, `cursor`, `claude`, `kimi`, `codex`, `zcode` desktop | Not wired by plugin manifest (advisory unless a separate extension supplies a gate) | Not wired by plugin manifest | — | CI + `.github/CODEOWNERS` + protected default branch |
