import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { RUN_ORIGIN_ENV, SddScriptError, readRunOrigin } from "@mstar-harness/engine/workflow";
import type { RunOrigin } from "@mstar-harness/engine/workflow";

/**
 * The sidecar carrying one SDD context's run origin across separate CLI
 * processes. It lives beside the absolute context file it is bound to, so two
 * `sdd exec` launches of the same context share one origin while unrelated
 * contexts stay separate.
 * see packages/commands/src/families/process.ts (sdd.exec)
 */
const RUN_ORIGIN_SIDECAR_SUFFIX = ".run-origin.json";

type ContextBinding = { contextPath: string; planId: string };
type SidecarRecord = ContextBinding & { origin: RunOrigin };

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errno(error: unknown): string | undefined {
  return error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : undefined;
}

/** Mint the origin of a new run. */
export function mintRunOrigin(): RunOrigin {
  return { runId: randomUUID(), startedAt: new Date().toISOString() };
}

function unusableSidecar(sidecar: string, detail: string): SddScriptError {
  return new SddScriptError(`run origin sidecar ${sidecar} is unusable: ${detail}. Delete ${sidecar} to start a new run from this context, or restore the runId and startedAt the lead published.`, 1);
}

function readSidecar(sidecar: string, binding: ContextBinding): RunOrigin | undefined {
  let raw: string;
  try {
    raw = fs.readFileSync(sidecar, "utf8");
  } catch (error) {
    if (errno(error) === "ENOENT") return undefined;
    throw unusableSidecar(sidecar, `it cannot be read (${errorText(error)})`);
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    throw unusableSidecar(sidecar, "it is not JSON");
  }
  if (decoded === null || typeof decoded !== "object" || Array.isArray(decoded)) throw unusableSidecar(sidecar, "it is not a JSON object");
  const record = decoded as Partial<SidecarRecord>;
  if (record.contextPath !== binding.contextPath || record.planId !== binding.planId) {
    throw unusableSidecar(sidecar, `it is bound to context ${JSON.stringify(record.contextPath ?? null)} (plan ${JSON.stringify(record.planId ?? null)}), not ${JSON.stringify(binding.contextPath)} (plan ${JSON.stringify(binding.planId)})`);
  }
  let origin: RunOrigin | undefined;
  try {
    origin = readRunOrigin({ [RUN_ORIGIN_ENV]: JSON.stringify(record.origin) });
  } catch (error) {
    throw unusableSidecar(sidecar, `its origin is invalid (${errorText(error)})`);
  }
  if (origin === undefined) throw unusableSidecar(sidecar, "its origin is missing");
  return origin;
}

/**
 * Claim the sidecar with a fully written temp file, so a concurrent launch
 * sees either no sidecar or a complete one; a launch that lost the claim
 * reuses the winner's origin. A filesystem without hard links falls back to an
 * atomic replace, losing exclusivity only between simultaneous first launches.
 * see packages/commands/src/families/process.ts (sdd.exec)
 */
function claimSidecar(sidecar: string, binding: ContextBinding): RunOrigin {
  const record: SidecarRecord = { contextPath: binding.contextPath, planId: binding.planId, origin: mintRunOrigin() };
  const temp = `${sidecar}.${process.pid}.${randomUUID()}.tmp`;
  try {
    try {
      fs.writeFileSync(temp, `${JSON.stringify(record)}\n`, { mode: 0o600 });
    } catch (error) {
      throw new SddScriptError(`run origin sidecar ${sidecar} cannot be written (${errorText(error)}). Make the directory holding ${sidecar} writable, then rerun the launch.`, 1);
    }
    try {
      fs.linkSync(temp, sidecar);
      return record.origin;
    } catch (error) {
      const code = errno(error);
      if (code === "EEXIST") {
        const winner = readSidecar(sidecar, binding);
        if (winner === undefined) throw unusableSidecar(sidecar, "it disappeared after another launch created it");
        return winner;
      }
      if (code === "EPERM" || code === "ENOSYS" || code === "ENOTSUP") {
        fs.renameSync(temp, sidecar);
        return record.origin;
      }
      throw new SddScriptError(`run origin sidecar ${sidecar} cannot be written (${errorText(error)}). Make the directory holding ${sidecar} writable, then rerun the launch.`, 1);
    }
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

/**
 * Resolve the origin a launch publishes: an inherited valid origin wins, then
 * the origin the sidecar bound to THIS context already records, and only then
 * is one minted and written before the child starts. A corrupt inherited value
 * or sidecar throws, so no second origin is invented for the same run.
 * see packages/commands/src/families/process.ts (sdd.exec)
 */
export function resolveContextRunOrigin(input: { env: Readonly<Record<string, string | undefined>>; contextPath: string; planId: string }): RunOrigin {
  let inherited: RunOrigin | undefined;
  try {
    inherited = readRunOrigin(input.env);
  } catch (error) {
    throw new SddScriptError(`${errorText(error)}. Export the origin the lead published, or unset ${RUN_ORIGIN_ENV} to start a new run.`, 1);
  }
  if (inherited !== undefined) return inherited;
  const sidecar = `${input.contextPath}${RUN_ORIGIN_SIDECAR_SUFFIX}`;
  return readSidecar(sidecar, input) ?? claimSidecar(sidecar, input);
}
