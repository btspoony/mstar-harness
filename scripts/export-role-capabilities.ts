/**
 * Export the engine's canonical role capability declarations as the
 * model-readable asset a skill-only `drt` startup can select and check.
 *
 * Source of truth: `packages/engine/src/domains/lint/role-capability-packs.ts`.
 * Run `bun scripts/export-role-capabilities.ts --write` after changing it;
 * `--check` fails when the asset is stale (also asserted by the engine suite).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  CAPABILITY_TRIGGER_FACTS,
  DIRECT_REQUEST_KINDS,
  DIRECT_STARTUP_EXCLUSIONS,
  ROLE_CAPABILITY_DECLARATIONS,
} from "../packages/engine/src/domains/lint/role-capability-packs.ts";

const ASSET = join(import.meta.dir, "..", "skills", "mstar-roles", "references", "capability-declarations.json");

export function renderCapabilityAsset(): string {
  const payload = {
    schemaVersion: 1,
    source: "packages/engine/src/domains/lint/role-capability-packs.ts",
    resolution: {
      skill: "<skillsRoot>/<target>/SKILL.md",
      reference: "<rolesDir>/<target>",
      role: "<rolesDir>/<id>.md",
      chapter: "exact section heading; a trailing (qualifier) or : label is accepted",
    },
    presets: {
      direct: "identity-owned and triggered task-selected targets; lifecycle startup targets excluded",
      none: "triggered role-owned targets only",
      standard: "lead/PM engine use only; direct consumers must refuse it",
    },
    directExclusions: Object.keys(DIRECT_STARTUP_EXCLUSIONS),
    triggers: CAPABILITY_TRIGGER_FACTS,
    requestKinds: DIRECT_REQUEST_KINDS,
    declarations: ROLE_CAPABILITY_DECLARATIONS,
  };
  const declarations = payload.declarations
    .map((row, index) => `    ${JSON.stringify(row)}${index === payload.declarations.length - 1 ? "" : ","}`)
    .join("\n");
  const { declarations: _rows, ...head } = payload;
  const rendered = JSON.stringify(head, null, 2);
  return `${rendered.slice(0, -2)},\n  "declarations": [\n${declarations}\n  ]\n}\n`;
}

if (import.meta.main) {
  const rendered = renderCapabilityAsset();
  if (process.argv.includes("--check")) {
    const current = readFileSync(ASSET, "utf8");
    if (current !== rendered) {
      console.error(`stale capability asset: run bun scripts/export-role-capabilities.ts --write (${ASSET})`);
      process.exit(1);
    }
  } else {
    writeFileSync(ASSET, rendered);
    console.log(`wrote ${ASSET}`);
  }
}
