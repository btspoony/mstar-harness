export type HookStatusUpdate = {
  state: "idle" | "working" | "done" | "blocked" | "error";
  kind?: "permission" | "question" | "auth";
  title?: string;
  msg?: string;
};

type HookStatusSink = { write(chunk: string): unknown; close?(): void };

type HookStatusIo = {
  env?: Readonly<Record<string, string | undefined>>;
  write?: (chunk: string) => unknown;
  openTty?: () => HookStatusSink | null;
  stderr?: { isTTY?: boolean; write(chunk: string): unknown };
};

export function encodeHookStatus(update: HookStatusUpdate): string;
export function emitHookStatus(update: HookStatusUpdate, io?: HookStatusIo): void;
