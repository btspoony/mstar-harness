import { describe, expect, test } from "bun:test";
import { decodeMarker, encodeMarker } from "./marker.js";

const BUNDLE = { uri: "file:///tmp/bundle.tar.gz", sha256: "a".repeat(64) };

describe("encodeMarker / decodeMarker", () => {
  test("round-trips the local id with and without a bundle pointer", () => {
    expect(encodeMarker({ localId: "I-000123" })).toBe("<!-- mstar:issue id=I-000123 -->");
    const withBundle = encodeMarker({ localId: "I-000123", bundle: BUNDLE });
    expect(withBundle).toBe(`<!-- mstar:issue id=I-000123 bundle=${BUNDLE.uri} sha256=${BUNDLE.sha256} -->`);
    expect(decodeMarker(withBundle)).toEqual({ localId: "I-000123", bundle: BUNDLE });
  });

  test("decodes only the marker on the last line of a body", () => {
    const marker = encodeMarker({ localId: "I-1", bundle: BUNDLE });
    const body = "## Impact\n\nit breaks\n\n## Acceptance\n\nit works\n\n" + marker;
    expect(decodeMarker(body)).toEqual({ localId: "I-1", bundle: BUNDLE });
    expect(decodeMarker("body\n\n" + marker + "\n\ntrailing prose")).toBeNull();
    expect(decodeMarker("quoted " + marker + "\n\n" + encodeMarker({ localId: "I-2" }))).toEqual({ localId: "I-2" });
  });

  test("no marker, legacy mstar-sync markers and malformed markers decode to null", () => {
    expect(decodeMarker(null)).toBeNull();
    expect(decodeMarker(undefined)).toBeNull();
    expect(decodeMarker("## Impact\n\nno marker here")).toBeNull();
    expect(decodeMarker("body\n\n<!-- mstar-sync: repo=acme/widgets; local=I-1; author=Ada -->")).toBeNull();
    expect(decodeMarker("body\n\n<!-- mstar:issue -->")).toBeNull();
    expect(decodeMarker("body\n\n<!-- mstar:issue bundle=" + BUNDLE.uri + " -->")).toBeNull();
    expect(decodeMarker("body\n\n<!-- mstar:issue id=I-1 bundle=" + BUNDLE.uri + " -->")).toBeNull();
    expect(decodeMarker("body\n\n<!-- mstar:issue id=I-1 bundle=" + BUNDLE.uri + " sha256=xyz -->")).toBeNull();
    expect(decodeMarker("body\n\n<!-- mstar:issue id=I-1 unknown=1 -->")).toBeNull();
  });

  test("encodeMarker refuses hostile fields with sync.invalid-input and recovery", () => {
    const cases: Array<{ fields: Parameters<typeof encodeMarker>[0]; token: string }> = [
      { fields: { localId: "I-1 --> Evil" }, token: "localId" },
      { fields: { localId: "I 1" }, token: "localId" },
      { fields: { localId: "I-1\nlocal=I-2" }, token: "localId" },
      { fields: { localId: "" }, token: "localId" },
      { fields: { localId: "I-1", bundle: { uri: "file:///tmp/a b.tar.gz", sha256: BUNDLE.sha256 } }, token: "bundle" },
      { fields: { localId: "I-1", bundle: { uri: "file:///tmp/a.tar.gz", sha256: "not-hex" } }, token: "sha256" },
    ];
    for (const entry of cases) {
      let thrown: unknown;
      try {
        encodeMarker(entry.fields);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toMatchObject({ code: "sync.invalid-input" });
      const message = (thrown as Error).message;
      expect(message).toContain(entry.token);
      expect(message).toContain("mstar issue-sync pending");
    }
  });
});
