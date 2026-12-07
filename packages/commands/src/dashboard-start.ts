import type { RunningDashboard, StartDashboardOptions } from "./dashboard/index.js";

/**
 * The dashboard loopback server on demand. `startDashboard` stays a function
 * (not a lazy binding of the whole `./dashboard/index.js` module) so its type
 * is the module's own and callers keep one awaiting contract. Loading the
 * barrel therefore no longer evaluates the HTTP server, its static read
 * boundary, or the inlined web assets — they load on the first call that
 * actually serves a dashboard.
 */
export async function startDashboard(
  options: StartDashboardOptions,
): Promise<RunningDashboard> {
  return (await import("./dashboard/index.js")).startDashboard(options);
}
