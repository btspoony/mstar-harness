export const ARTIFACT_SCHEMA_VERSION = "mstar-artifact/1" as const;
export const ARTIFACT_MANIFEST_FILE = "bundle-manifest.json" as const;

export type ArtifactRole = "owner-full" | "blind-verifier";

export type ArtifactSection = "anchor" | "evidence" | "decisions" | "tamperLock";

export const ARTIFACT_SECTIONS: readonly ArtifactSection[] = ["anchor", "evidence", "decisions", "tamperLock"];

export type ArtifactEntry = Readonly<{
  path: string;
  section: ArtifactSection;
  size: number;
  sha256: string;
}>;

export type StrippedEntry = Readonly<{
  path: string;
  section: ArtifactSection;
  reason: string;
}>;

export type ArtifactManifest = Readonly<{
  schemaVersion: typeof ARTIFACT_SCHEMA_VERSION;
  bundleId: string;
  role: ArtifactRole;
  redacted: true;
  createdAt: string;
  sourceRepo: string;
  sourceRef: string;
  sections: Record<ArtifactSection, readonly string[]>;
  entries: readonly ArtifactEntry[];
  strippedEntries: readonly StrippedEntry[];
}>;

export type PackArtifactBundleOptions = Readonly<{
  out: string;
  role: ArtifactRole;
  sources: Readonly<{
    anchor?: string;
    evidence?: readonly string[];
    decisions?: readonly string[];
    tamperLock?: readonly string[];
  }>;
  sourceRepo?: string;
  sourceRef?: string;
  now?: string;
}>;

export type PackArtifactBundleResult = Readonly<{
  bundlePath: string;
  manifestPath: string;
  archive: boolean;
  manifest: ArtifactManifest;
}>;

export type ArtifactRefusalCode =
  | "artifact.manifest-invalid"
  | "artifact.hash-mismatch"
  | "artifact.size-mismatch"
  | "artifact.unlisted-file"
  | "artifact.symlink-refused"
  | "artifact.hardlink-refused"
  | "artifact.path-escape"
  | "artifact.blind-contaminated"
  | "artifact.archive-unsafe";

export type ArtifactRefusal = Readonly<{
  code: ArtifactRefusalCode;
  path?: string;
  message: string;
  recovery: string;
}>;

export type VerifyArtifactBundleResult =
  | Readonly<{ ok: true; bundlePath: string; manifest: ArtifactManifest }>
  | Readonly<{ ok: false; bundlePath: string; refusals: readonly ArtifactRefusal[] }>;

export type UnpackArtifactBundleResult = Readonly<{
  root: string;
  manifestPath: string;
  sections: Record<ArtifactSection, readonly string[]>;
  files: readonly string[];
}>;

export class ArtifactBundleError extends Error {
  readonly code: string;
  readonly causeCode: string;
  readonly recovery: string;

  constructor(causeCode: string, message: string, recovery: string, code = "artifact.bundle-refused") {
    super(message);
    this.name = "ArtifactBundleError";
    this.code = code;
    this.causeCode = causeCode;
    this.recovery = recovery;
  }
}
