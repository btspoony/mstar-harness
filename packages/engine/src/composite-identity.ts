import { createHash } from "node:crypto";

/**
 * The identity of ONE composite reservation: this execution authority
 * generation plus the caller's operation id. Shared by the composite writers
 * (which reserve and freeze under it) and the remote lane (which must resolve a
 * frozen provider intent back to the reservation that owns it).
 */
export type ReservationKey = Readonly<{ executionStoreId: string; executionEpoch: number; operationId: string }>;

/**
 * note: The stable outbox operation id of one composite. An execution operation id is not a
 * provider UUID, so the composite's single provider intent is addressed by a UUID derived from
 * the reservation key: the same reservation always finds the same intent.
 */
export function remoteCompositeOperationId(key: ReservationKey): string {
  return derivedOperationUuid(`remote-composite:${key.executionStoreId}:${String(key.executionEpoch)}:${key.operationId}`);
}

/**
 * note: The outbox operation id of ONE entry of a multi-entry composite (a residual-add freezes one
 * genesis intent per entry). Deterministic from the reservation key and the entry index, so a retry
 * finds that entry's intent instead of minting a second identity.
 */
export function remoteCompositeEntryOperationId(key: ReservationKey, index: number): string {
  return derivedOperationUuid(
    `remote-composite-entry:${key.executionStoreId}:${String(key.executionEpoch)}:${key.operationId}:${String(index)}`,
  );
}

export function derivedOperationUuid(material: string): string {
  const bytes = createHash("sha256").update(material, "utf8").digest();
  const hex = Buffer.from(bytes.subarray(0, 16)).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
