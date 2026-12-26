import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ArtifactBundleError,
  unpackArtifactBundle,
  verifyArtifactBundle,
  type ArtifactManifest,
} from "@mstar-harness/engine/artifact";
import { readDashboardView } from "@mstar-harness/engine/application";
import type { ViewRoots } from "@mstar-harness/engine/view";

export type FrameAncestorsResult =
  | { ok: true; value: string }
  | { ok: false; message: string; recovery: string };

const FRAME_ANCESTORS_RECOVERY =
  "Run mstar view serve --frame-ancestors 'self' or a comma-separated list of explicit http(s) origins such as https://app.example.com, then restart the listener.";
const ORIGIN_PATTERN =
  /^https?:\/\/(?:\[[0-9a-fA-F:]+\]|[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*)(?::(\d{1,5}))?$/;
const BUNDLE_REPACK_RECOVERY =
  "Run mstar artifact verify <bundle> to inspect the bundle refusal, repack it with mstar artifact pack --out <bundle>, then rerun mstar view serve --bundle <path>.";

function refuseFrameAncestors(message: string): FrameAncestorsResult {
  return { ok: false, message, recovery: FRAME_ANCESTORS_RECOVERY };
}

/**
 * Parse a comma-separated CSP frame-ancestors allowlist. Only 'self' and explicit
 * http(s) origins without path, query, or wildcard are accepted; duplicates collapse
 * while preserving first-seen order.
 */
export function parseFrameAncestors(raw: string): FrameAncestorsResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return refuseFrameAncestors("frame-ancestors allowlist is empty");
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const token = part.trim();
    if (token.length === 0) return refuseFrameAncestors("frame-ancestors allowlist contains an empty entry");
    if (token !== "'self'") {
      if (token === "*") {
        return refuseFrameAncestors("frame-ancestors wildcard '*' is not allowed; name explicit origins");
      }
      if (token.startsWith("'")) {
        return refuseFrameAncestors(
          `frame-ancestors keyword ${JSON.stringify(token)} is not allowed; only 'self' and explicit http(s) origins are accepted`,
        );
      }
      const match = ORIGIN_PATTERN.exec(token);
      const port = match?.[1];
      if (match === null || (port !== undefined && (Number(port) < 1 || Number(port) > 65535))) {
        return refuseFrameAncestors(
          `frame-ancestors entry ${JSON.stringify(token)} must be an explicit http(s) origin without path, query, or wildcard`,
        );
      }
    }
    if (!seen.has(token)) {
      seen.add(token);
      tokens.push(token);
    }
  }
  return { ok: true, value: tokens.join(" ") };
}

export type OpenedArtifactBundle = {
  roots: ViewRoots;
  manifest: ArtifactManifest;
  cleanup(): void;
};

function bundleRefusalError(message: string, causeCode: string, recovery: string): Error {
  return Object.assign(new Error(message), {
    name: "ViewBundleRefusalError",
    code: "view.bundle-refused",
    status: 400,
    causeCode,
    details: { causeCode },
    recovery,
  });
}

function bundleDirName(bundleId: string): string {
  const sanitized = bundleId.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^\.+/, "").slice(0, 64);
  return sanitized.length > 0 && sanitized !== "." && sanitized !== ".." ? sanitized : "bundle";
}

/**
 * Verify an artifact bundle fail-closed, then unpack it into a private temporary
 * directory exposed as view roots. The caller owns `cleanup()` and must call it on
 * server close or startup failure.
 */
export function openArtifactBundle(bundlePath: string): OpenedArtifactBundle {
  const verified = verifyArtifactBundle(bundlePath);
  if (!verified.ok) {
    const first = verified.refusals[0];
    const message = first?.message ?? "artifact bundle verification failed";
    const recovery = first?.recovery ?? BUNDLE_REPACK_RECOVERY;
    const causeCode = first?.code ?? "artifact.manifest-invalid";
    throw bundleRefusalError(message, causeCode, recovery);
  }
  const tempRoot = mkdtempSync(join(tmpdir(), "mstar-view-bundle-"));
  const cleanup = (): void => {
    rmSync(tempRoot, { recursive: true, force: true });
  };
  try {
    const roots: ViewRoots = {
      notes: join(tempRoot, "notes"),
      iterations: join(tempRoot, "iterations"),
      evidence: join(tempRoot, "evidence"),
    };
    mkdirSync(roots.notes, { recursive: true });
    mkdirSync(roots.iterations, { recursive: true });
    mkdirSync(roots.evidence, { recursive: true });
    unpackArtifactBundle(bundlePath, join(roots.evidence, bundleDirName(verified.manifest.bundleId)));
    return { roots, manifest: verified.manifest, cleanup };
  } catch (error) {
    cleanup();
    if (error instanceof ArtifactBundleError) {
      throw bundleRefusalError(error.message, error.causeCode, error.recovery);
    }
    throw error;
  }
}

/**
 * Report whether the collaboration store can serve a read without creating or
 * writing store files. Any refusal or error degrades to unavailable.
 */
export async function probeCollaboration(harnessDir: string): Promise<boolean> {
  try {
    await readDashboardView({ context: { harnessDir }, view: "milestones" });
    return true;
  } catch {
    return false;
  }
}
