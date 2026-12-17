/**
 * Command → owning-skill mapping, published by the CLI at its failure points
 * (refusal envelope `details.skill`, CLI `--help` `Skill:` line). The mapping
 * is a name only — the skill owns the semantics, never the envelope.
 */

const FAMILY_OWNING_SKILL: Readonly<Record<string, string>> = {
  persist: "mstar-artifacts",
  workflow: "mstar-artifacts",
  issue: "mstar-project-governance",
  // why: The mirror procedure (host Linear tools driven by these three local verbs)
  // is owned by the skill that documents it, not by the issue store.
  "issue-sync": "mstar-issue-mirror",
  milestone: "mstar-project-governance",
  store: "mstar-conventions",
  "store.collaboration.remote": "mstar-remote-collaboration",
  sdd: "mstar-sdd",
  audit: "mstar-audit",
  review: "mstar-review-qc",
  pr: "mstar-iteration",
  roles: "mstar-roles",
  harness: "mstar-conventions",
  host: "mstar-host",
  schema: "mstar-use-cli",
  lint: "mstar-skill-authoring",
};

/** Command overrides where one command visibly belongs to one skill inside a multi-owner family. */
const COMMAND_OWNING_SKILL: Readonly<Record<string, string>> = {
  "plan.run": "mstar-artifacts",
  "plan.status": "mstar-artifacts",
  "plan.done": "mstar-artifacts",
  "plan.prepare": "mstar-artifacts",
  "plan.progress": "mstar-sdd",
  "plan.issue-add": "mstar-project-governance",
  "plan.issue-close": "mstar-project-governance",
  "iteration.run": "mstar-iteration",
  "iteration.status": "mstar-iteration",
  "iteration.next": "mstar-iteration",
  "iteration.push-check": "mstar-iteration",
  "status.validate": "mstar-artifacts",
  "plan.findings-cleanup": "mstar-artifacts",
  "issue.tech-debt": "mstar-project-governance",
  "iteration.planboard": "mstar-iteration",
  "session.origin": "mstar-harness-core",
  "review.cleanup": "mstar-audit",
  "harness.report": "mstar-use-cli",
  "worktree.verify": "mstar-branch-worktree",
  "session.run": "mstar-iteration",
  "worktree.qc-alignment": "mstar-branch-worktree",
  "worktree.cleanup": "mstar-iteration",
  "worktree.register": "mstar-branch-worktree",
  "store.collaboration.migrate-export": "mstar-remote-collaboration",
  "store.collaboration.bind": "mstar-remote-collaboration",
  "store.collaboration.show": "mstar-remote-collaboration",
  // see skills/mstar-remote-collaboration/SKILL.md — leaving remote collaboration is that skill's own documented exit procedure.
  "store.collaboration.withdraw": "mstar-remote-collaboration",
  "store.composite-abandon": "mstar-artifacts",
  "store.migrate": "mstar-project-governance",
};

/** Exact id override, then the longest dotted family prefix, then nothing — no invented owner. */
export function owningSkillFor(commandId: string): string | undefined {
  const override = COMMAND_OWNING_SKILL[commandId];
  if (override !== undefined) return override;
  const segments = commandId.split(".");
  for (let end = segments.length; end >= 1; end -= 1) {
    const owner = FAMILY_OWNING_SKILL[segments.slice(0, end).join(".")];
    if (owner !== undefined) return owner;
  }
  return undefined;
}
