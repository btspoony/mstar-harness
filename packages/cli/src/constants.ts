export const ALL_ROLES = [
  "orchestrator",
  "architect",
  "prompt-engineer",
  "fullstack-dev",
  "fullstack-dev-2",
  "frontend-dev",
  "qc-specialist",
  "qc-specialist-2",
  "code-reviewer",
  "ops-engineer",
  "writing-specialist",
  "prototyper",
  "verifier",
] as const;

export const ROLE_GROUPS = {
  strategic: ["architect", "prompt-engineer", "prototyper", "verifier"],
  dev: ["fullstack-dev", "fullstack-dev-2", "frontend-dev"],
  qc: ["qc-specialist", "qc-specialist-2"],
} as const;
