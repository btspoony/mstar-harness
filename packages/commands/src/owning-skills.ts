/**
 * Command → owning-skill mapping, published by the CLI at its failure points
 * (refusal envelope `details.skill`, CLI `--help` `Skill:` line). The mapping
 * is a name only — the skill owns the semantics, never the envelope.
 */

const FAMILY_OWNING_SKILL: Readonly<Record<string, string>> = {
  artifact: "mstar-artifacts",
  "skill-draft": "mstar-skill-authoring",
  issue: "mstar-collaboration",
  // why: The mirror procedure (host Linear tools driven by these three local verbs)
  // is owned by the skill that documents it, not by the issue store.
  "issue-sync": "mstar-collaboration",
  milestone: "mstar-collaboration",
  store: "mstar-conventions",
  "store.collaboration.remote": "mstar-collaboration",
  run: "mstar-iteration",
  planboard: "mstar-collaboration",
  verify: "mstar-verification",
  audit: "mstar-audit",
  review: "mstar-audit",
  pr: "mstar-delivery",
  roles: "mstar-roles",
  harness: "mstar-conventions",
  host: "mstar-host",
  schema: "mstar-use-cli",
  view: "mstar-use-cli",
  lint: "mstar-skill-authoring",
  "design-md": "mstar-design-md",
};

/** Command overrides where one command visibly belongs to one skill inside a multi-owner family. */
const COMMAND_OWNING_SKILL: Readonly<Record<string, string>> = {
  "status.snapshot": "mstar-artifacts",
  "issue.tech-debt": "mstar-collaboration",
  "review.cleanup": "mstar-audit",
  "harness.report": "mstar-use-cli",
  "worktree.verify": "mstar-branch-worktree",
  "store.collaboration.migrate-export": "mstar-collaboration",
  "store.collaboration.bind": "mstar-collaboration",
  "store.collaboration.show": "mstar-collaboration",
  // see skills/mstar-collaboration/SKILL.md — leaving remote collaboration is that skill's own documented exit procedure.
  "store.collaboration.withdraw": "mstar-collaboration",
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
