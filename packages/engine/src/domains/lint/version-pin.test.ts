/**
 * see packages/engine/src/domains/lint/version-pin.ts — scalar version pins in
 * governed prose. Pins the claim classifier: exact pins, caret/tilde ranges,
 * cohort claims, resolved patches and toolchain floors are rejected; a symbolic
 * reference to the machine source, a date, an unrelated numeric, a commit sha
 * and a fenced sample are not; both exemption classes are classified in the same
 * pass and are reported WITH the claim rather than dropped.
 */
import { describe, expect, test } from "bun:test";
import { VERSION_PIN_OBSERVED_ENVIRONMENT_MARKER, isLegacyVersionPin, scanVersionPins, versionPinRepoPath } from "./version-pin.js";

const claims = (text: string, context?: Parameters<typeof scanVersionPins>[1]) =>
  scanVersionPins(text, context).map((finding) => [finding.claim, finding.category]);

describe("version-pin scanner", () => {
  test("an exact dependency pin is an exact-pin claim with its line", () => {
    const findings = scanVersionPins("# ADR\n\nWe hold `nsh-core = \"0.8\"` today.\n");
    expect(findings.map(({ line, claim, category }) => ({ line, claim, category }))).toEqual([
      { line: 3, claim: 'nsh-core = "0.8"', category: "exact-pin" },
    ]);
    expect(findings[0]!.preferredSource).toContain("nsh-core");
  });

  test("a registry-style pin and a quoted JSON pair are exact pins", () => {
    expect(claims("Bumped to bun@1.4.0.")).toEqual([["bun@1.4.0", "exact-pin"]]);
    expect(claims('The row is `"cordis": "^4.2.0"`.')).toEqual([['"cordis": "^4.2.0"', "range"]]);
  });

  test("caret and tilde ranges are range claims", () => {
    expect(claims("The peer is `^0.3.0-rc.1`.")).toEqual([["^0.3.0-rc.1", "range"]]);
    expect(claims("Pinned at `~4.2.0` in the manifest.")).toEqual([["~4.2.0", "range"]]);
    expect(claims('"@scope/pkg": "~2.1"')).toEqual([['"@scope/pkg": "~2.1"', "range"]]);
  });

  test("a cohort claim names a release line", () => {
    expect(claims("Cohort `4.x` is the last line.")).toEqual([["4.x", "cohort"]]);
    expect(claims("Peers resolve as 6.0.* here.")).toEqual([["6.0.*", "cohort"]]);
  });

  test("a toolchain floor points at the engines block", () => {
    const findings = scanVersionPins("Runtime needs Node >=24.18.0 to start.");
    expect(findings.map(({ claim, category }) => [claim, category])).toEqual([["Node >=24.18.0", "toolchain-floor"]]);
    expect(findings[0]!.preferredSource).toBe("package.json#engines");
  });

  // see scripts/version-pin-baseline.json — the recovery must name the file that
  // actually owns the value, so a non-JS floor never points at package.json.
  test("each non-JS toolchain names its own manifest", () => {
    expect([
      scanVersionPins("Build with cargo 1.75.0.")[0]!.preferredSource,
      scanVersionPins("Requires go 1.21.0 to compile.")[0]!.preferredSource,
      scanVersionPins("Uses python 3.11.2 in the image.")[0]!.preferredSource,
      scanVersionPins("Pinned to bun 1.2.17 here.")[0]!.preferredSource,
    ]).toEqual([
      "rust-toolchain.toml (or Cargo.toml#rust-version)",
      "go.mod",
      "pyproject.toml",
      "package.json#engines",
    ]);
  });

  // see packages/engine/src/domains/lint/version-pin.ts `isNonClaimContext` — a
  // digit run that names a section, a standard, a numbered heading or the
  // document's own schema version is a number, not a copied dependency version.
  test("section and clause references are not claims", () => {
    for (const text of [
      "See `mstar-iteration` Phase 1 \u00a71.2.5;",
      "Compass shape is `\u00a7 3.0.5` in the contract.",
      "The framing rules are in RFC 9110 \u00a710.1.5.",
    ]) {
      expect([text, claims(text)]).toEqual([text, []]);
    }
  });

  test("a standard's own designation is not a claim, and a lowercase word is", () => {
    // see packages/engine/src/domains/lint/version-pin.ts - dotted designations exercise the exclusion itself.
    expect(claims("Contrast must meet WCAG 2.x relative-luminance ratio.")).toEqual([]);
    expect(claims("Link rates follow IEEE 802.11.x at 5 GHz.")).toEqual([]);
    // see packages/engine/src/domains/lint/version-pin.ts - `ISO 8601` matches no rule, so it proves nothing.
    expect(claims("Dates follow ISO 8601 ordering.")).toEqual([]);
    // see skills/mstar-doc-corpus/SKILL.md - a lowercase word is prose, not a standard code.
    expect(claims("Applies to en 4.x builds.")).toEqual([["4.x", "cohort"]]);
    expect(claims("The ISO 9001 4.x audit ran.")).toEqual([["4.x", "cohort"]]);
  });

  test("only a bare section number in a heading's leading position is excluded", () => {
    expect(claims("## 1.5.5 Artifact boundaries")).toEqual([]);
    expect(claims("### 3.0.5 Compass shape normalization")).toEqual([]);
    // see packages/engine/src/domains/lint/version-pin.ts - any other heading-leading span is a real claim.
    expect(claims("## 4.x migration")).toEqual([["4.x", "cohort"]]);
    expect(claims("## v2.0.5 changes")).toEqual([["v2.0.5", "resolved-patch"]]);
    expect(claims('## nsh-core = "0.8"')).toEqual([['nsh-core = "0.8"', "exact-pin"]]);
    expect(claims("## Node >=24.18.0 migration")).toEqual([["Node >=24.18.0", "toolchain-floor"]]);
    expect(claims("## ^4.2.0 upgrade")).toEqual([["^4.2.0", "range"]]);
    // see packages/engine/src/domains/lint/version-pin.ts - only the heading's leading number is excluded.
    expect(claims("## Bumped to 4.2.0 today")).toEqual([["4.2.0", "resolved-patch"]]);
    // see packages/engine/src/domains/lint/version-pin.ts - a body line's leading `d.d.d` stays a claim.
    expect(claims("1.5.5 Artifact boundaries")).toEqual([["1.5.5", "resolved-patch"]]);
  });

  test("only a real frontmatter declaration is the document's own schema version", () => {
    expect(claims("---\nversion: 1.0.0\nname: x\n---\nbody")).toEqual([]);
    expect(claims("---\nversion: 0.1.0\n---")).toEqual([]);
    // see packages/engine/src/domains/lint/version-pin.ts - prose saying "version:" is a dependency claim.
    expect(claims("Supported Node version: 24.18.0")).toEqual([["24.18.0", "resolved-patch"]]);
    expect(claims('nsh-core version = "0.8"')).toEqual([['version = "0.8"', "exact-pin"]]);
    expect(claims("Dependency version: ^4.2.0")).toEqual([["^4.2.0", "range"]]);
    expect(claims("| version | Node >=24.18.0 |")).toEqual([["Node >=24.18.0", "toolchain-floor"]]);
    // see packages/engine/src/domains/lint/version-pin.ts - a `version:` line outside the leading block is prose.
    expect(claims("---\nname: x\n---\nthen\nversion: 2.0.0")).toEqual([["2.0.0", "resolved-patch"]]);
  });

  test("several claims on one line are reported in position order", () => {
    // see packages/engine/src/domains/lint/version-pin.ts - `zod` sorts after `@scope`, so only column order passes.
    expect(scanVersionPins("`zod@1.0.0` then `@scope/pkg@2.0.0`.").map(({ claim }) => claim))
      .toEqual(["zod@1.0.0", "@scope/pkg@2.0.0"]);
    expect(scanVersionPins("`zod@1.0.0` then `^4.2.0`.").map(({ claim }) => claim))
      .toEqual(["zod@1.0.0", "^4.2.0"]);
  });

  test("a bare resolved patch version is reported", () => {
    expect(claims("Shipped as v2.0.5 yesterday.")).toEqual([["v2.0.5", "resolved-patch"]]);
    expect(claims("Fixed in 2.0.5.")).toEqual([["2.0.5", "resolved-patch"]]);
  });

  test("a symbolic machine-source reference is not a claim", () => {
    expect(scanVersionPins("The exact range lives in `package.json`; `bun.lock` resolves it.")).toEqual([]);
    expect(scanVersionPins("See `Cargo.toml#rust-version` and the `llm-fallbacks` manifest field.")).toEqual([]);
  });

  test("dates, commit shas, counts, model ids and durations are not claims", () => {
    for (const text of [
      "Measured on 2026-12-14 with 768 pass / 0 fail.",
      "Baseline commit 407a34c7d9ad46f2043affd2d1efa126ea12a56c.",
      "1,200,000 ms timeout and 13 dev cases.",
      "Model gpt-6.2-sol at high effort.",
      "The store uses native node:sqlite.",
      "Iteration iter-20261214-ga-closure closed 4 items.",
    ]) {
      expect([text, scanVersionPins(text)]).toEqual([text, []]);
    }
  });

  test("a fenced sample is example text; inline code is still a claim", () => {
    const fenced = ["```toml", 'nsh-core = "0.8"', "```", ""].join("\n");
    expect(scanVersionPins(fenced)).toEqual([]);
    expect(claims("Inline `bun@1.4.0` still counts.")).toEqual([["bun@1.4.0", "exact-pin"]]);
  });

  test("an archived ADR path classifies every claim as archived-adr", () => {
    const findings = scanVersionPins('nsh-core = "0.8"\n', { path: "docs/adr/archived/architecture/2026-01-01-x.md" });
    expect(findings.map(({ exemption }) => exemption)).toEqual(["archived-adr"]);
    expect(scanVersionPins('nsh-core = "0.8"\n', { path: "docs/adr/implemented/architecture/2026-01-01-x.md" })[0]!.exemption).toBe("none");
    expect(scanVersionPins('nsh-core = "0.8"\n', { archivedAdr: true })[0]!.exemption).toBe("archived-adr");
  });

  test("the frozen marker classifies the document as observed-environment", () => {
    const text = `${VERSION_PIN_OBSERVED_ENVIRONMENT_MARKER}\n\n| Host | codex-cli 0.172.0 |\n`;
    const findings = scanVersionPins(text, { path: "docs/specs/tooling/model-cohort-evidence.md" });
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every(({ exemption }) => exemption === "observed-environment")).toBe(true);
    expect(scanVersionPins("| Host | codex-cli 0.172.0 |\n")[0]!.exemption).toBe("none");
  });

  // see scripts/version-pin-baseline.json — the legacy set is explicit, so a
  // matching claim is a reported migration and every other claim is new.
  test("a baseline row marks its claim legacy and leaves a new pin failing", () => {
    const baseline = [{ file: "docs/specs/architecture/store.md", line: 40, claim: "5.1.0", category: "resolved-patch" as const }];
    const text = "Version 5.1.0 shipped.\nThen 6.0.1 followed.\n";
    const findings = scanVersionPins(text, { path: "docs/specs/architecture/store.md", baseline });
    expect(findings.map(({ claim, legacy }) => [claim, legacy])).toEqual([["5.1.0", true], ["6.0.1", false]]);
  });

  test("the baseline matches on claim and category, never on line number", () => {
    const baseline = [{ file: "docs/specs/architecture/store.md", line: 40, claim: "5.1.0", category: "resolved-patch" as const }];
    // see scripts/version-pin-baseline.json - a moved sentence keeps its status.
    const moved = scanVersionPins("intro\n\nVersion 5.1.0 shipped.\n", { path: "docs/specs/architecture/store.md", baseline });
    expect(moved[0]).toMatchObject({ claim: "5.1.0", line: 3, legacy: true });
    // see scripts/version-pin-baseline.json - an edited claim is no longer covered.
    const changed = scanVersionPins("Version 5.2.0 shipped.\n", { path: "docs/specs/architecture/store.md", baseline });
    expect(changed[0]!.legacy).toBe(false);
    // see scripts/version-pin-baseline.json - a row names one file, not a pattern.
    const elsewhere = scanVersionPins("Version 5.1.0 shipped.\n", { path: "docs/specs/architecture/other.md", baseline });
    expect(elsewhere[0]!.legacy).toBe(false);
    // see scripts/version-pin-baseline.json - the category is part of the identity.
    expect(isLegacyVersionPin("docs/specs/architecture/store.md", { ...moved[0]!, category: "range" }, baseline)).toBe(false);
  });

  test("a tree-relative or absolute spelling resolves to the baseline's repo-relative row", () => {
    expect(versionPinRepoPath("/repo", "/repo/docs/specs/x.md")).toBe("docs/specs/x.md");
    expect(versionPinRepoPath(undefined, "docs\\specs\\x.md")).toBe("docs/specs/x.md");
    // see packages/engine/src/domains/lint/version-pin.ts - an outside path keeps its own spelling.
    expect(versionPinRepoPath("/repo", "/elsewhere/x.md")).toBe("/elsewhere/x.md");
  });

  test("an exemption wins over the baseline, so an archived claim is never also migratable", () => {
    const baseline = [{ file: "docs/adr/archived/architecture/2026-01-01-x.md", line: 3, claim: 'nsh-core = "0.8"', category: "exact-pin" as const }];
    const findings = scanVersionPins('nsh-core = "0.8"\n', { path: "docs/adr/archived/architecture/2026-01-01-x.md", baseline });
    expect(findings[0]).toMatchObject({ exemption: "archived-adr", legacy: false });
  });
});
