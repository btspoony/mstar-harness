import { SyncError } from "../issue-sync.js";

export type MarkerBundle = { uri: string; sha256: string };
export type MarkerFields = { localId: string; bundle?: MarkerBundle };

const MARKER_PREFIX = "<!-- mstar:issue ";
const MARKER_SUFFIX = " -->";
const SHA256_HEX = /^[0-9a-f]{64}$/;
const HOSTILE_SEQUENCES = ["-->", "<!--"] as const;

function refuseMarkerField(field: string, problem: string): never {
  throw new SyncError(
    "sync.invalid-input",
    "marker field " + JSON.stringify(field) + " " + problem + " and cannot be represented safely in the mstar:issue marker; nothing was written. " +
      "Use a local issue id or bundle path without whitespace, control characters, '-->' or '<!--', then re-run `mstar issue-sync pending`.",
  );
}

function assertMarkerToken(field: string, value: string): string {
  if (value.trim() === "") refuseMarkerField(field, "is empty");
  if (/\s/.test(value)) refuseMarkerField(field, "contains whitespace");
  if (/[\u0000-\u001f\u007f]/.test(value)) refuseMarkerField(field, "contains control characters");
  for (const sequence of HOSTILE_SEQUENCES) {
    if (value.includes(sequence)) refuseMarkerField(field, "contains the reserved delimiter " + JSON.stringify(sequence));
  }
  return value;
}

function assertBundle(bundle: MarkerBundle): MarkerBundle {
  assertMarkerToken("bundle", bundle.uri);
  if (!SHA256_HEX.test(bundle.sha256)) {
    throw new SyncError(
      "sync.invalid-input",
      "marker field \"sha256\" must be a 64-character lowercase hex digest of the bundle bytes; nothing was written. " +
        "Re-run `mstar issue-sync pending --bundle <bundle.tar.gz>` so mstar computes the digest locally.",
    );
  }
  return { uri: bundle.uri, sha256: bundle.sha256 };
}

/** Encode the compact metadata line a native issue body ends with. */
export function encodeMarker(fields: MarkerFields): string {
  const localId = assertMarkerToken("localId", fields.localId);
  if (fields.bundle === undefined) return MARKER_PREFIX + "id=" + localId + MARKER_SUFFIX;
  const bundle = assertBundle(fields.bundle);
  return MARKER_PREFIX + "id=" + localId + " bundle=" + bundle.uri + " sha256=" + bundle.sha256 + MARKER_SUFFIX;
}

/** Decode the marker on the LAST line of a native issue body; null when absent or malformed. */
export function decodeMarker(body: string | null | undefined): MarkerFields | null {
  if (typeof body !== "string") return null;
  const normalized = body.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").replace(/\n+$/, "");
  const at = normalized.lastIndexOf("\n");
  const line = (at === -1 ? normalized : normalized.slice(at + 1)).trim();
  if (!line.startsWith(MARKER_PREFIX) || !line.endsWith(MARKER_SUFFIX)) return null;
  const payload = line.slice(MARKER_PREFIX.length, line.length - MARKER_SUFFIX.length).trim();
  if (payload === "") return null;
  const values: Record<string, string> = {};
  for (const token of payload.split(/\s+/)) {
    const split = token.indexOf("=");
    if (split <= 0) return null;
    const key = token.slice(0, split);
    const value = token.slice(split + 1);
    if (key !== "id" && key !== "bundle" && key !== "sha256") return null;
    if (Object.hasOwn(values, key)) return null;
    values[key] = value;
  }
  const localId = values.id;
  if (localId === undefined) return null;
  try {
    assertMarkerToken("localId", localId);
    if (values.bundle === undefined && values.sha256 === undefined) return { localId };
    if (values.bundle === undefined || values.sha256 === undefined) return null;
    const bundle = assertBundle({ uri: values.bundle, sha256: values.sha256 });
    return { localId, bundle };
  } catch {
    return null;
  }
}
