import { describe, expect, test } from "bun:test";
import { redactDiagnosticText, redactSecrets } from "../src/kernel/redaction.js";
import { redactVerificationSecrets } from "../src/domains/workflow/verification-shared.js";

const LINEAR_KEY = `lin_api_${"a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0"}`;
const BEARER = "tok-9f8e7d6c5b4a3210";
const USERINFO = "svc-user:s3cr3t-pass";

const sharedCases: ReadonlyArray<{ name: string; input: string; secrets: readonly string[] }> = [
  { name: "authorization bearer", input: `curl -H "Authorization: Bearer ${BEARER}" https://api.example.com`, secrets: [BEARER] },
  { name: "quoted authorization bearer", input: `Authorization: Bearer "${BEARER}"`, secrets: [BEARER] },
  { name: "single-quoted authorization bearer", input: `Authorization: Bearer '${BEARER}'`, secrets: [BEARER] },
  { name: "url userinfo", input: `https://${USERINFO}@example.com/hook`, secrets: [USERINFO] },
  {
    name: "username-only url userinfo",
    input: "https://npm_fixtureToken1234567890@registry.example.com/",
    secrets: ["npm_fixtureToken1234567890"],
  },
  { name: "linear api key", input: `found ${LINEAR_KEY} in logs`, secrets: [LINEAR_KEY] },
];

const diagnosticOnlyCases: ReadonlyArray<{ name: string; input: string; secrets: readonly string[] }> = [
  { name: "bare bearer", input: `request failed Bearer ${BEARER}`, secrets: [BEARER] },
  { name: "quoted bare bearer", input: `request failed Bearer "${BEARER}"`, secrets: [BEARER] },
  { name: "short env assignments", input: `API_KEY=topsecret MY_TOKEN="a b" TOKEN="abc" PASSWORD='xyz'`, secrets: ["topsecret", "a b", "abc", "xyz"] },
  { name: "lowercase and mixed-case assignments", input: `api_key=shortval token=abc123 password="xyz" myToken=short`, secrets: ["shortval", "abc123", "xyz", "short"] },
];

const stripMarkers = (text: string): string => text.replace(/\[REDACTED[^\]]*\]/g, "");

describe("redactVerificationSecrets", () => {
  test.each(sharedCases)("matches kernel redaction for %s without leaking raw secrets", ({ input, secrets }) => {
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

  test.each(diagnosticOnlyCases)("restores verification redaction for %s without leaking raw secrets", ({ input, secrets }) => {
    const verification = redactVerificationSecrets(input);
    for (const secret of secrets) expect(verification).not.toContain(secret);
    expect(verification).toContain("[REDACTED]");
    expect(verification).not.toContain("[REDACTED ");
  });

  test("leaves username-only SSH URLs untouched in shared and diagnostic redaction", () => {
    for (const sshUrl of ["remote=ssh://git@github.com/org/repo.git", "remote=ssh://git@host"]) {
      expect(redactSecrets(sshUrl)).toEqual({ text: sshUrl, findings: [] });
      expect(redactVerificationSecrets(sshUrl)).toBe(sshUrl);
      expect(redactDiagnosticText(sshUrl)).toBe(sshUrl);
    }
  });

  test("redacts username-only HTTPS tokens in diagnostic redaction", () => {
    const url = "https://npm_fixtureToken1234567890@registry.example.com/";
    expect(redactDiagnosticText(`fetch failed for ${url}`)).toBe("fetch failed for https://[REDACTED]@registry.example.com/");
    expect(redactDiagnosticText(`fetch failed for ${url}`)).not.toContain("npm_fixtureToken1234567890");
  });

  test("redacts empty-username HTTPS URL passwords in shared and diagnostic redaction", () => {
    const url = "https://:s3cr3t-pass@example.com/x";
    expect(redactSecrets(url)).toEqual({
      text: "https://[REDACTED url-userinfo@1]@example.com/x",
      findings: [{ line: 1, type: "url-userinfo" }],
    });
    expect(redactVerificationSecrets(url)).toBe("https://[REDACTED]@example.com/x");
    expect(redactDiagnosticText(url)).toBe("https://[REDACTED]@example.com/x");
  });

  test("keeps prose mention of Bearer tokens outside shared redaction findings", () => {
    const prose = "Bearer tokens must be redacted";
    expect(redactSecrets(prose)).toEqual({ text: prose, findings: [] });
  });

  test.each([
    ['PASSWORD="first-line\nsecond-line"', ["first-line", "second-line"]],
    ["TOKEN='alpha\nbeta'", ["alpha", "beta"]],
    ['PASSWORD="first\\"line\nsecond"', ["first", "line", "second"]],
  ])("redacts multiline quoted diagnostic assignments for %s", (input, secrets) => {
    const verification = redactVerificationSecrets(input);
    const diagnostic = redactDiagnosticText(input);
    for (const secret of secrets) {
      expect(verification).not.toContain(secret);
      expect(diagnostic).not.toContain(secret);
    }
    expect(verification).toContain("[REDACTED]");
    expect(diagnostic).toBe(verification);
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
