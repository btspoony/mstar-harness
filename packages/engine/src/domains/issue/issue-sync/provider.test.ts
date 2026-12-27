import { describe, expect, test } from "bun:test";
import type { NativeIssueRecord, NativeMilestoneRecord, ProviderWritePayload } from "./provider.js";

const FORBIDDEN = ["token", "accesstoken", "apikey", "secret", "authorization", "bearer", "credential"];

function credentialFree(value: object): boolean {
  return Object.keys(value).every((key) => !FORBIDDEN.some((forbidden) => key.toLowerCase().includes(forbidden)));
}

describe("the provider-neutral record shapes are credential-free", () => {
  test("neither native records nor a push payload carry a credential field", () => {
    const issue: NativeIssueRecord = {
      kind: "issue",
      provider: "github",
      externalId: "900000002",
      title: "t",
      body: "d",
      state: "open",
      updatedAt: "2026-10-31T00:00:00Z",
      url: "https://github.com/acme/widgets/issues/2",
    };
    const milestone: NativeMilestoneRecord = {
      kind: "milestone",
      provider: "linear",
      externalId: "ms-1",
      name: "M1",
      state: "active",
      updatedAt: "2026-10-31T00:00:00Z",
    };
    const payload: ProviderWritePayload = { title: "t", body: "d", state: "open" };
    expect(credentialFree(issue)).toBe(true);
    expect(credentialFree(milestone)).toBe(true);
    expect(credentialFree(payload)).toBe(true);
  });
});
