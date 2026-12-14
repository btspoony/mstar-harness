/**
 * Store/collaboration (group B) navigation fixture matrix.
 *
 * Fill PROBES for every GROUP_IDS entry using the shared fixture helper
 * (./fixture-matrix.test-support.ts) and call defineGroupMatrix(GROUP_IDS, PROBES)
 * once every command's ok/refused outcome executes emitted next[] or proves a
 * concrete no-argv terminal reason. No skipped rows.
 */
import type { Probe } from "./fixture-matrix.test-support.js";

export const GROUP_IDS = [
  "issue-sync.pending",
  "issue-sync.apply",
  "issue-sync.ingest",
  "store.init",
  "store.upgrade",
  "store.migrate",
  "store.backup",
  "store.activate",
  "store.retire",
  "store.composite-abandon",
  "store.collaboration.plan",
  "store.collaboration.apply",
  "store.collaboration.activate",
  "store.collaboration.restore",
  "store.collaboration.adopt",
  "store.collaboration.migrate-export",
  "store.collaboration.withdraw",
  "store.collaboration.remote.status",
  "store.collaboration.remote.bind",
  "store.collaboration.remote.observe",
  "store.collaboration.remote.adopt-issue",
  "store.collaboration.remote.migrate-admit",
  "store.collaboration.remote.migrate-dispatch",
  "store.collaboration.remote.migrate-receipt",
  "store.collaboration.remote.outbox-pending",
  "store.collaboration.remote.outbox-show",
  "store.collaboration.remote.outbox-dispatch",
  "store.collaboration.remote.outbox-receipt",
  "store.collaboration.remote.outbox-reconcile",
  "store.collaboration.remote.outbox-resolve",
  "store.collaboration.remote.outbox-abandon",
] as const;

export const PROBES: Record<string, Probe> = {};
