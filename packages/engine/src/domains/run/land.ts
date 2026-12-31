import { existsSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { gitIsAncestor, gitObjectExists, gitOutput, gitRead } from "../../kernel/git-probe.js";
import { matchRepoGlob } from "../../kernel/repo-glob.js";
import { RunError } from "./errors.js";
import { normalizePath } from "./ownership.js";
import { acquireMergeLock, releaseMergeLock } from "./lock.js";
import {
  deliveryRef,
  localLayerRefCommit,
  proveLandedDeliveryOutcome,
  shortBranchName,
} from "./delivery-proof.js";
import { ledgerPathOf, readRunLedger, runDirOf, writeRunLedger } from "./ledger.js";
import type { RunLedger, RunTrack } from "./types.js";
import { scanRunOpenSteeringMemos } from "./verification.js";

export type LandRunTrackInput = Readonly<{
  harnessDir: string;
  runId: string;
  trackId: string;
  mergeCommit?: string;
  target?: string;
  forceStaleLock?: boolean;
}>;

function readableGitCheckout(recorded: string | null, controlRoot: string): string {
  if (recorded === null || recorded.trim() === "") {
    throw new RunError("run.worktree-missing", "The track records no worktree to prove its landing from.", {
      recovery: "Record the checkout first: `mstar run track --run <run> --track <track> --worktree <abs-path> --branch <branch>`.",
    });
  }
  // see docs/commands.md - `gh pr merge --delete-branch` removes the feature worktree before
  // landing; the shared object store in the control checkout still proves it.
  for (const candidate of [recorded, controlRoot]) {
    let isDir = false;
    try {
      isDir = statSync(candidate).isDirectory();
    } catch {
      isDir = false;
    }
    if (isDir && gitRead(candidate, ["rev-parse", "--show-toplevel"]) !== undefined) return candidate;
  }
  throw new RunError("run.worktree-missing", `The recorded worktree ${recorded} is not a readable Git checkout.`, {
    path: recorded,
    recovery: `Recreate or repair the checkout, or update the track with \`mstar run track --run <run> --track <track> --worktree <abs-path>\`, then retry.`,
  });
}

function requireActiveTrack(ledger: RunLedger, trackId: string): RunTrack {
  const track = ledger.tracks.find((entry) => entry.id === trackId);
  if (track === undefined) {
    const known = ledger.tracks.map((entry) => entry.id);
    throw new RunError("run.unknown-track", `Run '${ledger.id}' has no track '${trackId}'.`, {
      run: ledger.id,
      track: trackId,
      known_tracks: known,
      recovery: known.length === 0
        ? `Record the track first with \`mstar run track --run ${ledger.id} --track ${trackId} --worktree <abs> --branch <branch>\`.`
        : `Address one of: ${known.join(", ")} with \`mstar run land --run ${ledger.id} --track <track-id>\`.`,
    });
  }
  return track;
}

function assertNoOpenSteeringMemos(harnessDir: string, runId: string, action: string): void {
  const openMemos = scanRunOpenSteeringMemos(harnessDir, runId);
  if (openMemos.length === 0) return;
  const recovery =
    `Record post-failure evidence with \`mstar verify record --run ${runId} --cp <CPk> --verdict on-track\`, ` +
    `then close each open Steering Memo with \`mstar verify resolve-memo --run ${runId} --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived>\` ` +
    `or record an owner decision with \`mstar view decide --bundle evidence:${runId} --key steering:<memo-id> --revision <targetRevision> --action <action>\`, then retry \`mstar run ${action}\`.`;
  throw new RunError(
    "coordination.steering-unresolved",
    `Run '${runId}' still has open Steering Memo(s): ${openMemos.join(", ")}. Nothing was written.`,
    { run: runId, run_id: runId, open_memos: openMemos, recovery },
  );
}

function assertPredecessorsLanded(ledger: RunLedger, track: RunTrack): void {
  const blockedBy = track.dependsOn.filter((dep) => {
    const predecessor = ledger.tracks.find((entry) => entry.id === dep);
    return predecessor === undefined || predecessor.landed === null;
  });
  if (blockedBy.length === 0) return;
  throw new RunError(
    "run.stack-order-violation",
    `Track '${track.id}' depends on unlanded predecessor(s): ${blockedBy.join(", ")}. Nothing was written.`,
    {
      run: ledger.id,
      track: track.id,
      blocked_by: blockedBy,
      recovery: `Land the predecessor first: \`mstar run land --run ${ledger.id} --track ${blockedBy[0]}\`, then retry this track.`,
    },
  );
}

/** Acquire the run merge lock, prove the track landed in Git, and record it. */
export function landRunTrack(input: LandRunTrackInput): { ledger: RunLedger; track: RunTrack } {
  if (!existsSync(ledgerPathOf(input.harnessDir, input.runId))) readRunLedger(input.harnessDir, input.runId);
  const lock = acquireMergeLock(runDirOf(input.harnessDir, input.runId), input.trackId, {
    runId: input.runId,
    forceStaleLock: input.forceStaleLock === true,
  });
  try {
    const ledger = readRunLedger(input.harnessDir, input.runId);
    if (ledger.status !== "active") {
      throw new RunError("run.archived", `Run '${ledger.id}' is ${ledger.status} and cannot land new tracks. Nothing was written.`, {
        run: ledger.id,
        status: ledger.status,
        recovery: `Start a new run with \`mstar run init --id <new-id> --base ${ledger.base} --target ${ledger.target}\`, then retry.`,
      });
    }
    const track = requireActiveTrack(ledger, input.trackId);
    assertNoOpenSteeringMemos(input.harnessDir, ledger.id, "land");
    assertPredecessorsLanded(ledger, track);
    const checkout = readableGitCheckout(track.worktree, dirname(input.harnessDir));
    if (track.branch === null || track.branch.trim() === "") {
      throw new RunError("run.branch-missing", `Track '${track.id}' records no branch to prove its landing.`, {
        run: ledger.id,
        track: track.id,
        recovery: `Record the branch first: \`mstar run track --run ${ledger.id} --track ${track.id} --branch <branch>\`, then retry.`,
      });
    }
    const deliveryBranch = shortBranchName(track.branch.trim());
    const targetBranch = shortBranchName((input.target ?? ledger.target).trim());
    const branchTarget = deliveryRef(checkout, targetBranch, true) ?? deliveryRef(checkout, targetBranch, false);
    const mergeCommit = input.mergeCommit?.trim();
    let targetSha: string | undefined;
    if (mergeCommit !== undefined && mergeCommit !== "") {
      if (!gitObjectExists(checkout, mergeCommit) || branchTarget === undefined || !gitObjectExists(checkout, branchTarget)) {
        throw new RunError(
          "run.target-missing",
          `Cannot resolve target ${targetBranch} or commit ${mergeCommit} in ${checkout}. Nothing was written.`,
          {
            run: ledger.id,
            track: track.id,
            target: targetBranch,
            merge_commit: mergeCommit,
            recovery: `Fetch ${targetBranch} and ${mergeCommit} into ${checkout}, then retry \`mstar run land --run ${ledger.id} --track ${track.id} --merge-commit <sha>\`.`,
          },
        );
      }
      if (!gitIsAncestor(checkout, mergeCommit, branchTarget)) {
        throw new RunError(
          "run.merge-commit-not-on-target",
          `Merge commit ${mergeCommit} is not contained in ${targetBranch}; a landing commit must belong to the target branch history. Nothing was written.`,
          {
            run: ledger.id,
            track: track.id,
            target: targetBranch,
            merge_commit: mergeCommit,
            recovery: `Land the branch on ${targetBranch} first, then retry \`mstar run land --run ${ledger.id} --track ${track.id} --merge-commit <landing-sha>\` with a commit on ${targetBranch}.`,
          },
        );
      }
      targetSha = mergeCommit;
    } else {
      targetSha = branchTarget;
    }
    if (targetSha === undefined) {
      throw new RunError("run.target-missing", `Cannot resolve target ${targetBranch} in ${checkout}. Nothing was written.`, {
        run: ledger.id,
        track: track.id,
        target: targetBranch,
        merge_commit: null,
        recovery: `Fetch ${targetBranch} into ${checkout}, then retry \`mstar run land --run ${ledger.id} --track ${track.id}\`.`,
      });
    }
    const deliveryTip = localLayerRefCommit(checkout, deliveryBranch)
      ?? gitRead(checkout, ["rev-parse", "--verify", `refs/heads/${deliveryBranch}^{commit}`]);
    const recordedHead = track.head !== null && track.head.trim() !== "" ? track.head : undefined;
    let accepted = deliveryTip ?? recordedHead ?? gitRead(checkout, ["rev-parse", "HEAD"]);
    let deliveryTipOverride: string | undefined;
    if (recordedHead !== undefined && deliveryTip !== undefined && recordedHead !== deliveryTip) {
      const tipContainsRecorded = gitIsAncestor(checkout, recordedHead, deliveryTip);
      const sameTree = gitRead(checkout, ["rev-parse", `${recordedHead}^{tree}`]) === gitRead(checkout, ["rev-parse", `${deliveryTip}^{tree}`]);
      if (!tipContainsRecorded && !sameTree) {
        throw new RunError(
          "run.head-rewound",
          `Track '${track.id}' recorded head ${recordedHead}, but ${deliveryBranch} tip ${deliveryTip} neither contains it nor carries its tree. Nothing was written.`,
          {
            run: ledger.id,
            track: track.id,
            recorded_head: recordedHead,
            delivery_tip: deliveryTip,
            recovery: `Restore the branch to contain ${recordedHead}, or reopen the track with \`mstar run track --run ${ledger.id} --track ${track.id} --status active --head ${deliveryTip}\` before landing again.`,
          },
        );
      }
      accepted = sameTree && !tipContainsRecorded ? recordedHead : deliveryTip;
    } else if (deliveryTip === undefined) {
      // see docs/commands.md - the local branch ref is gone (`gh pr merge --delete-branch`); prove
      // from the recorded head when resolvable, else from a strictly post-base
      // explicit landing commit, never a fabricated branch ref.
      const resolvableHead = recordedHead !== undefined && gitObjectExists(checkout, recordedHead)
        ? gitRead(checkout, ["rev-parse", "--verify", `${recordedHead}^{commit}`]) ?? recordedHead
        : undefined;
      if (resolvableHead !== undefined) {
        accepted = resolvableHead;
        deliveryTipOverride = resolvableHead;
      } else if (mergeCommit !== undefined && mergeCommit !== "" && targetSha !== undefined) {
        const baseCommit = ledger.base.trim() === "" ? undefined : gitRead(checkout, ["rev-parse", "--verify", `${ledger.base}^{commit}`]);
        const landingCommit = gitRead(checkout, ["rev-parse", "--verify", `${mergeCommit}^{commit}`]);
        if (baseCommit === undefined || landingCommit === undefined || landingCommit === baseCommit || !gitIsAncestor(checkout, baseCommit, landingCommit)) {
          throw new RunError(
            "run.merge-commit-not-on-target",
            `Merge commit ${mergeCommit} is not a strictly post-base landing commit on ${targetBranch}. Nothing was written.`,
            {
              run: ledger.id,
              track: track.id,
              target: targetBranch,
              merge_commit: mergeCommit,
              base: ledger.base,
              recovery: `Retry \`mstar run land --run ${ledger.id} --track ${track.id} --merge-commit <landing-sha>\` with a commit on ${targetBranch} after ${ledger.base}.`,
            },
          );
        }
        if (track.ownedPaths.length > 0) {
          const changedPaths = gitOutput(checkout, ["diff", "--name-only", "-z", baseCommit, landingCommit]);
          const touchedOwned = (changedPaths?.toString("utf8") ?? "")
            .split("\0")
            .filter((entry) => entry !== "")
            .some((entry) => track.ownedPaths.some((owned) => {
              const normalized = normalizePath(owned);
              return normalized !== ""
                && (matchRepoGlob(entry, normalized) || matchRepoGlob(entry, `${normalized}/**`));
            }));
          if (!touchedOwned) {
            throw new RunError(
              "run.merge-commit-not-on-target",
              `Merge commit ${mergeCommit} does not touch any owned path of track '${track.id}' (${track.ownedPaths.join(", ")}). Nothing was written.`,
              {
                run: ledger.id,
                track: track.id,
                target: targetBranch,
                merge_commit: mergeCommit,
                base: ledger.base,
                owned_paths: track.ownedPaths,
                recovery: `Retry \`mstar run land --run ${ledger.id} --track ${track.id} --merge-commit <landing-sha>\` with the commit that carries the track's owned paths.`,
              },
            );
          }
        }
        accepted = targetSha;
        deliveryTipOverride = targetSha;
      }
    }
    if (accepted === undefined || accepted === "") {
      throw new RunError("run.head-missing", `Track '${track.id}' has no readable head commit in ${checkout}.`, {
        run: ledger.id,
        track: track.id,
        recovery: `Check the branch in ${checkout}, then record its head with \`mstar run track --run ${ledger.id} --track ${track.id} --head <sha>\`.`,
      });
    }
    const outcome = proveLandedDeliveryOutcome({
      subject: `Run '${ledger.id}' track '${track.id}'`,
      checkout,
      deliveryBranch,
      targetBranch,
      target: targetSha,
      accepted,
      ...(deliveryTipOverride === undefined ? {} : { deliveryTip: deliveryTipOverride }),
      baseSha: ledger.base,
      branchBase: ledger.target,
      stoppedHint: `record that outcome instead with 'mstar run archive --run ${ledger.id} --outcome stopped --reason <why>'`,
      stoppedCommand: `mstar run archive --run ${ledger.id} --outcome stopped --reason <why>`,
      code: "run.land-unproven",
    });
    if (outcome.kind !== "proven") {
      throw new RunError(
        "run.land-unproven",
        `${outcome.violations[0]?.message ?? `Run '${ledger.id}' track '${track.id}' is not proven landed on ${targetBranch}.`} Nothing was written.`,
        {
          run: ledger.id,
          track: track.id,
          target: targetBranch,
          target_sha: targetSha,
          accepted,
          violations: outcome.violations,
          recovery:
            `Land ${deliveryBranch} on ${targetBranch} through the provider and fetch the target into ${checkout}, ` +
            `then retry \`mstar run land --run ${ledger.id} --track ${track.id}\`.`,
        },
      );
    }
    const landed = { mergeCommit: targetSha, target: targetBranch, route: outcome.route ?? "ancestor", landedAt: new Date().toISOString() };
    const updatedTrack: RunTrack = { ...track, status: "landed", head: accepted, landed };
    const updated = writeRunLedger(input.harnessDir, {
      ...ledger,
      tracks: ledger.tracks.map((entry) => (entry.id === track.id ? updatedTrack : entry)),
    });
    return { ledger: updated, track: updatedTrack };
  } finally {
    releaseMergeLock(lock);
  }
}

export type ArchiveRunInput = Readonly<{
  harnessDir: string;
  runId: string;
  outcome: "completed" | "stopped" | "failed";
  reason: string;
  forceStaleLock?: boolean;
}>;

/** Mark a run terminal; refuses an active live merge lock unless stale recovery is explicit. */
export function archiveRun(input: ArchiveRunInput): RunLedger {
  if (!existsSync(ledgerPathOf(input.harnessDir, input.runId))) readRunLedger(input.harnessDir, input.runId);
  const lock = acquireMergeLock(runDirOf(input.harnessDir, input.runId), "archive", {
    runId: input.runId,
    forceStaleLock: input.forceStaleLock === true,
  });
  try {
    const ledger = readRunLedger(input.harnessDir, input.runId);
    if (ledger.status !== "active") {
      throw new RunError("run.already-archived", `Run '${ledger.id}' is already ${ledger.status}. Nothing was changed.`, {
        run: ledger.id,
        status: ledger.status,
        recovery: `Inspect it with \`mstar run status --run ${ledger.id}\`.`,
      });
    }
    if (input.reason.trim() === "") {
      throw new RunError("run.reason-required", "Archiving a run requires a non-empty --reason.", {
        run: ledger.id,
        recovery: `Retry \`mstar run archive --run ${ledger.id} --outcome ${input.outcome} --reason <text>\`.`,
      });
    }
    assertNoOpenSteeringMemos(input.harnessDir, ledger.id, "archive");
    return writeRunLedger(input.harnessDir, {
      ...ledger,
      status: input.outcome,
      archived: { outcome: input.outcome, reason: input.reason.trim(), archivedAt: new Date().toISOString() },
    });
  } finally {
    releaseMergeLock(lock);
  }
}
