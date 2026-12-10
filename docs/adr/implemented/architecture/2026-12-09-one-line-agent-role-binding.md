# ADR: Host agent shells carry only a direct role binding

Status: implemented — canonical and generated leaf shells carry the one-line binding and semantic parity is verified; live-host behavior is not.
Date: 2026-12-09
Scope: root agent definitions, Codex, OpenCode and Antigravity agent definitions, and host asset generation.

## Problem

Morning Star role shells repeated the startup procedure. A typical subagent definition named the role, then instructed the agent to load the lifecycle core, role hub and role reference before doing anything. The direct overlay repeated the direct contract as well. Codex and Antigravity definitions added host detection and references to host quirks.

Those paragraphs were not the role definition. They were copies of routing information owned by the entry and role-loader contracts. They drifted independently, enlarged every host profile and obscured the only host-specific fact the shell needs: which role this agent is.

The shell is deliberately small: instruct the agent to use the direct entry and act as one role. Everything else resolves from the role package and the active task. This is a text binding, not a request for hosts to support a new declarative agent format.

## Decision

Every leaf role shell carries one operative instruction:

```text
Use the drt skill and act as <role-id>.
```

The shell retains only host-required metadata such as name, description, mode, tools and permissions. Those fields configure the host; they do not restate Morning Star behavior. No leaf shell contains a Boot chain, role reference path, host detection procedure, completion template or duplicated NEVER rules. The OpenCode project-manager lead overlay (`packages/opencode/agents/project-manager.md` and its `packages/opencode-v2/` counterpart) is explicitly outside this claim: it is a lead entry, not a leaf shell, and keeps the PM Boot.

The binding has three properties:

1. **Explicit identity.** `<role-id>` is the View for the whole session. `drt` validates it and does not infer a different role from the request.
2. **Single loader.** All behavior comes from the canonical role package selected by `drt`. The shell cannot override capabilities or authorize delegation.
3. **Host portability.** Hosts that understand only text receive the same instruction. Hosts with richer metadata carry the same identity in metadata, and the resolved role and loader remain identical.

The decision adds no `/drt <role>` slash command, no renamed direct entry and no structured host agent definition. Role profiles keep their public role ids.

### Canonical and generated surfaces

Root `agents/*.md` is the canonical cross-host subagent shell source. Codex TOML definitions carry the same binding in their existing instruction field. Antigravity `agy/agents/*.md` and the OpenCode primary overlays carry the same binding with their host metadata; the OpenCode `drt` overlay keeps only direct-entry identity and host permission configuration, resolving its View from the request.

Generated `harness-agents/`, bundled package agents and installed copies are rebuilt from these canonical sources through the package bundle/build paths. They are never edited independently, and every generator that publishes agent definitions publishes the same binding.

### Permission metadata

A shell's permission map is a host control, not a capability grant. Denying task delegation in a leaf profile remains valid and does not require loading a dispatch manual into the model. Where a host ignores permission metadata, the role identity's anti-recursion rule remains the behavioral boundary; the shell does not imply that tool availability grants delegation.

### Primary versus subagent profiles

PM remains a lead profile and is not bound through `drt`. A distinct communication entry `orche` is reserved/proposed as its own profile, not a shipped role binding in this decision. Leaf roles, including those invoked directly by a user, use the one-line direct binding.

Where a host has no custom primary-agent overlay, direct use loads the `drt` skill and supplies the role binding in the request. No extra host-specific prompt is required.

## Alternatives considered

- **Keep short Boot checklists in each shell.** Rejected: it preserves duplicate owners and makes every shell changeset a routing changeset.
- **Use `/drt <role> <request>` as the primary interface.** Rejected: it changes the entry inventory and conflicts with existing host naming; thin role profiles are needed, not a new command grammar.
- **Require hosts to parse YAML role manifests in agent definitions.** Rejected: host support is uneven and unnecessary; the manifest belongs to the Morning Star loader, not the host.
- **Generate separate full prompts for each host.** Rejected: it multiplies drift and defeats the shared role package.
- **Delete agent shells and rely only on request text.** Rejected: many hosts discover roles through installed profiles; the shell is the discovery and identity boundary.

## Consequences

- Every **leaf** shell uses the one-line binding and only host-required metadata; no canonical or generated leaf shell restates Boot, role loading, host detection, Completion Report or role NEVER rules. The OpenCode `project-manager` lead overlay is the documented exception the Decision already names: it is a generated lead entry, not a leaf shell, and keeps the PM Boot.
- Explicit shell identity overrides request-shaped inference. A dispatched seat consumes the structured `mstar roles direct --assignment <file>` result for role, preset, method and report path; file-backed QC and L2 reviews write the supplied absolute report file, while an explicit no-plan conversation-only QC returns its report in conversation with no report path.
- PM keeps the lead entry and is not routed through a leaf binding. A distinct `orche` communication entry is reserved/proposed, not shipped here, and is not routed through a leaf binding. Lifecycle, Done, merge authorization and delivery stay with the lead.
- Canonical and generated surfaces declare every existing role id; semantic-parity checks compare role id, binding, mode and permissions without hand-edited generated copies. Host discovery is covered by isolated loader and installed-layout fixtures, not live hosts.
- Shell bytes and full startup closure are measured and reported separately.
- **Hosts may treat the short shell as insufficient instruction.** Isolated loader and installed-layout fixtures cover each documented resolution path; live-host execution and model compliance were not verified.
- **Role identity may leak into metadata semantics.** Validation compares the binding with the canonical role inventory and refuses unknown or mismatched ids.
- **Permission behavior differs by host.** Host permission configuration stays where supported, and the identity-level anti-recursion rule remains the portable boundary.
- **One-line shells can hide a dependency on former boilerplate.** Behavioral scenarios run against the loader, not against source-text assertions alone; they are isolated decision observations, not live-host proof.

Live-host execution, real account/tool behavior and general model compliance were not verified. The evidence here is canonical/generated semantic parity plus isolated loader and installed-layout fixtures.
