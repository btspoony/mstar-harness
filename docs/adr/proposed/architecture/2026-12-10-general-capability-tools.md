# ADR: Prefer general capability tools and keep narrow tools for boundaries

Status: proposed — capability-first tool design is the selected direction, but any tool fold or removal requires host and behavioral evidence.
Date: 2026-12-10
Scope: MCP family tools, host extension tools, command discovery, tool descriptions, and tool-result shape.

## Problem

Tools decide which solutions an agent can discover. Morning Star already folds CLI command families for MCP and measures the published family schemas in `scripts/skill-eval/README.md:88-120`. The zero-ceremony intent-kernel ADR (`docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md`) also proposes bounded discovery and output. Those decisions address command count and state navigation; they do not settle the granularity of the underlying capability.

Narrow tools accumulate because each new workflow action is easiest to expose as its own call. Host extensions show the same pressure: `packages/omp/src/extensions/model-handoff.ts:1208` and `packages/omp/src/extensions/phase2-orchestration.ts:899` register dedicated tools for specific coordination actions. A dedicated tool is justified when it enforces a permission, preserves a durable protocol or makes a fragile action safe. It is harmful when it merely preselects one route through capabilities the host already provides generally.

Overlapping single-purpose tools create choice without adding capability. Their schemas consume context, their descriptions compete for selection, and their results pass through the model even when a general tool could perform the work programmatically. Conversely, deleting a narrow tool that enforces a real boundary would turn a safety mechanism into a prompt request.

The repository needs an admission rule that distinguishes a capability primitive from a workflow wrapper. It also needs to keep descriptions precise: the answer to narrow tooling is not a vague one-line shell description, but a small set of general contracts with explicit boundaries and bounded results.

## Proposal

Use the most general tool that safely expresses the action. Keep a narrow tool when it enforces a boundary, implements a durable host protocol, or has measured evidence that its specialization improves the task.

- Shell, file, database and other host-provided general primitives are the default for open-ended work. A workflow should not predeclare every sequence the agent may need.
- One capability has one primary interface. A second interface must serve a distinct permission boundary, UI, protocol or measured use case; it must not exist only as an alternative spelling or a fixed path through the same operation.
- Existing MCP family folding remains the discovery mechanism for stateful harness operations. Fold by domain capability, not by creating one tool per command verb. The command definition remains the grammar and state-machine owner.
- A narrow wrapper is retained when it checks authorization, protects destructive effects, maintains a cross-host durable protocol, or prevents a fragile operation that general tools cannot make safe. Its description names the boundary it enforces.
- Tool descriptions state what the tool does, when it applies, parameter semantics, result shape, failure behavior and what it does not return. Worked protocols and generic behavioral steering move to skills.
- Results default to the identifiers, state, counts and next handle needed for the task. Large results are paged or stored with an explicit truncation marker and retrieval path.
- Rarely used capabilities load on demand where the host supports it. Critical permission and destructive-effect constraints remain visible before the action they govern.
- Every new tool proposal names the general primitive it would otherwise use and the boundary or measured gain that justifies specialization. No new single-purpose tool ships without that answer.

This record complements the intent-kernel ADR. That record owns engine output, derivable context and command navigation; this record owns capability granularity and the admission test for specialized interfaces. It does not reopen the existing family fold or require another registry.

## Alternatives considered

- **Expose one tool per workflow action.** Makes each action easy to discover and can encode safety checks, but fixes the solution space in advance and multiplies schemas and result traffic. Rejected as the default.
- **Expose only raw shell and database access.** Maximizes generality but loses host-aware authorization, durable coordination protocols and safe defaults for irreversible operations. Rejected.
- **Keep all existing tools and add a general escape hatch.** Avoids migration risk but leaves overlapping interfaces competing for selection and doubles the surface agents must understand. Rejected.
- **Merge tools solely by name or family.** Produces a tidy inventory but can combine unrelated permission boundaries or split one capability across several names. Rejected; the boundary and behavior decide the fold.
- **General primitives plus boundary-justified narrow tools (this proposal).** Preserves safety and host protocols without prescribing every solution. Chosen.

## Acceptance criteria

- The tool inventory records, for each specialized tool, the boundary, protocol or measured gain that justifies it and the general primitive it complements.
- Overlapping tools with the same capability and permission model have one primary interface or a documented reason to remain separate.
- Descriptions match implemented behavior, include failure and result contracts, and contain no embedded workflow that belongs in a skill.
- Bounded results disclose truncation and expose a retrieval handle; no silent truncation is accepted as a complete result.
- Permission, destructive-action and durable protocol tools remain enforced in code and retain their regression coverage.
- Host-specific tools preserve equivalent boundaries across supported hosts; an unsupported capability is reported, not emulated with weaker prose.
- Evaluation covers tool selection errors, repeated calls, result size, task success and protected-boundary violations before and after each fold.

## Risks

- **A general tool may expose actions a narrow tool deliberately prevented.** Keep authorization and destructive-effect checks in code; generality is not permission expansion.
- **A fold may remove a host-specific protocol detail.** Inventory the protocol first and retain the adapter where the generic primitive cannot preserve it.
- **Fewer tools can make discovery harder.** Keep descriptions precise, load rare capabilities on demand, and measure wrong-tool selection rather than only schema bytes.
- **Bounded results may hide decisive context.** Return adjacent context and explicit omission handles; measure whether paging causes repeated reads or lost facts.
- **A measured specialization may age with the model.** Record the model and task evidence, and re-evaluate it when the model or host capabilities change.
- **Boundary review can become bureaucracy.** Require a short admission answer, not a new registry or approval workflow for every tool.

## References

- [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) — narrow tools and general interfaces.
- [Claude API harness-audit guide](https://github.com/anthropics/skills/blob/main/skills/claude-api/shared/harness-audit.md) — narrow tools, deferred discovery and result truncation.
- [Claude API prompt-audit guide](https://github.com/anthropics/skills/blob/main/skills/claude-api/shared/prompt-audit.md) — tool-description contracts and misplaced protocols.
- `docs/adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md` — complementary command-navigation and output decision.
