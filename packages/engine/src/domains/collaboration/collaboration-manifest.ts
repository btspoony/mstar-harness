import { createHash } from "node:crypto";

export type RemoteMilestone = Readonly<{
  milestoneId: string;
  name: string;
  effortSessions: number | null;
  status: "planned" | "active" | "delivered" | "dropped";
  ordinal: number;
  revision: number;
  createdAt: string;
  updatedAt: string;
}>;

export function manifestCanonicalText(manifest: object): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export function manifestDigestOf(source: object | string): string {
  return createHash("sha256")
    .update(typeof source === "string" ? source : manifestCanonicalText(source), "utf8")
    .digest("hex");
}
