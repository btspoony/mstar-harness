/**
 * The shared status vocabulary: severity, disposition, and milestone tone mapping.
 */
import { describe, expect, test } from "bun:test";

import {
  dispositionTone,
  milestoneStatusTone,
  severityTone,
} from "./status.ts";

describe("tone mapping keeps the label as the signal", () => {
  test("severity: critical/high are danger, the rest neutral", () => {
    expect(severityTone("critical")).toBe("danger");
    expect(severityTone("medium")).toBe("neutral");
  });

  test("disposition: green is resolved only", () => {
    expect(dispositionTone("resolved")).toBe("success");
    for (const retired of ["waived", "duplicate", "superseded", "obsolete"] as const) {
      expect(dispositionTone(retired)).toBe("purple");
    }
    expect(dispositionTone("open")).toBe("neutral");
  });

  test("a milestone's four states are accent, neutral, success and purple", () => {
    expect(milestoneStatusTone("active")).toBe("accent");
    expect(milestoneStatusTone("planned")).toBe("neutral");
    expect(milestoneStatusTone("delivered")).toBe("success");
    expect(milestoneStatusTone("dropped")).toBe("purple");
  });
});
