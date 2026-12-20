import { closeSync, openSync, writeSync } from "node:fs";
import type { CommandEffect, CommandEnvelope } from "@mstar-harness/commands/lazy";

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;
const TERMINAL_COMMANDS: Readonly<Record<string, true>> = {
  "plan.done": true,
  "workflow.close": true,
  "iteration.close": true,
};

export type RexStatusUpdate = {
  state: "idle" | "working" | "done" | "blocked" | "error";
  kind?: "permission" | "question" | "auth";
  title?: string;
  msg?: string;
};

type RexStatusSink = { write(chunk: string): unknown; close?(): void };

type RexStatusIo = {
  env?: Readonly<Record<string, string | undefined>>;
  write?: (chunk: string) => unknown;
  openTty?: () => RexStatusSink | null;
  stderr?: { isTTY?: boolean; write(chunk: string): unknown };
};

function capUtf8(value: string, maxBytes: number): string {
  let bytes = 0;
  let end = 0;
  for (const character of value) {
    const size = Buffer.byteLength(character, "utf8");
    if (bytes + size > maxBytes) break;
    bytes += size;
    end += character.length;
  }
  return value.slice(0, end);
}

function encodeText(value: string, maxBytes: number): string {
  const clean = value.replace(CONTROL_CHARACTERS, "");
  return Buffer.from(capUtf8(clean, maxBytes), "utf8").toString("base64");
}

export function encodeRexStatus(update: RexStatusUpdate, id: string): string {
  const pairs = [`id=${id}`, "app=mstar", `state=${update.state}`];
  if (update.state === "blocked" && update.kind !== undefined) pairs.push(`kind=${update.kind}`);
  if (update.title !== undefined) pairs.push(`title=${encodeText(update.title, 192)}`);
  if (update.msg !== undefined) pairs.push(`msg=${encodeText(update.msg, 2048)}`);
  return `\x1b]7501;${pairs.join(":")}\x1b\\`;
}

function openTty(): RexStatusSink {
  const fd = openSync("/dev/tty", "w");
  return {
    write(chunk: string) { writeSync(fd, chunk); },
    close() { closeSync(fd); },
  };
}

export function emitRexStatus(update: RexStatusUpdate, io: RexStatusIo = {}): void {
  const env = io.env ?? process.env;
  if (!env.REX_BLOCK || env.MSTAR_REX_STATUS === "0" || env.MSTAR_REX_STATUS === "off") return;
  const payload = encodeRexStatus(update, "mstar");
  try {
    if (io.write !== undefined) {
      io.write(payload);
      return;
    }
    let tty: RexStatusSink | null;
    try {
      tty = (io.openTty ?? openTty)();
    } catch {
      tty = null;
    }
    if (tty !== null) {
      try {
        tty.write(payload);
      } catch {
      } finally {
        try { tty.close?.(); } catch {}
      }
      return;
    }
    const stderr = io.stderr ?? process.stderr;
    if (stderr.isTTY === true) {
      try { stderr.write(payload); } catch {}
    }
  } catch {
  }
}

export function cliStatusForEnvelope(
  commandId: string,
  envelope: CommandEnvelope,
  effects: readonly CommandEffect[],
): RexStatusUpdate | undefined {
  if (envelope.status !== "ok") return { state: envelope.status === "error" ? "error" : "blocked" };
  if (TERMINAL_COMMANDS[commandId] === true) return { state: "done" };
  if (effects.includes("write")) return { state: "idle" };
  return undefined;
}
