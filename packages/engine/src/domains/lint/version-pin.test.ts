/**
 * see packages/engine/src/domains/lint/version-pin.ts — scalar version pins in
 * governed prose. Pins the claim classifier: exact pins, caret/tilde ranges,
 * cohort claims, resolved patches and toolchain floors are rejected; a symbolic
 * reference to the machine source, a date, an unrelated numeric, a commit sha
 * and a fenced sample are not; both exemption classes are classified in the same
 * pass and are reported WITH the claim rather than dropped.
 */
import { describe, expect, test } from "bun:test";
import { VERSION_PIN_OBSERVED_ENVIRONMENT_MARKER, scanVersionPins } from "./version-pin.js";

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
});
