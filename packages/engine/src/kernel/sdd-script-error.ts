/**
 * A caller-correctable script failure: the message is the operator-facing
 * reason and `exitCode` is the process status the CLI has always reported for
 * it (2 for a usage error). It is a plain `Error` subclass with no imports, so
 * it belongs to the kernel: the workflow domain and the command transport both
 * raise and catch it, and neither should have to initialize the other to name
 * the type.
 */
export class SddScriptError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode: number) {
    super(message);
    this.name = "SddScriptError";
    this.exitCode = exitCode;
  }
}
