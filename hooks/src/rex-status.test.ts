import { afterEach, describe, expect, test } from "bun:test";
import { emitHookStatus, encodeHookStatus } from "./rex-status.mjs";

const OSC_PREFIX = "\x1b]7501;";
const OSC_SUFFIX = "\x1b\\";
const STATUS_ENV = ["REX_BLOCK", "MSTAR_REX_STATUS"] as const;
const originalEnv = new Map(STATUS_ENV.map((key) => [key, process.env[key]]));

type HookStatusUpdate = Parameters<typeof encodeHookStatus>[0];

afterEach(() => {
  for (const key of STATUS_ENV) {
    const value = originalEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function enableStatus(): void {
  process.env.REX_BLOCK = "block-test";
  delete process.env.MSTAR_REX_STATUS;
}

function parseStatus(payload: string): Record<string, string> {
  expect(payload.startsWith(OSC_PREFIX)).toBe(true);
  expect(payload.endsWith(OSC_SUFFIX)).toBe(true);
  const fields: Record<string, string> = {};
  for (const pair of payload.slice(OSC_PREFIX.length, -OSC_SUFFIX.length).split(":")) {
    expect(pair).toMatch(/^[a-z]+=[A-Za-z0-9_.,+/=-]*$/);
    const separator = pair.indexOf("=");
    const key = pair.slice(0, separator);
    expect(fields[key]).toBeUndefined();
    fields[key] = pair.slice(separator + 1);
  }
  return fields;
}

function decodeField(value: string | undefined): string {
  if (value === undefined) throw new Error("missing status text field");
  return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(value, "base64"));
}

const states = ["idle", "working", "done", "blocked", "error"] as const satisfies readonly HookStatusUpdate["state"][];

describe("Rex OSC 7501 hook encoder", () => {
  for (const state of states) {
    test(`encodes the dedicated hook identity and ${state} state`, () => {
      const fields = parseStatus(encodeHookStatus({ state, title: `${state} title`, msg: `${state} message` }));
      expect(fields).toMatchObject({ id: "mstar/hook", app: "mstar", state });
      expect(decodeField(fields.title)).toBe(`${state} title`);
      expect(decodeField(fields.msg)).toBe(`${state} message`);
      expect(fields).not.toHaveProperty("kind");
    });
  }

  for (const kind of ["permission", "question", "auth"] as const) {
    test(`preserves the optional blocked kind ${kind}`, () => {
      const fields = parseStatus(encodeHookStatus({ state: "blocked", kind }));
      expect(fields).toMatchObject({ id: "mstar/hook", app: "mstar", state: "blocked", kind });
    });
  }

  test("strips every control-character range and keeps title and msg single-line", () => {
    const controls = [
      ...Array.from({ length: 0x20 }, (_, code) => String.fromCharCode(code)),
      String.fromCharCode(0x7f),
      ...Array.from({ length: 0x20 }, (_, code) => String.fromCharCode(0x80 + code)),
    ].join("");
    const fields = parseStatus(encodeHookStatus({
      state: "working",
      title: `title${controls}end`,
      msg: `message${controls}end`,
    }));
    expect(decodeField(fields.title)).toBe("titleend");
    expect(decodeField(fields.msg)).toBe("messageend");
  });

  test("caps long title and msg text cleanly without splitting UTF-8", () => {
    const longText = `prefix:${"\u{1F642}".repeat(10_000)}`;
    for (const field of ["title", "msg"] as const) {
      const update: HookStatusUpdate = field === "title"
        ? { state: "working", title: longText }
        : { state: "working", msg: longText };
      const decoded = decodeField(parseStatus(encodeHookStatus(update))[field]);
      expect(decoded.length).toBeGreaterThan(0);
      expect(decoded.length).toBeLessThan(longText.length);
      expect(longText.startsWith(decoded)).toBe(true);
      expect(decoded).not.toContain("\uFFFD");
      expect(decoded).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
    }
  });

  test("encodes non-ASCII text as standard UTF-8 base64", () => {
    const title = "\u8FD0\u884C\u4E2D \u{1F680}";
    const msg = "\u7B49\u5F85\u786E\u8BA4";
    const fields = parseStatus(encodeHookStatus({ state: "working", title, msg }));
    expect(decodeField(fields.title)).toBe(title);
    expect(decodeField(fields.msg)).toBe(msg);
  });
});

describe("Rex OSC 7501 hook emitter", () => {
  test("writes an enabled update to the injected sink without writing stdout", () => {
    const moduleUrl = new URL("./rex-status.mjs", import.meta.url).href;
    const env: Record<string, string | undefined> = { ...process.env, REX_BLOCK: "block-test" };
    delete env.MSTAR_REX_STATUS;
    const probe = Bun.spawnSync(
      [
        process.execPath,
        "-e",
        [
          `import { emitHookStatus } from ${JSON.stringify(moduleUrl)};`,
          `const writes = [];`,
          `emitHookStatus({ state: "working", title: "Working", msg: "hook admitted" }, {`,
          `  write(chunk) { writes.push(chunk); },`,
          `});`,
          `process.stderr.write(JSON.stringify(writes));`,
        ].join("\n"),
      ],
      { env, stdout: "pipe", stderr: "pipe" },
    );
    expect(probe.exitCode, probe.stderr.toString("utf8")).toBe(0);
    expect(probe.stdout.toString("utf8")).toBe("");
    const writes = JSON.parse(probe.stderr.toString("utf8")) as string[];
    expect(writes).toHaveLength(1);
    expect(parseStatus(writes[0]!)).toMatchObject({ id: "mstar/hook", app: "mstar", state: "working" });
  });

  test("uses the injected environment for gating without changing process.env", () => {
    const originalRexBlock = process.env.REX_BLOCK;
    const writes: string[] = [];
    emitHookStatus({ state: "done" }, {
      env: { REX_BLOCK: "injected-block", MSTAR_REX_STATUS: "1" },
      write(chunk: string) { writes.push(chunk); },
    });
    expect(writes).toHaveLength(1);
    expect(parseStatus(writes[0]!)).toMatchObject({ id: "mstar/hook", app: "mstar", state: "done" });
    writes.length = 0;
    emitHookStatus({ state: "done" }, {
      env: { REX_BLOCK: "injected-block", MSTAR_REX_STATUS: "0" },
      write(chunk: string) { writes.push(chunk); },
    });
    expect(writes).toEqual([]);
    expect(process.env.REX_BLOCK).toBe(originalRexBlock);
  });

  for (const value of ["", "1", "on"]) {
    test(`emits when MSTAR_REX_STATUS=${JSON.stringify(value)}`, () => {
      process.env.REX_BLOCK = "block-test";
      process.env.MSTAR_REX_STATUS = value;
      const writes: string[] = [];
      emitHookStatus({ state: "done" }, { write(chunk: string) { writes.push(chunk); } });
      expect(writes).toHaveLength(1);
      expect(parseStatus(writes[0]!)).toMatchObject({ id: "mstar/hook", app: "mstar", state: "done" });
    });
  }

  for (const value of ["0", "off"]) {
    test(`emits nothing when MSTAR_REX_STATUS=${value}`, () => {
      process.env.REX_BLOCK = "block-test";
      process.env.MSTAR_REX_STATUS = value;
      const writes: string[] = [];
      emitHookStatus({ state: "done" }, { write(chunk: string) { writes.push(chunk); } });
      expect(writes).toEqual([]);
    });
  }

  for (const value of [undefined, ""]) {
    test(`emits nothing when REX_BLOCK is ${value === undefined ? "missing" : "empty"}`, () => {
      if (value === undefined) delete process.env.REX_BLOCK;
      else process.env.REX_BLOCK = value;
      delete process.env.MSTAR_REX_STATUS;
      const writes: string[] = [];
      emitHookStatus({ state: "done" }, { write(chunk: string) { writes.push(chunk); } });
      expect(writes).toEqual([]);
    });
  }

  test("prefers an open tty over TTY stderr and closes it", () => {
    enableStatus();
    const ttyWrites: string[] = [];
    const stderrWrites: string[] = [];
    let closed = false;
    emitHookStatus({ state: "working" }, {
      openTty() {
        return {
          write(chunk: string) { ttyWrites.push(chunk); },
          close() { closed = true; },
        };
      },
      stderr: { isTTY: true, write(chunk: string) { stderrWrites.push(chunk); } },
    });
    expect(ttyWrites).toHaveLength(1);
    expect(parseStatus(ttyWrites[0]!)).toMatchObject({ id: "mstar/hook", app: "mstar", state: "working" });
    expect(stderrWrites).toEqual([]);
    expect(closed).toBe(true);
  });

  test("stays silent when no tty opens and stderr is not a TTY", () => {
    enableStatus();
    const stderrWrites: string[] = [];
    emitHookStatus({ state: "working" }, {
      openTty() { return null; },
      stderr: { isTTY: false, write(chunk: string) { stderrWrites.push(chunk); } },
    });
    expect(stderrWrites).toEqual([]);
  });

  test("falls back to TTY stderr when opening the tty fails", () => {
    enableStatus();
    const stderrWrites: string[] = [];
    expect(() => emitHookStatus({ state: "blocked", kind: "permission" }, {
      openTty() { throw Object.assign(new Error("no controlling tty"), { code: "ENXIO" }); },
      stderr: { isTTY: true, write(chunk: string) { stderrWrites.push(chunk); } },
    })).not.toThrow();
    expect(stderrWrites).toHaveLength(1);
    expect(parseStatus(stderrWrites[0]!)).toMatchObject({
      id: "mstar/hook",
      app: "mstar",
      state: "blocked",
      kind: "permission",
    });
  });

  test("swallows tty and stderr write errors", () => {
    enableStatus();
    expect(() => emitHookStatus({ state: "done" }, {
      openTty() {
        return {
          write() { throw Object.assign(new Error("tty write failed"), { code: "EIO" }); },
          close() { throw Object.assign(new Error("tty close failed"), { code: "EIO" }); },
        };
      },
      stderr: { isTTY: true, write() { throw Object.assign(new Error("stderr write failed"), { code: "EIO" }); } },
    })).not.toThrow();
    expect(() => emitHookStatus({ state: "done" }, {
      openTty() { return null; },
      stderr: { isTTY: true, write() { throw Object.assign(new Error("stderr write failed"), { code: "EIO" }); } },
    })).not.toThrow();
  });

  test("swallows injected sink write errors", () => {
    enableStatus();
    expect(() => emitHookStatus({ state: "done" }, {
      write() { throw Object.assign(new Error("sink unavailable"), { code: "EACCES" }); },
    })).not.toThrow();
  });
});
