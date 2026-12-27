/**
 * note: The strict JSON document shapes the remote `--input` flags carry, published as
 * `payloadSchemas.inputDocument` by `mstar schema --command <id>` and named by the option
 * help. The ONE owner of these shapes is the engine (`remote-documents` in
 * `@mstar-harness/engine/collaboration`): this module only re-exports the engine-owned schemas, so the
 * published descriptors can never drift from the document the engine's runtime parsers enforce.
 */
export { remoteBindDocumentSchema, remoteObserveDocumentSchema, remoteSnapshotSchema } from "@mstar-harness/engine/collaboration";
