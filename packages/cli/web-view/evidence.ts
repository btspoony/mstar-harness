type CaptureLike = { checkpoint: string; scenario: string; relPath: string; attempt?: string };

type ParsedEvidenceCapture = {
  checkpoint: string;
  scenario: string;
  attempt?: string;
};

export type PairedCaptures<C extends CaptureLike> = {
  scenario: string;
  prototype: C | null;
  prototypeAttempts: C[];
  base: C | null;
  baseAttempts: C[];
  checkpoints: Array<{ checkpoint: string; capture: C | null; attempts: C[] }>;
};

const WRAPPER_DIR = /^(?:captures|screenshots)$/i;
const ATTEMPT_ID_DIR = /^att-[a-z0-9][a-z0-9._-]*$/i;
const BASE_ATTEMPT_DIR = /^base-[a-z0-9][a-z0-9._-]*$/i;
const PROTO_ATTEMPT_DIR = /^proto(?:type)?-[a-z0-9][a-z0-9._-]*$/i;
const CP_ATTEMPT_DIR = /^cp[-_]?(\d+)-[a-z0-9][a-z0-9._-]*$/i;

function normalizeCheckpoint(raw: string): string | null {
  if (/^base$/i.test(raw)) return "Base";
  if (/^(?:prototype|proto)$/i.test(raw)) return "Prototype";
  const match = /^cp[-_]?(\d+)$/i.exec(raw);
  return match ? `CP${match[1]}` : null;
}

/** Parse a bundle-relative capture path into normalized checkpoint, scenario, and optional attempt. */
export function parseEvidenceCapturePath(bundleRelPath: string): ParsedEvidenceCapture | null {
  const rawParts = bundleRelPath.replace(/\\/g, "/");
  if (rawParts.endsWith("/")) return null;
  const parts = rawParts.split("/").filter(Boolean);
  if (parts.length === 0 || parts.some((segment) => segment === "." || segment === "..")) {
    return null;
  }
  const filename = parts.pop() ?? "";
  const stem = filename.replace(/\.[^.]+$/, "");

  let checkpoint: string | null = null;
  let attempt: string | undefined;
  let inWrapper = false;
  const rest: string[] = [];

  for (let i = 0; i < parts.length; i += 1) {
    const segment = parts[i]!;
    if (WRAPPER_DIR.test(segment)) {
      inWrapper = true;
      continue;
    }
    const directCp = normalizeCheckpoint(segment);
    if (directCp) {
      if (checkpoint === null) checkpoint = directCp;
      continue;
    }
    if (!inWrapper && attempt === undefined) {
      const nextSegment = parts[i + 1];
      if (checkpoint !== null && nextSegment !== undefined && WRAPPER_DIR.test(nextSegment)) {
        attempt = segment;
        continue;
      }
      if (ATTEMPT_ID_DIR.test(segment)) {
        attempt = segment;
        continue;
      }
      if (BASE_ATTEMPT_DIR.test(segment) && (checkpoint === null || checkpoint === "Base")) {
        checkpoint = "Base";
        attempt = segment;
        continue;
      }
      if (PROTO_ATTEMPT_DIR.test(segment) && (checkpoint === null || checkpoint === "Prototype")) {
        checkpoint = "Prototype";
        attempt = segment;
        continue;
      }
      const cpAttempt = CP_ATTEMPT_DIR.exec(segment);
      if (cpAttempt) {
        const parsedCp = `CP${cpAttempt[1]}`;
        if (checkpoint === null || checkpoint === parsedCp) {
          checkpoint = parsedCp;
          attempt = segment;
          continue;
        }
      }
    }
    rest.push(segment);
  }

  if (checkpoint !== null) {
    if (stem && !normalizeCheckpoint(stem)) rest.push(stem);
    return {
      checkpoint,
      scenario: rest.join("/") || "default",
      ...(attempt !== undefined ? { attempt } : {}),
    };
  }

  const stemCp = normalizeCheckpoint(stem);
  if (stemCp) {
    return {
      checkpoint: stemCp,
      scenario: rest.join("/") || "default",
      ...(attempt !== undefined ? { attempt } : {}),
    };
  }

  const prefixed = /^(base|prototype|proto|cp[-_]?\d+)[-_](.+)$/i.exec(stem);
  if (prefixed) {
    const cp = normalizeCheckpoint(prefixed[1]!);
    if (cp) {
      return {
        checkpoint: cp,
        scenario: [...rest, prefixed[2]!].join("/"),
        ...(attempt !== undefined ? { attempt } : {}),
      };
    }
  }

  return null;
}

