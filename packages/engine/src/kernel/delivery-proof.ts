/** see packages/engine/src/domains/run/delivery-check.ts - Pure-Git landed-delivery proof shared by workflow close and file-native `mstar run land`; no SQLite or store context. */
import type { ValidationResult } from "./core.js";
import { gitAncestry, gitRead } from "./git-probe.js";

export type LandedDeliveryRoute = "ancestor" | "same-tree" | "merge" | "squash" | "content" | "rewritten";

export type LandedDeliveryProofOutcome =
  | { kind: "proven"; route?: LandedDeliveryRoute }
  | { kind: "hard"; violations: ValidationResult[] }
  | { kind: "unproven"; violations: ValidationResult[]; targetBranch: string; observedHeadSha: string };

export type LandedDeliveryProofInput = {
  subject: string;
  checkout: string;
  deliveryBranch: string;
  targetBranch: string;
  target: string;
  accepted: string;
  baseSha?: string;
  branchBase?: string;
  stoppedHint: string;
  stoppedCommand: string;
  code: string;
  /** see docs/commands.md - resolved delivery tip when the local branch ref was already deleted (e.g. `--delete-branch`). */
  deliveryTip?: string;
};

function unprovenViolation(input: LandedDeliveryProofInput, message: string, fix: string): ValidationResult[] {
  return [{ ok: false, severity: "high", code: input.code, message, fix }];
}

