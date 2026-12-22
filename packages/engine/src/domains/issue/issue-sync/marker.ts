import { SyncError } from "../issue-sync.js";

/** The three fields the marker carries. `author` is `"Name <email>"` as git reports it. */
export type MarkerFields = { repo: string; localId: string; author: string };

const MARKER_PATTERN = /<!--\s*mstar-sync:\s*([^\n]*?)\s*-->/g;
const HOSTILE_MARKER_SEQUENCES = ["-->", ";", "="] as const;

function assertMarkerField(name: keyof MarkerFields, value: string): void {
  const forbidden = HOSTILE_MARKER_SEQUENCES.find((seq) => value.includes(seq));
  if (forbidden === undefined) return;
  const recovery =
    name === "author"
      ? "Remove " + JSON.stringify(forbidden) + " from git config user.name / user.email (for example `git config user.name \"Your Name\"` and `git config user.email \"you@example.com\"`), then re-run `mstar issue-sync pending`."
      : name === "repo"
        ? "Remove " + JSON.stringify(forbidden) + " from `[linear] repo` in .mstarc or the `origin` remote URL, then re-run `mstar issue-sync pending`."
        : "Use a local issue id without " + JSON.stringify(forbidden) + ", then re-run `mstar issue-sync pending`.";
  throw new SyncError(
    "sync.invalid-input",
    "marker field " + JSON.stringify(name) + " contains reserved delimiter " + JSON.stringify(forbidden) +
      ", which cannot be represented safely in the frozen mstar-sync marker format; nothing was written. " + recovery,
  );
}

/**
 * The marker a payload description ends with.
 *
 * Refuses `-->`, `;`, and `=` in any field with `sync.invalid-input` and a
 * field-specific recovery so the frozen wire format cannot be truncated or
 * mis-split on decode.
 */
export function encodeMarker(fields: MarkerFields): string {
  assertMarkerField("repo", fields.repo);
  assertMarkerField("localId", fields.localId);
  assertMarkerField("author", fields.author);
  return "<!-- mstar-sync: repo=" + fields.repo + "; local=" + fields.localId + "; author=" + fields.author + " -->";
}

/**
 * The marker one description carries, or null when it carries none.
 *
 * A marker without `repo` or `local` is not a marker of this format: the
 * deleted code's `workspace/team/storeId/localId` payload decodes to null, which
 * is what makes a record pushed by that code `unmanaged` rather than silently
 * associated with the wrong issue.
 */
export function decodeMarker(description: string | null | undefined): MarkerFields | null {
  const raw = lastMarkerPayload(description);
  if (raw === null) return null;
  const fields: Record<string, string> = {};
  for (const part of raw.split(";")) {
    const at = part.indexOf("=");
    if (at === -1) continue;
    fields[part.slice(0, at).trim().toLowerCase()] = part.slice(at + 1).trim();
  }
  const repo = fields.repo ?? "";
  const localId = fields.local ?? "";
  if (repo === "" || localId === "") return null;
  return { repo, localId, author: fields.author ?? "" };
}

/** see docs/adr/implemented/architecture/2026-11-19-host-owned-linear-io.md - The payload of the LAST marker in the text, or null when it carries none. */
function lastMarkerPayload(description: string | null | undefined): string | null {
  if (typeof description !== "string") return null;
  let last: string | null = null;
  for (const match of description.matchAll(MARKER_PATTERN)) {
    last = match[1]!.trim();
  }
  return last;
}
