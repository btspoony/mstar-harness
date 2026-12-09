# ADR: Host agent shells carry only a direct role binding

Status: proposed — one-line role binding is the selected direction; host shells and their generated assets have not been cut over.
Date: 2026-12-09
Scope: root agent definitions, Codex agent definitions, OpenCode overlays and host asset generation.

## Problem

Morning Star role shells repeat the startup procedure. A typical subagent definition names the role, then instructs the agent to load the lifecycle core, role hub and role reference before doing anything. The direct overlay repeats the direct contract as well. Codex definitions add host detection and a reference to host quirks.

These paragraphs are not the role definition. They are copies of routing information owned by the entry and role-loader contracts. They drift independently, enlarge every host profile and obscure the only host-specific fact the shell needs: which role this agent is.

The desired shell is deliberately small: tell the agent to use the direct entry and act as one role. Everything else must resolve from the role package and the active task. This is a text binding, not a request for hosts to support a new declarative agent format.

## Proposal

Every role shell carries one operative instruction:

```text
Use the drt skill and act as <role-id>.
```

The shell may retain host-required metadata such as name, description, mode and permissions. Those fields configure the host; they do not restate Morning Star behavior. No shell contains a Boot chain, role reference path, host detection procedure, completion template or duplicated NEVER rules.

The binding has three properties:

1. **Explicit identity.** `<role-id>` is the View for the whole session. `drt` validates it and does not infer a different role from the request.
2. **Single loader.** All behavior comes from the canonical role package selected by `drt`. The shell cannot override capabilities or authorize delegation.
3. **Host portability.** Hosts that understand only text receive the same instruction. Hosts with richer metadata may carry the same identity in metadata, but the resolved role and loader remain identical.

This proposal does **not** add `/drt <role>` as a slash command, rename the direct entry or require structured host agent definitions. It changes the contents of existing role profiles while preserving their public role ids.

### Canonical and generated surfaces

Root `agents/*.md` remains the canonical cross-host subagent shell source. Codex TOML definitions carry the same binding in their existing instruction field. OpenCode primary overlays retain only the direct-entry identity and host permission configuration; their duplicated direct procedure is removed.

Generated `harness-agents/`, bundled package agents and installed copies are produced from these canonical sources. They are never edited independently. The cutover updates every generator and package that publishes agent definitions in the same change.

### Permission metadata

A shell's permission map is a host control, not a capability grant. Denying task delegation in a leaf profile remains valid and does not require loading a dispatch manual into the model. If a host ignores permission metadata, the role identity's anti-recursion rule remains the behavioral boundary; the shell must not imply that tool availability grants delegation.

### Primary versus subagent profiles

PM remains a lead profile and is not bound through `drt`. The pure communication entry `orche` owns its separate profile. Leaf roles, including those invoked directly by a user, use the one-line direct binding.

Where a host has no custom primary-agent overlay, direct use is expressed by loading the `drt` skill and supplying the role binding in the request. No extra host-specific prompt is required.

### Verification

The implementing change must prove:

- Every canonical and generated shell resolves to the same one-line binding and contains no duplicated startup procedure.
- A shell-bound session keeps its named role even when the request resembles another role's work.
- Removing the shell's former instructions does not remove role identity, anti-recursion, permission or evidence behavior.
- Host installation still discovers every existing role id.
- Generated assets match their canonical sources after the normal bundle/build path.
- A before/after measurement reports shell bytes separately from total startup closure.

## Alternatives considered

- **Keep short Boot checklists in each shell.** Rejected: it preserves duplicate owners and makes every shell changeset a routing changeset.
- **Use `/drt <role> <request>` as the primary interface.** Rejected: it changes the entry inventory and conflicts with existing host naming; the user needs thin role profiles, not a new command grammar.
- **Require hosts to parse YAML role manifests in agent definitions.** Rejected: host support is uneven and unnecessary; the manifest belongs to the Morning Star loader, not the host.
- **Generate separate full prompts for each host.** Rejected: it multiplies drift and defeats the shared role package.
- **Delete agent shells and rely only on request text.** Rejected: many hosts discover roles through installed profiles; the shell is the discovery and identity boundary.

## Acceptance criteria

- Every leaf role shell contains one operative direct-role binding and only host-required metadata.
- No canonical or generated shell restates Boot, role loading, host detection, Completion Report or role NEVER rules.
- Explicit shell identity overrides request-shaped role inference.
- PM and `orche` retain their distinct entry identities and are not routed through a leaf binding.
- All existing role ids remain discoverable on every supported host.
- Canonical-to-generated asset checks pass without hand-edited generated copies.
- Shell-size and full startup-closure measurements are reported without conflating them.

## Risks

- **A host may treat the short shell as insufficient instruction.** Installation and startup regressions exercise each host's actual resolution path rather than assuming text profiles are equivalent.
- **Role identity may leak into metadata semantics.** Validation compares the binding with the canonical role inventory and refuses unknown or mismatched ids.
- **Permission behavior differs by host.** Keep host permission configuration where supported and retain the identity-level anti-recursion rule as the portable boundary.
- **One-line shells can hide an accidental dependency on former boilerplate.** Behavioral scenarios run against the new loader, not against source-text assertions alone.
