import { createHash } from "node:crypto";

/**
 * The identity of ONE composite reservation: this execution authority
 * generation plus the caller's operation id.
 */
export type ReservationKey = Readonly<{ executionStoreId: string; executionEpoch: number; operationId: string }>;

/**
 * The stable outbox operation id of one composite, deterministically derived
 * from the reservation key so retries always find the same provider intent.
 */
export function remoteCompositeOperationId(key: ReservationKey): string {
  return derivedOperationUuid(`remote-composite:${key.executionStoreId}:${String(key.executionEpoch)}:${key.operationId}`);
}

/**
 * The outbox operation id of ONE entry of a multi-entry composite.
 */
export function remoteCompositeEntryOperationId(key: ReservationKey, index: number): string {
  return derivedOperationUuid(
    `remote-composite-entry:${key.executionStoreId}:${String(key.executionEpoch)}:${key.operationId}:${String(index)}`,
  );
}

/** Derive a deterministic v4-shaped UUID from arbitrary input material. */
export function derivedOperationUuid(material: string): string {
  const bytes = createHash("sha256").update(material, "utf8").digest();
  const hex = Buffer.from(bytes.subarray(0, 16)).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
