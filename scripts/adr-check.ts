/**
 * adr-check.ts — the repository's ADR gate: a thin adapter over the engine's
 * `lintAdrTree`, so the product command (`mstar lint <dir> --type adr`) and
 * this CI guard can never drift into two implementations.
 *
 * Contract: `mstar-doc-corpus/references/adr.md` (skill-relative; the text this
 * repository applies). This repository's instance of it — the tree and the
 * gate — is `docs/adr/README.md`. Scope: one walk of `docs/adr/`. This module
 * owns exactly two things the engine does not: where the tree sits in this
 * repository (`docs/adr`) and the `adr.*` failure-code prefix Guard 12 has
 * always printed.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  ADR_BUCKETS as ENGINE_ADR_BUCKETS,
  ADR_CLASSES as ENGINE_ADR_CLASSES,
  VERSION_PIN_BASELINE_PATH,
  lintAdrTree,
  readVersionPinBaseline,
  type AdrBucket,
  type AdrLintFailure,
} from "../packages/engine/src/domains/lint/index.ts";

export const ADR_BUCKETS = ENGINE_ADR_BUCKETS;
export const ADR_CLASSES = ENGINE_ADR_CLASSES;

export type { AdrBucket };

export type AdrFailureCode =
  | "adr.bucket-unknown"
  | "adr.class-unknown"
  | "adr.status-mismatch"
  | "adr.archive-line-missing"
  | "adr.section-missing"
  | "adr.section-banned"
  | "adr.index-forbidden"
  | "adr.name-shape"
  | "adr.implemented-superseded"
  | "adr.fence-unclosed"
  | "adr.version-pin"
  | "adr.version-pin-baseline-stale"
  | "adr.version-pin-baseline-missing-file";

export type AdrFailure = {
  /** Repo-relative path, e.g. `docs/adr/implemented/...`. */
  file: string;
  code: AdrFailureCode;
  message: string;
  recovery: string;
};

export type AdrCheckResult = {
  records: number;
  failures: AdrFailure[];
  /** see scripts/version-pin-baseline.json - rows counted as migration, never failures. */
  migrations: number;
  /** see packages/engine/src/domains/lint/version-pin.ts - exemption notices, reported not dropped. */
  exemptions: number;
};

/** This repository's ADR tree, relative to its root (`docs/adr/README.md`). */
const ADR_ROOT = "docs/adr";

export function checkAdrTree(repoRoot: string): AdrCheckResult {
  const baseline = readVersionPinBaseline(repoRoot);
  const tree = lintAdrTree(join(repoRoot, ADR_ROOT), {
    baseline,
    checkoutRoot: repoRoot,
  });
  const failures: AdrFailure[] = tree.failures.map((failure) => ({
    file: `${ADR_ROOT}/${failure.file}`,
    // see packages/engine/src/domains/lint/lint.ts `AdrLintFailure` - the engine's
    // `lint.<...>` namespace becomes Guard 12's `adr.<code>`, including the stale
    // baseline code, which carries no `lint.adr.` prefix of its own.
    code: guardCode(failure.code),
    message: `${ADR_ROOT}/${failure.message}`,
    recovery: failure.recovery,
  }));
  for (const row of baseline) {
    if (existsSync(join(repoRoot, row.file))) continue;
    failures.push({
      file: VERSION_PIN_BASELINE_PATH,
      code: "adr.version-pin-baseline-missing-file",
      message: `baseline row "${row.claim}" (${row.category}) at line ${row.line} names "${row.file}", which does not exist`,
      recovery: `delete that row from ${VERSION_PIN_BASELINE_PATH} - a deleted document leaves no baseline row behind`,
    });
  }
  return {
    records: tree.records,
    failures,
    migrations: tree.exemptions.filter((notice) => notice.message.startsWith("version-pin-migration")).length,
    exemptions: tree.exemptions.filter((notice) => notice.message.startsWith("version-pin-exempt")).length,
  };
}

/** see packages/engine/src/domains/lint/lint.ts `AdrLintFailure` - the engine code a Guard 12 failure is published under. */
function guardCode(code: AdrLintFailure["code"]): AdrFailureCode {
  if (code === "lint.version-pin-baseline-stale") return "adr.version-pin-baseline-stale";
  return code.replace(/^lint\.adr\./, "adr.") as AdrFailureCode;
}

/** Guard 12 footer fragment: `Guard 12 ADR format N records, M failures` plus
 * the migration and exemption counts, so a run never reads as a clean pass over
 * either the legacy set or an exempt document. */
export function summarizeAdrCheck(result: AdrCheckResult): string {
  const migrated = result.migrations === 0 ? "" : `, ${result.migrations} version-pin migrations`;
  const exempt = result.exemptions === 0 ? "" : `, ${result.exemptions} version-pin exemptions`;
  return `Guard 12 ADR format ${result.records} records, ${result.failures.length} failures${migrated}${exempt}`;
}
