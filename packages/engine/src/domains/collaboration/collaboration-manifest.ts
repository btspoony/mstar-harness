import { createHash } from "node:crypto";

export type { RemoteMilestone } from "../../kernel/contracts.js";

export function manifestCanonicalText(manifest: object): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export function manifestDigestOf(source: object | string): string {
  return createHash("sha256")
    .update(typeof source === "string" ? source : manifestCanonicalText(source), "utf8")
    .digest("hex");
}
