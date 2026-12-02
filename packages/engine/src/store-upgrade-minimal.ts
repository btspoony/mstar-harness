export {
  advanceSchemaWithGeneratedAttestation,
  importExecutionMinimal,
  upgradeStoreMinimal,
  type MinimalImportResult,
  type MinimalStoreUpgradeResult,
} from "./execution-minimal-import.js";

/**
 * The upgrade pre-write guard: a prepared legacy composite reservation refuses
 * before either file is touched. Re-exported for the `store upgrade` entry
 * (the migration runner keeps its own pre-write check inside the batch).
 */
export { assertNoOpenCompositeReservations, type OpenCompositeReservation } from "./store-db.js";
