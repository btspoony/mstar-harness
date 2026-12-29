import { spawn } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";

export type DeliveryCommandSpawn = typeof spawn;
export type DeliverySignalProcess = (pid: number, signal: NodeJS.Signals | 0) => boolean;
export type DeliveryCommandBoundary = {
  spawn: DeliveryCommandSpawn;
  signal: DeliverySignalProcess;
};

const defaultBoundary: DeliveryCommandBoundary = {
  spawn,
  signal: (pid, signal) => process.kill(pid, signal),
};

const invocation = new AsyncLocalStorage<DeliveryCommandBoundary>();

export function currentDeliveryCommandBoundary(): DeliveryCommandBoundary {
  return invocation.getStore() ?? defaultBoundary;
}

/** Scope the final-command process boundary to one invocation; Git probes and other runProcess callers keep their production defaults. */
export function runWithDeliveryCommandBoundary<T>(boundary: DeliveryCommandBoundary, operation: () => T): T {
  return invocation.run(boundary, operation);
}
