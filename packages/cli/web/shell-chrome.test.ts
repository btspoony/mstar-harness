/**
 * see packages/cli/web/shell-chrome.test.ts - The shell's chrome: its navigation entries, its skip link, its footer.
 *
 * These live outside any component because the defects they close are not render
 * bugs — they are "the wrong string" and "the wrong thing on click", and both are
 * cheaper to pin as behaviour than to re-derive by eye.
 */
import { describe, expect, test } from "bun:test";

import { copyFor } from "@mstar-harness/ui";

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  NAV_DESTINATIONS,
  isNavDestination,
  navItemFor,
  navRoute,
  returnLabel,
  shellChrome,
  skipToMain,
} from "./shell-chrome";

const mainSource = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "main.tsx"), "utf8");

/** A main landmark stand-in: only `focus()` matters to the skip link. */
function fakeMain() {
  let focused = false;
  return {
    focus: (): void => {
      focused = true;
    },
    get focused(): boolean {
      return focused;
    },
  };
}

describe("the skip link moves focus, it does not navigate", () => {
  test("clicking it focuses the main landmark and cancels the hash navigation", () => {
    let prevented = false;
    const main = fakeMain();
    skipToMain({ preventDefault: () => (prevented = true) }, () => main);
    expect(prevented).toBe(true);
    expect(main.focused).toBe(true);
  });

  test("with no landmark mounted it cancels the navigation and does nothing else", () => {
    let prevented = false;
    skipToMain({ preventDefault: () => (prevented = true) }, () => null);
    expect(prevented).toBe(true);
  });
});

describe("the navigation entries are the product's, in the product's language", () => {
  test("Overview, Issues, Milestones and Runtime are the nav entries", () => {
    expect(NAV_DESTINATIONS).toEqual(["overview", "issues", "milestones", "runtime"]);
    expect(NAV_DESTINATIONS).not.toContain("projects");
  });

  test("every entry is labelled from the dictionary, in both languages", () => {
    for (const locale of ["en", "zh"] as const) {
      const chrome = shellChrome(copyFor(locale));
      expect(chrome.navItems.map((item) => item.id)).toEqual([...NAV_DESTINATIONS]);
      for (const item of chrome.navItems) expect(item.label).not.toBe("");
    }
    const zh = shellChrome(copyFor("zh"));
    expect(zh.navItems.map((item) => item.label)).not.toEqual(
      NAV_DESTINATIONS.map((id) => id[0]!.toUpperCase() + id.slice(1)),
    );
  });

  test("Runtime's entry wears its screen's own title", () => {
    for (const locale of ["en", "zh"] as const) {
      const copy = copyFor(locale);
      const runtime = shellChrome(copy).navItems.find((item) => item.id === "runtime");
      expect(runtime?.label).toBe(copy.runtime.pageTitle);
      expect(runtime?.label.trim()).not.toBe("");
    }
  });

  test("every entry routes to its own destination", () => {
    for (const id of NAV_DESTINATIONS) {
      expect(navRoute(id).name).toBe(id);
      expect(navItemFor(navRoute(id))).toBe(id);
    }
    expect(isNavDestination("not-a-destination")).toBe(false);
    expect(isNavDestination("projects")).toBe(false);
  });

  test("no English shell string survives a Chinese render", () => {
    const en = shellChrome(copyFor("en"));
    const zh = shellChrome(copyFor("zh"));
    const englishStrings = [
      en.skipLink,
      en.footer,
      ...en.navItems.map((item) => item.label),
    ].filter((value) => value.trim() !== "");
    const zhStrings = [zh.skipLink, zh.footer, ...zh.navItems.map((item) => item.label)];

    for (let index = 0; index < englishStrings.length; index += 1) {
      expect(zhStrings[index]).not.toBe(englishStrings[index]);
      expect(/^[A-Za-z\s·|]+$/.test(zhStrings[index]!)).toBe(false);
    }
  });
});

describe("a record's crumb names the record, not the browser that lists it", () => {
  test("a workflow and an iteration target read as the record's own singular name", () => {
    const copy = copyFor("en");
    expect(returnLabel(copy, { name: "workflow", id: "w1" })).toBe(copy.workflowDetail.breadcrumb.current);
    expect(returnLabel(copy, { name: "iteration", id: "i1" })).toBe(copy.iterationDetail.breadcrumb.current);
    expect(returnLabel(copy, { name: "workflow", id: "w1" })).not.toBe(copy.shell.nav.workflows);
    expect(returnLabel(copy, { name: "iteration", id: "i1" })).not.toBe(copy.shell.nav.iterations);
  });

  test("a browser target still reads as the destination it is", () => {
    const copy = copyFor("en");
    expect(returnLabel(copy, { name: "runtime", browser: "workflows" })).toBe(copy.shell.nav.workflows);
    expect(returnLabel(copy, { name: "runtime", browser: null })).toBe(copy.runtime.pageTitle);
  });

  test("a milestones target reads as the Milestones destination", () => {
    const copy = copyFor("en");
    expect(returnLabel(copy, { name: "milestones" })).toBe(copy.shell.nav.milestones);
  });
});

describe("the shell's markup uses those pieces", () => {
  test("the skip link has a click handler and the landmark is focusable", () => {
    expect(/className="skip-link"[\s\S]{0,200}onClick=/.test(mainSource)).toBe(true);
    expect(/<main[\s\S]{0,200}tabIndex=\{-1\}/.test(mainSource)).toBe(true);
    expect(mainSource).toContain("mainRef");
  });

  test("the shell's strings come from the dictionary, not from literals or ids", () => {
    expect(mainSource).toContain("shellChrome(copy)");
    expect(mainSource).toContain("{chrome.skipLink}");
    expect(mainSource).toContain("{chrome.footer}");
    expect(/id\[0\]!\.toUpperCase\(\)/.test(mainSource)).toBe(false);
    expect(mainSource).not.toContain("Skip to content");
    expect(mainSource).not.toContain("Read-only · Make changes with the CLI");
  });

  test("opening a detail keeps the reader's filters, and the scheme follows the theme", () => {
    expect(mainSource.match(/navigate\(\{ name: "(issue|workflow|iteration)", id \}, "", "push"\)/g)).toBeNull();
    expect(mainSource).toContain("document.documentElement.style.colorScheme = theme");
    expect(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "shell.html"), "utf8")).toContain(
      "content=\"light dark\"",
    );
  });

  test("the shell mounts Milestones and carries no project selector or project screens", () => {
    expect(mainSource).toContain("<Milestones");
    expect(mainSource).not.toContain("ProjectDetail");
    expect(mainSource).not.toContain("ProjectsDestination");
    expect(mainSource).not.toContain("selectProject");
    expect(mainSource).not.toContain("addressProject");
    expect(mainSource).not.toContain("copy.shell.scope");
    expect(mainSource).not.toContain("window.location.search");
  });
});
