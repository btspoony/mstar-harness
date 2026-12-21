/**
 * Two navigation controls that must agree with the route contract, and did not.
 *
 * Both are cheap to state as behaviour because the route module already owns the
 * rule: the breadcrumb and Escape are one move from two places, and Escape means
 * "one step out" only where there is a step out.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { escapeTarget, parentAddress, parseRoute } from "./route";

const mainSource = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "main.tsx"), "utf8");

describe("F4: the breadcrumb and Escape are the same move", () => {
  test("a retired project route lands on Overview and has no step out", () => {
    const address = parseRoute("#project/engine?severity=high");
    expect(address.route).toEqual({ name: "overview" });
    expect(escapeTarget(address)).toBeNull();
    expect(parentAddress(address)).toBeNull();
  });

  test("the shell has no project detail back handler", () => {
    expect(mainSource).not.toContain('navigate({ name: "projects" }');
    expect(mainSource).not.toContain('name: "project"');
  });
});

describe("F5: Escape means one step out, only where there is a step out", () => {
  test("on a detail it navigates to the parent with the query preserved", () => {
    const target = escapeTarget(parseRoute("#issue/I-1?severity=high"));
    expect(target?.route).toEqual({ name: "issues" });
    expect(target?.query).toBe("severity=high");
  });

  test("in a list's search box it does nothing", () => {
    expect(escapeTarget(parseRoute("#issues?q=tone"))).toBeNull();
    expect(escapeTarget(parseRoute("#milestones"))).toBeNull();
    expect(escapeTarget(parseRoute("#runtime/workflows"))).toBeNull();
    expect(escapeTarget(parseRoute("#runtime/iterations"))).toBeNull();
    expect(escapeTarget(parseRoute("#overview"))).toBeNull();
  });

  test("the shell's Escape handler delegates to `escapeTarget` and guards a null target (source pin)", () => {
    // see packages/cli/web/route.ts - the step-out rule is that module's; this suite has
    // no DOM host, so it pins main.tsx's call into `escapeTarget` rather than driving a
    // key event through a rendered shell.
    expect(mainSource).toMatch(/escapeTarget\(address,\s*openedFrom\(\)\)/);
    expect(mainSource).toContain("if (target === null) return;");
  });
});
