# ADR: Offline immutable portable artifact bundles with mechanical blind-verifier stripping

Status: implemented — `mstar artifact pack|verify|unpack` and `@mstar-harness/engine/artifact` are the standing offline handoff contract for anchor bundles, evidence, owner decisions and tamper locks.
Date: 2026-12-27
Scope: engine artifact domain, `artifact` command family, MCP tool profile boundary, refusal recovery registration

## Problem

Cloud Sandbox sessions and cross-session handoffs lose local evidence such as `.mstar/evidence/`, leaving the Owner or an independent verifier without the anchor bundle, prototypes, owner decisions and tamper-lock snapshot that a review depends on. Copying directories by hand provides no immutability, no per-file integrity check and no protection against leaking secrets into a shared package.

A blind verifier additionally needs a package that mechanically excludes diffs, patches, source files and QC or acceptance conclusions. Relying on a human to remove those files before handoff makes contamination a silent risk, and a package that opens `store.db` or reaches the network would reintroduce execution-state and environment dependencies into review.

The runtime MCP surface must also stay unchanged: artifact commands are maintenance operations, not part of the default executing tool inventory.

## Decision

The engine ships the `@mstar-harness/engine/artifact` domain (`packages/engine/src/domains/artifact/`) with `packArtifactBundle`, `verifyArtifactBundle` and `unpackArtifactBundle`. A bundle is either a directory or a `.tar.gz` archive carrying `bundle-manifest.json` with schema `mstar-artifact/1`, a `bundleId`, `role` (`owner-full` or `blind-verifier`), `redacted: true`, `createdAt`, `sourceRepo`, `sourceRef`, sorted `sections`, `entries[]` (path, section, size, SHA-256) and `strippedEntries[]` (path, section, reason). Packing requires at least one input source, refuses an existing archive or non-empty output directory, symlinks, hardlinks, non-regular entries and escaping paths, writes text files through the kernel `redactSecrets` redaction and stores binary files unchanged. Archive handling uses a pure TypeScript ustar writer/parser with Node built-in gzip, so no third-party dependency or external `tar` process is added.

`verify` is fail-closed and returns structured refusals with code, path, message and actionable recovery: `artifact.manifest-invalid`, `artifact.hash-mismatch`, `artifact.size-mismatch`, `artifact.unlisted-file`, `artifact.symlink-refused`, `artifact.hardlink-refused`, `artifact.path-escape`, `artifact.blind-contaminated` and `artifact.archive-unsafe`. `unpack` refuses tar-slip, symlink and escaping entries, never overwrites a non-empty output directory, and returns structured `{ root, manifestPath, sections, files }` paths for later consumers.

`--role blind-verifier` applies one mechanical rule set: basenames matching `*.diff`, `*.patch`, `qc-*.md`, `pm-acceptance.md`, `task-*-report.md`, `task-*-review.md`, and source extensions from the fixed source-file set are excluded from `entries[]` and from the package, and recorded in `strippedEntries[]`. `verify` re-applies the same rule to a `blind-verifier` bundle and refuses any stripped entry or unlisted stripped file as `artifact.blind-contaminated`.

The command layer exposes `artifact.pack`, `artifact.verify` and `artifact.unpack` in `packages/commands/src/families/artifact.ts`, registered in the canonical catalogue, owning skill `mstar-artifacts`, gate registry (pack and unpack as file writers, verify as a read), navigation coverage and the `artifact.bundle-refused` refusal-recovery guard. The family is published only on the maintenance MCP profile: the default runtime profile withholds `mstar_artifact`, its runtime published projection stays byte-identical to the projection with `artifact.*` filtered out, `mstar schema --family artifact` lists the members with `profile: "full"`, and `mstar mcp --profile full` publishes `mstar_artifact`. Packing, verification and unpacking perform zero `store.db` access and zero network I/O.

## Alternatives considered

- **Directory-only bundles.** A directory is easy to inspect, but copying it across sandboxes or artifacts stores loses the single-file handoff shape and invites partial copies. Supporting both directory and `.tar.gz` output keeps local inspection while giving cross-session handoff one immutable file; the manifest and verification path are identical for both.
- **Human or convention-based blind filtering.** Asking the packer to remember which files are unsafe for a blind verifier makes contamination depend on discipline and cannot be checked after the fact. A fixed mechanical rule plus recorded `strippedEntries[]` and verify-time contamination refusal makes the guarantee testable; the cost is that unusual source-like files must be named explicitly if the rule set changes.
- **Publish `mstar_artifact` on the runtime MCP profile.** The default runtime surface is the executing unit inventory and must keep a zero-byte schema delta for this maintenance feature. CLI access, `schema --family artifact` discovery and `mstar mcp --profile full` cover maintenance callers without widening the runtime tool set.
- **Store bundle metadata in `store.db` or transfer over the network.** A store-backed registry or built-in transport would tie handoff to an initialized store, credentials and network policy, and would not work in a bare sandbox. A self-contained manifest and file-based bundle keep the contract portable; transport stays an explicit operator or host step.
- **Invoke the external `tar` binary or add an archive dependency.** An external process makes behavior depend on the host image, and a new dependency expands the supply chain for a small format. The pure ustar implementation with `node:zlib` keeps the domain limited to Node built-ins and kernel imports.

## Consequences

- Bundles are immutable by construction: packing refuses an existing archive or non-empty output directory, and verification detects any byte change, size change, unlisted file, symlink, hardlink, non-regular entry or manifest path escape. Repair means repacking or restoring the original, not editing a bundle in place.
- A `blind-verifier` bundle intentionally omits diffs, patches, source files and QC conclusions, so a verifier cannot reconstruct implementation diffs from it. Callers that need that material hand off an `owner-full` bundle to an authorized reviewer instead.
- Redaction uses the kernel `redactSecrets` patterns and records `redacted: true`; it reduces accidental secret exposure but cannot guarantee detection of every secret format. Operators still review what they place in inputs.
- The archive format is a regular-file ustar gzip stream with no symlink or hardlink entries; future format extensions must preserve the fail-closed archive and path rules.
- Runtime MCP tool publication and its schema remain unchanged, while maintenance callers must know about `mstar mcp --profile full`; `schema --family artifact` and the profile refusal name that recovery.
- The artifact domain depends only on the kernel and Node built-ins, keeping it usable from CLI and future bundle consumers without pulling in execution-store or network modules.
