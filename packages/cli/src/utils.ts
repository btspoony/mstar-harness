import cliManifest from "../package.json" with { type: "json" };
import engineManifest from "../../engine/package.json" with { type: "json" };

export { joinWithinRoot, resolveCliPath, resolveProjectRoot } from "@mstar-harness/commands/lazy";

export { readHarnessVersion, readJson, writeJson } from "@mstar-harness/engine/kernel";

export function parseCsv(raw?: string) {
  if (!raw) return undefined;
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function ensureObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

export const reportSurfaceVersions = {
  engine: engineManifest.version,
  cli: cliManifest.version,
  plugin: null,
  host: null,
  platform: `${process.platform}/${process.arch}`,
};

