import { closeSync, openSync, writeSync } from "node:fs";

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;

function capUtf8(value, maxBytes) {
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

function encodeText(value, maxBytes) {
  const clean = value.replace(CONTROL_CHARACTERS, "");
  return Buffer.from(capUtf8(clean, maxBytes), "utf8").toString("base64");
}

export function encodeHookStatus(update) {
  const pairs = ["id=mstar/hook", "app=mstar", `state=${update.state}`];
  if (update.state === "blocked" && update.kind !== undefined) pairs.push(`kind=${update.kind}`);
  if (update.title !== undefined) pairs.push(`title=${encodeText(update.title, 192)}`);
  if (update.msg !== undefined) pairs.push(`msg=${encodeText(update.msg, 2048)}`);
  return `\x1b]7501;${pairs.join(":")}\x1b\\`;
}

function openTty() {
  const fd = openSync("/dev/tty", "w");
  return {
    write(chunk) { writeSync(fd, chunk); },
    close() { closeSync(fd); },
  };
}

export function emitHookStatus(update, io = {}) {
  const env = io.env ?? process.env;
  if (!env.REX_BLOCK || env.MSTAR_REX_STATUS === "0" || env.MSTAR_REX_STATUS === "off") return;
  const payload = encodeHookStatus(update);
  try {
    if (io.write !== undefined) {
      io.write(payload);
      return;
    }
    let tty;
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
