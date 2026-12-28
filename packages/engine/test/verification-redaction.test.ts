import { describe, expect, test } from "bun:test";
import { redactSecrets } from "../src/kernel/redaction.js";
import { redactVerificationSecrets } from "../src/domains/workflow/verification-shared.js";

const LINEAR_KEY = `lin_api_${"a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0"}`;
const BEARER = "tok-9f8e7d6c5b4a3210";
const USERINFO = "svc-user:s3cr3t-pass";

const cases: ReadonlyArray<{ name: string; input: string; secrets: readonly string[] }> = [
  { name: "authorization bearer", input: `curl -H "Authorization: Bearer ${BEARER}" https://api.example.com`, secrets: [BEARER] },
  { name: "bare bearer", input: `request failed Bearer ${BEARER}`, secrets: [BEARER] },
  { name: "env assignments", input: `API_KEY=topsecret MY_TOKEN="a b" TOKEN="abc" PASSWORD='xyz'`, secrets: ["topsecret", "a b", "abc", "xyz"] },
  { name: "url userinfo", input: `https://${USERINFO}@example.com/hook`, secrets: [USERINFO] },
  { name: "linear api key", input: `found ${LINEAR_KEY} in logs`, secrets: [LINEAR_KEY] },
];

const stripMarkers = (text: string): string => text.replace(/\[REDACTED[^\]]*\]/g, "");

describe("redactVerificationSecrets", () => {
  test.each(cases)("matches kernel redaction for %s without leaking raw secrets", ({ input, secrets }) => {
    const unified = redactSecrets(input);
    const verification = redactVerificationSecrets(input);
    for (const secret of secrets) {
      expect(unified.text).not.toContain(secret);
      expect(verification).not.toContain(secret);
    }
    expect(verification).toContain("[REDACTED]");
    expect(verification).not.toContain("[REDACTED ");
    expect(stripMarkers(verification)).toBe(stripMarkers(unified.text));
  });

  test("keeps surrounding diagnostic text while redacting credentials", () => {
    const redacted = redactVerificationSecrets(`curl -H "Authorization: Bearer ${BEARER}" https://${USERINFO}@example.com/hook`);
    expect(redacted).toContain("curl -H");
    expect(redacted).toContain("Authorization: Bearer [REDACTED]");
    expect(redacted).toContain("https://[REDACTED]@example.com/hook");
    expect(redacted).not.toContain(BEARER);
    expect(redacted).not.toContain(USERINFO);
  });
});
