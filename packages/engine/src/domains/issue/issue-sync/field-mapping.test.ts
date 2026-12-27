import { describe, expect, test } from "bun:test";
import { dispositionOfState, isTerminalDisposition, milestoneStatusOfState } from "./field-mapping.js";

describe("native state to local disposition", () => {
  test("open, completed, canceled and retired states map semantically", () => {
    expect(dispositionOfState("open")).toBe("open");
    expect(dispositionOfState("Todo")).toBe("open");
    expect(dispositionOfState("in progress")).toBe("open");
    expect(dispositionOfState("closed")).toBe("resolved");
    expect(dispositionOfState("Done")).toBe("resolved");
    expect(dispositionOfState("Completed")).toBe("resolved");
    expect(dispositionOfState("Canceled")).toBe("waived");
    expect(dispositionOfState("duplicate")).toBe("duplicate");
    expect(dispositionOfState("superseded")).toBe("superseded");
    expect(dispositionOfState("archived")).toBe("obsolete");
    expect(dispositionOfState("something-new")).toBe("open");
  });

  test("terminal dispositions are the five settled values", () => {
    expect(isTerminalDisposition("open")).toBe(false);
    for (const disposition of ["resolved", "waived", "duplicate", "superseded", "obsolete"] as const) {
      expect(isTerminalDisposition(disposition)).toBe(true);
    }
  });
});

describe("native milestone state to local status", () => {
  test("planned, active, delivered and dropped map semantically", () => {
    expect(milestoneStatusOfState("open")).toBe("planned");
    expect(milestoneStatusOfState("planned")).toBe("planned");
    expect(milestoneStatusOfState("active")).toBe("active");
    expect(milestoneStatusOfState("in progress")).toBe("active");
    expect(milestoneStatusOfState("closed")).toBe("delivered");
    expect(milestoneStatusOfState("completed")).toBe("delivered");
    expect(milestoneStatusOfState("canceled")).toBe("dropped");
    expect(milestoneStatusOfState("archived")).toBe("dropped");
  });
});
