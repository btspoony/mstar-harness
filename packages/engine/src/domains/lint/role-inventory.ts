/**
 * Engine role inventory — the canonical role ids, role-to-reference mapping
 * and family parameter tables shared by role-mapping validation and role
 * capability declarations.
 *
 * Source skills (semantic SSOT — this module holds the machine data only):
 * see skills/mstar-roles/SKILL.md
 */
import {
  CANONICAL_ROLE_IDS,
  COORDINATOR_SEAT,
  LAYER0_IDENTITIES,
  DELEGATING_IDENTITIES,
  ROLE_MAPPING,
  type Layer0Identity,
  type RoleMappingEntry,
} from "../../kernel/contracts.js";

/** Layer 0 identities: session entry seats (`orche`, `mgr`, `pm`, `drt`)
 * that own orchestration and coordination; they are never leaf role ids. */
export {
  CANONICAL_ROLE_IDS,
  COORDINATOR_SEAT,
  LAYER0_IDENTITIES,
  DELEGATING_IDENTITIES,
  ROLE_MAPPING,
  type Layer0Identity,
  type RoleMappingEntry,
};

/** A role family that MUST resolve to one shared reference file
 * (mstar-roles § Maintenance Rules). */
export type RoleFamily = { family: string; memberIds: readonly string[] };

export const SHARED_FAMILIES: readonly RoleFamily[] = [
  { family: "fullstack-dev", memberIds: ["fullstack-dev", "fullstack-dev-2"] },
];

/** Dev-track parameter row (mstar-roles § Parameter Table (SSOT) — dev
 * track). */
export type DevTrackParam = { roleId: string; track: "primary" | "parallel_secondary" };

export const DEV_TRACK_PARAMS: readonly DevTrackParam[] = [
  { roleId: "fullstack-dev", track: "primary" },
  { roleId: "fullstack-dev-2", track: "parallel_secondary" },
];
