/** Typed refusal for the file-native run ledger; no SQLite and no store context. */
export class RunError extends Error {
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "RunError";
    this.code = code;
    this.details = details;
  }
}
