import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  ARTIFACT_MANIFEST_FILE,
  ArtifactBundleError,
  type ArtifactRefusal,
  type UnpackArtifactBundleResult,
} from "./types.js";
import { comparePaths, isContainedPath, isEexistError, outputConflict } from "./paths.js";
import { loadBundle, verifyLoadedBundle } from "./verify.js";

function causeCodeFor(refusal: ArtifactRefusal): string {
  switch (refusal.code) {
    case "artifact.archive-unsafe":
      return "archive-unsafe";
    case "artifact.symlink-refused":
      return "symlink-refused";
    case "artifact.hardlink-refused":
      return "hardlink-refused";
    case "artifact.path-escape":
      return "path-escape";
    case "artifact.manifest-invalid":
      return "manifest-invalid";
    default:
      return "verify-failed";
  }
}

function writeUnpacked(target: string, data: Buffer): void {
  try {
    writeFileSync(target, data, { flag: "wx" });
  } catch (error) {
    if (isEexistError(error)) {
      throw new ArtifactBundleError(
        "out-exists",
        "refusing to unpack into an existing output: output file already exists",
        "Choose a new output directory or empty the existing directory, then rerun `mstar artifact unpack <bundle> --out <dir>`.",
      );
    }
    throw error;
  }
}

/** Safely unpack a verified directory or .tar.gz bundle into a fresh output directory. */
export function unpackArtifactBundle(bundlePath: string, outDir: string): UnpackArtifactBundleResult {
  const root = resolve(outDir);
  const conflict = outputConflict(root, false);
  if (conflict !== null) {
    throw new ArtifactBundleError(
      "out-exists",
      `refusing to unpack into an existing output: ${conflict}`,
      "Choose a new output directory or empty the existing directory, then rerun `mstar artifact unpack <bundle> --out <dir>`.",
    );
  }
  const load = loadBundle(bundlePath);
  if (!load.ok) {
    throw new ArtifactBundleError(causeCodeFor(load.refusal), load.refusal.message, load.refusal.recovery);
  }
  const verified = verifyLoadedBundle(bundlePath, load.loaded);
  if (!verified.ok) {
    const first = verified.refusals[0]!;
    throw new ArtifactBundleError(causeCodeFor(first), first.message, first.recovery);
  }
  mkdirSync(root, { recursive: true });
  const files: string[] = [];
  for (const path of [...load.loaded.files.keys()].sort(comparePaths)) {
    const target = join(root, ...path.split("/"));
    if (!isContainedPath(root, target)) {
      throw new ArtifactBundleError(
        "path-escape",
        `refusing to write outside the output directory: ${path}`,
        "Repack the bundle so all paths stay inside the bundle root, then rerun `mstar artifact unpack <bundle> --out <dir>`.",
      );
    }
    mkdirSync(dirname(target), { recursive: true });
    writeUnpacked(target, load.loaded.files.get(path)!);
    if (path !== ARTIFACT_MANIFEST_FILE) files.push(target);
  }
  return {
    root,
    manifestPath: join(root, ARTIFACT_MANIFEST_FILE),
    sections: verified.manifest.sections,
    files,
  };
}
