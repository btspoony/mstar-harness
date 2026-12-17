import { describe, expect, test } from "bun:test";

import { detailReturnTarget, initialAddress } from "./route";

describe("P1: the launch address carries routing only", () => {
  test("an issues hash opens the repository issue list with no project scope", () => {
    const address = initialAddress("#issues");
    expect(address.route).toEqual({ name: "issues" });
    expect(address.query).toBe("");
  });

  test("a milestones hash opens the repository milestones destination", () => {
    expect(initialAddress("#milestones")).toEqual({ route: { name: "milestones" }, query: "" });
  });

  test("an empty hash still lands on Overview", () => {
    expect(initialAddress("")).toEqual({ route: { name: "overview" }, query: "" });
  });

  test("a retired project launch hash lands on Overview, not a project page", () => {
    expect(initialAddress("#project/ui/issues")).toEqual({ route: { name: "overview" }, query: "" });
    expect(initialAddress("#projects")).toEqual({ route: { name: "overview" }, query: "" });
  });
});

describe("P2: a record returns to its list", () => {
  test("the list is the fallback and keeps the filters the reader had", () => {
    const target = detailReturnTarget({ route: { name: "issue", id: "I-1" }, query: "severity=high" });
    expect(target).toEqual({ route: { name: "issues" }, query: "severity=high" });
  });

  test("a project query never returns to a deleted project route", () => {
    const target = detailReturnTarget({ route: { name: "issue", id: "I-1" }, query: "project=engine&severity=high" });
    expect(target?.route).toEqual({ name: "issues" });
  });
});
