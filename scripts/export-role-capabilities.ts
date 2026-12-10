/**
 * Export the engine's canonical role capability declarations as the
 * model-readable asset a skill-only `drt` startup can select and check.
 *
 * Source of truth for the declarations:
 * `packages/engine/src/domains/lint/role-capability-inventory.ts`.
 * `role-capability-packs.ts` owns validation and the closure/selection loader.
 * Run `bun scripts/export-role-capabilities.ts --write` after changing the
 * inventory; `--check` fails when the asset is stale (also asserted by the
 * engine suite and CI's `validation:drift`).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  CAPABILITY_ASSET_METADATA,
  ROLE_CAPABILITY_DECLARATIONS,
} from "../packages/engine/src/domains/lint/role-capability-packs.ts";

const ASSET = join(import.meta.dir, "..", "skills", "mstar-roles", "references", "capability-declarations.json");

export function capabilityAssetPayload(): unknown {
  return {
    ...CAPABILITY_ASSET_METADATA,
    declarations: ROLE_CAPABILITY_DECLARATIONS,
  };
}

export function renderCapabilityAsset(): string {
  const payload = capabilityAssetPayload() as {
    declarations: (typeof ROLE_CAPABILITY_DECLARATIONS)[number];
    [key: string]: unknown;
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
    const current: unknown = JSON.parse(readFileSync(ASSET, "utf8"));
    if (!isDeepStrictEqual(current, capabilityAssetPayload())) {
      console.error(`stale capability asset: run bun scripts/export-role-capabilities.ts --write (${ASSET})`);
      process.exit(1);
    }
  } else {
    writeFileSync(ASSET, rendered);
    console.log(`wrote ${ASSET}`);
  }
}
