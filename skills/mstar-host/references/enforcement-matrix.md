# Local vs Cloud / Hook-Less Enforcement Matrix

Local hooks catch mistakes early but are host-dependent and opt-outable. Across every host — especially cloud and hook-less environments — CI (`scripts/check.sh` and GitHub Actions) and `.github/CODEOWNERS` (GitHub branch protection) form the universal unbypassable backstop when required.

| Host / Surface | Write/tool gate (`evaluateHostWriteGate`) | `Stop` auto-verify (`mstar-verify-stop` + `scripts/check.sh`) | Native plugin gates | Universal backstop |
|---|---|---|---|---|
| `zcode` (CLI only) | `hooks/hooks.json` `PreToolUse`: `write.tamper-lock`/`manifest-invalid`, `write.verification-state-protected`, retired paths (`MSTAR_WRITE_GATE=off`); no automatic leaf markers | `hooks/hooks.json` autonomous-only (`CLAUDE_CODE_REMOTE=true`, `MSTAR_AUTONOMOUS_STOP=1`, `.mstar-autonomous-stop`; 3-try breaker) | — | CI + `.github/CODEOWNERS` + protected default branch |
| `qoder` | `.qoder-plugin/hooks.json`: tamper-lock, verification-state (`MSTAR_WRITE_GATE=off`); no automatic leaf markers | `.qoder-plugin/hooks.json` (`mstar-verify-stop.mjs`) | — | CI + `.github/CODEOWNERS` + protected default branch |
| `opencode` (`@mstar-harness/opencode-v2`) | `Tool.Error` on `write`/`edit`: tamper-lock, `write.verification-state-protected`; no automatic leaf markers | Not wired | `subagent` caller-scoped anti-recursion | CI + `.github/CODEOWNERS` + protected default branch |
| `dsh` (`@mstar-harness/dsh`) | `fs/write-intent`/`fs/edit-intent` `StatusVetoError`: tamper-lock, verification-state | Not wired | `roleGate` + `dispatchBinding`; `DSH_MSTAR_LEAF_SEAT=1` + `leafSeatToolListener` block coordinator MCP tools; CLI `*.leaf-seat-forbidden` | CI + `.github/CODEOWNERS` + protected default branch |
| `omp` (`@mstar-harness/omp`) | `hooks/pre/mstar-gates.js` (`write`/`edit`/`task`): tamper-lock, verification-state; `MSTAR_LEAF_SEAT=1` → CLI `*.leaf-seat-forbidden` | Not wired | `ctx.agent` anti-recursion; `subagent` gate | CI + `.github/CODEOWNERS` + protected default branch |
| `stepcode`, `devin`, `agy`, `cursor`, `claude`, `kimi`, `codex`, `zcode` desktop | Not wired by plugin manifest (advisory unless a separate extension supplies a gate) | Not wired | — | CI + `.github/CODEOWNERS` + protected default branch |
