import type { RunningView, StartViewOptions } from "./view/server.js";

/**
 * The view workbench HTTP server on demand. Loading the view family must not
 * evaluate the server, its static read boundary, or the inlined workbench
 * assets; they load on the first call that actually serves a workbench.
 */
export async function startView(
  options: StartViewOptions,
): Promise<RunningView> {
  return (await import("./view/server.js")).startView(options);
}
