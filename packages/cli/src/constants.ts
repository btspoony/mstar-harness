import { CANONICAL_ROLE_IDS } from "@mstar-harness/engine/kernel";

export const ALL_ROLES = ["orchestrator", ...CANONICAL_ROLE_IDS] as const;

export const ROLE_GROUPS = {
  strategic: ["architect", "prompt-engineer", "prototyper", "verifier"],
  dev: ["fullstack-dev", "fullstack-dev-2", "frontend-dev"],
  qc: ["qc-specialist", "qc-specialist-2"],
} as const;