function sortAttempts<C extends CaptureLike>(items: readonly C[]): C[] {
  return [...items].sort((a, b) => {
    const byAttempt = (a.attempt ?? "").localeCompare(b.attempt ?? "", "en", { numeric: true });
    if (byAttempt !== 0) return byAttempt;
    return a.relPath.localeCompare(b.relPath, "en", { numeric: true });
  });
}

function isAttemptMap(
  value: Readonly<Record<string, string>> | ReadonlyMap<string, string>,
): value is ReadonlyMap<string, string> {
  return value instanceof Map;
}

function lookupSelectedAttempt(
  selectedAttempts: Readonly<Record<string, string>> | ReadonlyMap<string, string> | undefined,
  checkpointKey: string,
): string | undefined {
  if (!selectedAttempts) return undefined;
  return isAttemptMap(selectedAttempts)
    ? selectedAttempts.get(checkpointKey)
    : Object.hasOwn(selectedAttempts, checkpointKey)
      ? selectedAttempts[checkpointKey]
      : undefined;
}

/** Return the stable selection key for an attempt or historical capture without an attempt name. */
export function captureAttemptKey(capture: CaptureLike): string {
  return capture.attempt ?? capture.relPath;
}

function pickAttempt<C extends CaptureLike>(
  sorted: readonly C[],
  wanted: string | undefined,
): C | null {
  if (sorted.length === 0) return null;
  if (wanted !== undefined) {
    const exact = sorted.find((capture) => captureAttemptKey(capture) === wanted);
    if (exact) return exact;
  }
  return sorted[sorted.length - 1] ?? null;
}

/** Group captures by scenario, pair Base against ordered checkpoints, and select latest or requested attempts. */
export function pairEvidenceCaptures<C extends CaptureLike>(
  checkpoints: readonly string[],
  captures: readonly C[],
  selectedAttempts?: Readonly<Record<string, string>> | ReadonlyMap<string, string>,
): PairedCaptures<C>[] {
  const checkpointSet = new Set<string>();
  for (const checkpoint of checkpoints) {
    if (checkpoint && checkpoint !== "Base" && checkpoint !== "Prototype") checkpointSet.add(checkpoint);
  }
  for (const capture of captures) {
    if (capture.checkpoint && capture.checkpoint !== "Base" && capture.checkpoint !== "Prototype") {
      checkpointSet.add(capture.checkpoint);
    }
  }
  const orderedCheckpoints = [...checkpointSet].sort((a, b) =>
    a.localeCompare(b, "en", { numeric: true }),
  );

  const scenarios: string[] = [];
  const seenScenarios = new Set<string>();
  for (const capture of captures) {
    if (!seenScenarios.has(capture.scenario)) {
      seenScenarios.add(capture.scenario);
      scenarios.push(capture.scenario);
    }
  }

  const paired = scenarios.map((scenario) => {
    const rows = captures.filter((capture) => capture.scenario === scenario);
    const prototypeAttempts = sortAttempts(rows.filter((capture) => capture.checkpoint === "Prototype"));
    const prototype = pickAttempt(prototypeAttempts, lookupSelectedAttempt(selectedAttempts, "Prototype"));
    const baseAttempts = sortAttempts(rows.filter((capture) => capture.checkpoint === "Base"));
    const base = pickAttempt(baseAttempts, lookupSelectedAttempt(selectedAttempts, "Base"));
    return {
      scenario,
      prototype,
      prototypeAttempts,
      base,
      baseAttempts,
      checkpoints: orderedCheckpoints.map((checkpoint) => {
        const attempts = sortAttempts(rows.filter((capture) => capture.checkpoint === checkpoint));
        return {
          checkpoint,
          capture: pickAttempt(attempts, lookupSelectedAttempt(selectedAttempts, checkpoint)),
          attempts,
        };
      }),
    };
  });
  return paired.sort((a, b) => pairPriority(a) - pairPriority(b));
}

function pairPriority(pair: PairedCaptures<CaptureLike>): number {
  const hasCp = pair.checkpoints.some((entry) => entry.capture !== null);
  if (pair.prototype !== null && hasCp) return 0;
  if (pair.base !== null && hasCp) return 1;
  return 2;
}
