import { afterEach, describe, expect, test } from "bun:test";
import { IDENTITY_CHANNELS, cliEnv, clearIdentityChannels, restoreIdentityChannels } from "./harness";

const originalSessionIdentity = process.env.MSTAR_SESSION_IDENTITY;

afterEach(() => {
  if (originalSessionIdentity === undefined) delete process.env.MSTAR_SESSION_IDENTITY;
  else process.env.MSTAR_SESSION_IDENTITY = originalSessionIdentity;
});

describe("harness identity channel isolation", () => {
  test("IDENTITY_CHANNELS includes MSTAR_SESSION_IDENTITY", () => {
    expect(IDENTITY_CHANNELS).toContain("MSTAR_SESSION_IDENTITY");
  });

  test("cliEnv strips ambient MSTAR_SESSION_IDENTITY while extra can add or delete it", () => {
    process.env.MSTAR_SESSION_IDENTITY = "drt";
    const scrubbed = cliEnv();
    expect(Object.hasOwn(scrubbed, "MSTAR_SESSION_IDENTITY")).toBe(false);
    expect(scrubbed.MSTAR_SESSION_IDENTITY).toBeUndefined();
    expect(cliEnv({ MSTAR_SESSION_IDENTITY: "pm" }).MSTAR_SESSION_IDENTITY).toBe("pm");
    expect(Object.hasOwn(cliEnv({ MSTAR_SESSION_IDENTITY: undefined }), "MSTAR_SESSION_IDENTITY")).toBe(false);
  });

  test("clearIdentityChannels deletes MSTAR_SESSION_IDENTITY", () => {
    process.env.MSTAR_SESSION_IDENTITY = "pm";
    clearIdentityChannels();
    expect(Object.hasOwn(process.env, "MSTAR_SESSION_IDENTITY")).toBe(false);
  });

  test("restoreIdentityChannels restores the MSTAR_SESSION_IDENTITY after clear", () => {
    process.env.MSTAR_SESSION_IDENTITY = "pm";
    restoreIdentityChannels();
    const restored = process.env.MSTAR_SESSION_IDENTITY;
    process.env.MSTAR_SESSION_IDENTITY = "zzz";
    clearIdentityChannels();
    restoreIdentityChannels();
    expect(process.env.MSTAR_SESSION_IDENTITY).toBe(restored);
  });
});