/** see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — a recorded `refs/heads/<name>` or `refs/remotes/origin/<name>` anchor names the same branch Git spells short. */
export function shortBranchName(branch: string): string {
  return branch.replace(/^refs\/(heads|remotes\/origin)\//, "");
}

export function deliveryRef(cwd: string, branch: string, remoteFirst: boolean): string | undefined {
  const local = `refs/heads/${branch}`;
  const remote = `refs/remotes/origin/${branch}`;
  for (const ref of remoteFirst ? [remote, local] : [local, remote]) {
    const sha = gitRead(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    if (sha !== undefined && sha !== "") return sha;
  }
  return undefined;
}

/** The exact commit one local layer ref names: an exact ref lookup, never a revision expression. */
export function localLayerRefCommit(path: string, layerRef: string): string | undefined {
  const oid = gitRead(path, ["show-ref", "--verify", "--hash", `refs/heads/${layerRef}`]);
  return oid === undefined || oid === "" ? undefined : oid;
}

/** see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the commit a registered branch anchor names in this checkout. */
export function registeredBaseCommit(checkout: string, base: string): string | undefined {
  const short = base.replace(/^refs\/heads\//, "").replace(/^refs\/remotes\/origin\//, "");
  for (const ref of [`refs/heads/${short}`, `refs/remotes/origin/${short}`, base]) {
    const commit = gitRead(checkout, ["rev-parse", "--verify", `${ref}^{commit}`]);
    if (commit !== undefined && commit !== "") return commit;
  }
  return undefined;
}

/** see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — one path the accepted range changed, as Git named it (no rename detection). */
function acceptedRangeEntries(
  checkout: string,
  from: string,
  to: string,
): Array<{ status: string; path: string }> | undefined {
  const out = gitRead(checkout, ["diff", "--name-status", "-z", "--no-renames", from, to]);
  if (out === undefined) return undefined;
  const parts = out.split("\0");
  const entries: Array<{ status: string; path: string }> = [];
  for (let index = 0; index + 1 < parts.length; index += 2) {
    const status = parts[index]!;
    if (status === "") continue;
    entries.push({ status: status.slice(0, 1), path: parts[index + 1]! });
  }
  return entries;
}

/** see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the tree entry one commit carries at a path: its mode and object id. */
function treeEntryAt(checkout: string, commit: string, path: string): { mode: string; object: string } | undefined {
  const out = gitRead(checkout, ["--literal-pathspecs", "ls-tree", "-z", commit, "--", path]);
  if (out === undefined || out === "") return undefined;
  const tab = out.indexOf("\t");
  if (tab < 0) return undefined;
  const [mode, type, object] = out.slice(0, tab).split(" ");
  if (mode === undefined || object === undefined) return undefined;
  if (type !== "blob" && type !== "commit") return undefined;
  return { mode, object };
}

/**
 * The shared §4f landed-snapshot proof: the delivery line tip contains the
 * accepted snapshot and either sits on the target or connects to it through
 * the direct-ancestor, same-tree, normal-merge, first-parent squash or
 * delivery content routes.
 */
export function proveLandedDeliveryOutcome(input: LandedDeliveryProofInput): LandedDeliveryProofOutcome {
  const { checkout, deliveryBranch, targetBranch, target, baseSha, branchBase, stoppedHint, stoppedCommand, subject } = input;
  let accepted = input.accepted;
  let rewritten = false;
  const proven = (route: LandedDeliveryRoute): LandedDeliveryProofOutcome => ({
    kind: "proven",
    route: rewritten ? "rewritten" : route,
  });
  const unproven = (message: string, fix: string): LandedDeliveryProofOutcome => ({
    kind: "unproven",
    violations: unprovenViolation(input, message, fix),
    targetBranch,
    observedHeadSha: target,
  });
  const hard = (message: string, fix: string): LandedDeliveryProofOutcome => ({
    kind: "hard",
    violations: unprovenViolation(input, message, fix),
  });
  const tip = localLayerRefCommit(checkout, deliveryBranch) ?? input.deliveryTip;
  if (tip === undefined) {
    return unproven(
      `${subject} cannot prove its delivery merge: the delivery line ${deliveryBranch} has no local ref in ${checkout}, so its chain top cannot be shown to be on ${targetBranch} (${target})`,
      `Restore the delivery head ref local to the recorded checkout, then retry the close.`,
    );
  }
  const acceptedTreeForRoute = gitRead(checkout, ["rev-parse", `${accepted}^{tree}`]);
  const tipTree = gitRead(checkout, ["rev-parse", `${tip}^{tree}`]);
  const containsAccepted = gitAncestry(checkout, accepted, tip);
  if (containsAccepted === undefined) {
    return hard(
      `${subject} cannot prove its delivery merge: Git could not read the delivery line ${deliveryBranch} history between ${accepted} and tip ${tip} in ${checkout}, so whether the tip still contains the accepted layer is unknown`,
      `Fetch ${deliveryBranch} with its full history into ${checkout}, verify Git can read it, then retry; if the history is genuinely gone, ${stoppedHint}.`,
    );
  }
  if (!containsAccepted) {
    if (acceptedTreeForRoute !== undefined && tipTree !== undefined && acceptedTreeForRoute === tipTree) {
      rewritten = true;
      accepted = tip;
    } else {
      return unproven(
        `${subject} cannot prove its delivery merge: the delivery line ${deliveryBranch} tip ${tip} no longer contains the accepted delivery result ${accepted}, so the head ref was rewound past an accepted layer`,
        `Advance ${deliveryBranch} to a commit that contains ${accepted}, or record the close as stopped with '${stoppedCommand}'.`,
      );
    }
  }
  const tipOnTarget = gitAncestry(checkout, tip, target);
  if (tipOnTarget === undefined) {
    return hard(
      `${subject} cannot prove its delivery merge: history between ${deliveryBranch} tip ${tip} and ${targetBranch} (${target}) could not be read in ${checkout}`,
      `Fetch ${deliveryBranch} and ${targetBranch} with their full history into ${checkout}, verify Git can read them, then retry; if the chain genuinely cannot land, ${stoppedHint}.`,
    );
  }
  if (tipOnTarget) return proven("ancestor");
  const targetTree = gitRead(checkout, ["rev-parse", `${target}^{tree}`]);
  const pinnedBaseDeclared = baseSha !== undefined && baseSha !== "";
  const pinnedBase = pinnedBaseDeclared ? gitRead(checkout, ["rev-parse", "--verify", `${baseSha}^{commit}`]) : undefined;
  if (pinnedBaseDeclared && pinnedBase === undefined) {
    return hard(
      `${subject} cannot prove its delivery merge: the recorded delivery.base_sha pin ${String(baseSha)} does not resolve to a commit in ${checkout}, so the delivered range cannot be measured`,
      `Restore or fetch the pinned base commit into the recorded checkout, or repair the recorded delivery state, then retry; if the chain genuinely cannot land, ${stoppedHint}.`,
    );
  }
  if (targetTree === undefined || tipTree === undefined || acceptedTreeForRoute === undefined) {
    return hard(
      `${subject} cannot prove its delivery merge: Git could not read the commit tree for ${deliveryBranch} tip ${tip}, accepted layer ${accepted}, or ${targetBranch} (${target}) in ${checkout}`,
      `Fetch the target and delivery refs into ${checkout}, verify Git can read their objects, then retry; if the chain genuinely cannot land, ${stoppedHint}.`,
    );
  }
  const unreadableContent = (): LandedDeliveryProofOutcome =>
    hard(
      `${subject} cannot prove its delivery merge: Git could not read the accepted delivery range between ${accepted} and ${targetBranch} (${target}) in ${checkout}, so whether the delivered paths are carried is unknown`,
      `Fetch ${deliveryBranch} and ${targetBranch} with their full history into ${checkout}, verify Git can read them, then retry; if the chain genuinely cannot land, ${stoppedHint}.`,
    );
  let acceptedRangePathCount = 0;
  const acceptedContentOnTarget = (): "carried" | "dropped" | "unreadable" => {
    let entries: Array<{ status: string; path: string }> | undefined;
    if (pinnedBase !== undefined) {
      const pinFork = gitRead(checkout, ["merge-base", pinnedBase, accepted]);
      if (pinFork === undefined) return "unreadable";
      if (pinFork === accepted && pinnedBase !== accepted) return "dropped";
      entries = acceptedRangeEntries(checkout, pinFork, accepted);
      if (entries === undefined) return "unreadable";
    } else if (branchBase !== undefined && branchBase !== "") {
      const resolvedBase = registeredBaseCommit(checkout, branchBase);
      if (resolvedBase !== undefined) {
        const baseFork = gitRead(checkout, ["merge-base", resolvedBase, accepted]);
        if (baseFork === undefined) return "unreadable";
        if (baseFork === accepted && resolvedBase !== accepted) return "dropped";
        entries = acceptedRangeEntries(checkout, baseFork, accepted);
        if (entries === undefined) return "unreadable";
      }
    }
    if (entries === undefined) {
      const acceptedFork = gitRead(checkout, ["merge-base", target, accepted]);
      if (acceptedFork === undefined) return "unreadable";
      if (acceptedFork !== accepted) {
        entries = acceptedRangeEntries(checkout, acceptedFork, accepted);
      } else {
        const parents = gitRead(checkout, ["rev-list", "--parents", "-n", "1", accepted])?.trim().split(/\s+/);
        if (parents === undefined) return "unreadable";
        entries = parents.length < 2 ? [] : acceptedRangeEntries(checkout, parents[1]!, accepted);
      }
    }
    if (entries === undefined) return "unreadable";
    acceptedRangePathCount = entries.length;
    for (const entry of entries) {
      const carried = treeEntryAt(checkout, target, entry.path);
      if (entry.status === "D") {
        if (carried !== undefined) return "dropped";
        continue;
      }
      const delivered = treeEntryAt(checkout, accepted, entry.path);
      if (delivered === undefined || carried === undefined) return "dropped";
      if (carried.mode !== delivered.mode || carried.object !== delivered.object) return "dropped";
    }
    return "carried";
  };
  const contentRoute = acceptedContentOnTarget();
  if (contentRoute === "carried" && acceptedRangePathCount > 0 && targetTree !== tipTree && accepted === tip) return proven("content");
  const targetAncestorOfTip = gitAncestry(checkout, target, tip);
  if (targetAncestorOfTip === undefined) {
    return hard(
      `${subject} cannot prove its delivery merge: history between ${targetBranch} (${target}) and ${deliveryBranch} tip ${tip} could not be read in ${checkout}`,
      `Fetch ${deliveryBranch} and ${targetBranch} with their full history into ${checkout}, verify Git can read them, then retry; if the chain genuinely cannot land, ${stoppedHint}.`,
    );
  }
  if (targetTree === tipTree && targetAncestorOfTip) {
    const content = acceptedContentOnTarget();
    if (content === "carried") return proven("same-tree");
    if (content === "unreadable") return unreadableContent();
    return unproven(
      `${subject} cannot prove its delivery merge: the delivery line ${deliveryBranch} tip ${tip} carries ${targetBranch} (${target})'s exact tree, but the accepted delivery content is not carried by ${targetBranch}, so the delivered paths were dropped`,
      `Restore the accepted delivery content on ${targetBranch} and land it again through the provider, then retry; if the chain genuinely cannot land, ${stoppedHint}.`,
    );
  }
  if (accepted !== target && acceptedTreeForRoute === tipTree) {
    const acceptedOnTarget = gitAncestry(checkout, accepted, target);
    if (acceptedOnTarget === undefined) {
      return hard(
        `${subject} cannot prove its delivery merge: history between accepted layer ${accepted} and ${targetBranch} (${target}) could not be read in ${checkout}`,
        `Fetch ${deliveryBranch} and ${targetBranch} with their full history into ${checkout}, verify Git can read them, then retry; if the chain genuinely cannot land, ${stoppedHint}.`,
      );
    }
    if (acceptedOnTarget) {
      const content = acceptedContentOnTarget();
      if (content === "carried") return proven("merge");
      if (content === "unreadable") return unreadableContent();
    }
  }
  const fork = gitRead(checkout, ["merge-base", target, tip]);
  const candidates = fork === undefined
    ? undefined
    : gitRead(checkout, ["log", "--no-merges", "--first-parent", "--ancestry-path", "--format=%H %T", `${fork}..${target}`]);
  if (fork !== undefined && candidates !== undefined) {
    const forkParents = gitRead(checkout, ["rev-list", "--parents", "-n", "1", fork])?.trim().split(/\s+/);
    const forkTree = gitRead(checkout, ["rev-parse", `${fork}^{tree}`]);
    const firstParentChain = gitRead(checkout, ["rev-list", "--first-parent", target]);
    if (forkParents === undefined || forkTree === undefined || firstParentChain === undefined) {
      return hard(
        `${subject} cannot prove its delivery merge: the delivery line ${deliveryBranch} tip ${tip} is not on ${targetBranch} (${target}), and the fork ${fork} or ${targetBranch}'s first-parent chain could not be read in ${checkout}, so the landed chain is unproven`,
        `Fetch the target and delivery refs into ${checkout}, verify Git can read their history, then retry; if the chain genuinely cannot land, ${stoppedHint}.`,
      );
    }
    const forkOnFirstParent = firstParentChain.split("\n").includes(fork);
    const forkCarries = forkParents.length <= 2 && forkTree === tipTree && forkOnFirstParent;
    const carried = forkCarries || candidates.split("\n").some((line) => line.split(" ")[1] === tipTree);
    if (carried) {
      const content = acceptedContentOnTarget();
      if (content === "carried") return proven("squash");
      if (content === "unreadable") return unreadableContent();
      return unproven(
        `${subject} cannot prove its delivery merge: a first-parent commit on ${targetBranch} (${target}) carries the delivery tip ${tip}'s exact tree, but the accepted delivery content is not carried at the ${targetBranch} tip, so the delivered paths were dropped`,
        `Restore the accepted delivery content on ${targetBranch} and land it again through the provider, then retry; if the chain genuinely cannot land, ${stoppedHint}.`,
      );
    }
    return unproven(
      `${subject} cannot prove its delivery merge: the delivery line ${deliveryBranch} tip ${tip} is not on ${targetBranch} (${target}), and no non-merge commit on ${targetBranch}'s first-parent line after the fork carries the same tree, so the iteration's landed chain is unproven`,
      `Land ${deliveryBranch} on ${targetBranch} through the provider and fetch the target into the recorded checkout (a merge/fast-forward ancestor, a squash commit with the delivery tip's exact tree, or a delivery tip whose tree equals the target and whose accepted content is carried at the target tip proves the close), then retry; if the chain genuinely cannot land, ${stoppedHint}.`,
    );
  }
  return hard(
    `${subject} cannot prove its delivery merge: the delivery line ${deliveryBranch} tip ${tip} is not on ${targetBranch} (${target}), and its fork, delivery tree or target history could not be read in ${checkout}, so the landed chain is unproven`,
    `Fetch the target and delivery refs into ${checkout}, verify Git can read their history, then retry; if the chain genuinely cannot land, ${stoppedHint}.`,
  );
}

export function proveLandedDelivery(input: LandedDeliveryProofInput): ValidationResult[] {
  const outcome = proveLandedDeliveryOutcome(input);
  return outcome.kind === "proven" ? [] : outcome.violations;
}
