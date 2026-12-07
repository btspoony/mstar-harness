import { spawn } from "node:child_process";

export type DeliveryCommandSpawn = typeof spawn;

let commandSpawn: DeliveryCommandSpawn = spawn;

export function deliveryCommandSpawn(): DeliveryCommandSpawn {
  return commandSpawn;
}

/** Substitute the final-command process boundary so a test can pin leader-exit timing. */
export function setDeliveryCommandSpawnForTest(spawner: DeliveryCommandSpawn | undefined): void {
  commandSpawn = spawner ?? spawn;
}
