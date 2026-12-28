import { describe, expect, test } from "bun:test";
import { openBrowserBounded, planBrowserOpen } from "../src/browser-opener.js";

const QUERY_URL = "http://127.0.0.1:3210/view?file=README.md&token=abc123";

describe("planBrowserOpen", () => {
  test("win32 passes a URL containing & as one argv entry without cmd.exe", () => {
    const plan = planBrowserOpen(QUERY_URL, "win32");
    expect(plan.command.toLowerCase()).not.toContain("cmd");
    expect(plan.args).toContain(QUERY_URL);
    expect(plan.args.filter((arg) => arg === QUERY_URL)).toHaveLength(1);
    expect(plan.args.join(" ")).not.toContain("/c");
  });

  test("darwin and linux openers pass the full URL as the only argument", () => {
    expect(planBrowserOpen(QUERY_URL, "darwin")).toEqual({ command: "open", args: [QUERY_URL] });
    expect(planBrowserOpen(QUERY_URL, "linux")).toEqual({ command: "xdg-open", args: [QUERY_URL] });
  });

  test("rejects non-http(s) protocols and malformed URLs", async () => {
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "ftp://example.com/x", "not a url"]) {
      expect(() => planBrowserOpen(url, "win32")).toThrow(/cannot open browser/);
      const error = await openBrowserBounded(url).catch((reason: unknown) => reason);
      expect(error).toMatchObject({ code: "capability.browser.unavailable" });
    }
  });
});
