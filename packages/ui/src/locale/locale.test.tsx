/**
 * The parity guard for both dictionaries.
 *
 * Five things it holds, and the last one is the reason the task exists: a
 * translation pass must not be able to resurrect a surface D30 removed by adding a
 * string. The blacklist is IA §8.1's removed-fact list, so the check is derived
 * from the spec rather than from taste.
 */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";

import { en, zh, copyFor, isLocale, LOCALES, absenceCopy } from "./index.ts";
import { LocaleProvider, useCopy } from "./LocaleProvider.tsx";

/** Every leaf of a copy tree as `path -> string`, functions included as markers. */
function leaves(tree: unknown, prefix = ""): Record<string, string> {
  if (typeof tree === "string") return { [prefix]: tree };
  if (typeof tree === "function") return { [prefix]: "[function]" };
  if (tree === null || typeof tree !== "object") return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree as Record<string, unknown>)) {
    Object.assign(out, leaves(value, prefix === "" ? key : `${prefix}.${key}`));
  }
  return out;
}

const enLeaves = leaves(en);
const zhLeaves = leaves(zh);
const LOCALIZED = [
  { locale: "en", copy: en, tree: enLeaves },
  { locale: "zh", copy: zh, tree: zhLeaves },
] as const;
const ABSENCE_ARMS = ["not-applicable", "absent", "empty", "unavailable"] as const;

function offendersIn(tree: Record<string, string>, matches: (key: string, value: string) => boolean): string[] {
  return Object.entries(tree)
    .filter(([key, value]) => matches(key, value))
    .map(([key, value]) => `${key} = ${value}`);
}

describe("the two dictionaries declare the same key set", () => {
  test("key sets are equal, both ways", () => {
    const enKeys = Object.keys(enLeaves).sort();
    const zhKeys = Object.keys(zhLeaves).sort();
    expect(enKeys.length).toBeGreaterThan(0);
    expect(zhKeys).toEqual(enKeys);
  });

  test("no value is missing or blank in either locale", () => {
    for (const { tree } of LOCALIZED) {
      expect(offendersIn(tree, (_key, value) => value !== "[function]" && value.trim() === "")).toEqual([]);
    }
  });

  test("every template function produces copy, not an empty string", () => {
    // Called with representative arguments; the narrowest shared signature.
    const probes: Array<[string, () => string]> = [
      ["overview.milestonesSummary", () => en.overview.milestonesSummary(3, 4)],
      ["issues.resultSummary", () => en.issues.resultSummary(26)],
      ["issues.range", () => en.issues.range(1, 50, 120)],
      ["issueDetail.occurrenceCount", () => en.issueDetail.occurrenceCount(2)],
      ["milestones.unassigned", () => en.milestones.unassigned(3)],
      ["milestones.effort", () => en.milestones.effort(4)],
      ["zh.issues.range", () => zh.issues.range(1, 50, 120)],
      ["zh.milestones.unassigned", () => zh.milestones.unassigned(3)],
    ];
    for (const [name, probe] of probes) expect(`${name}: ${probe()}`.length).toBeGreaterThan(name.length + 3);
  });

  test("no project-tier copy remains in either locale", () => {
    for (const { copy, tree } of LOCALIZED) {
      expect("projects" in copy).toBe(false);
      expect("projectDetail" in copy).toBe(false);
      expect("scope" in copy.shell).toBe(false);
      expect(offendersIn(tree, (key, value) => /project(?!ion|ed)/i.test(key) || /all projects|project scope|项目/i.test(value)))
        .toEqual([]);
    }
  });

  test("a locale that is not shipped falls back to English", () => {
    expect(copyFor("zh")).toBe(zh);
    expect(copyFor("en")).toBe(en);
    expect(isLocale("fr")).toBe(false);
    expect(isLocale("zh")).toBe(true);
    expect(LOCALES).toEqual(["en", "zh"]);
  });
});

describe("enum values, ids, paths and timestamps stay literal", () => {
  // The product renders these verbatim so they can be copied into the CLI. A
  // translated `open` would be a defect, and so would a translated id.
  const LITERALS = [
    "open", "resolved", "waived", "duplicate", "superseded", "critical", "high", "medium", "low", "nit",
    "InProgress", "InReview", "Blocked", "Done", "running", "paused", "active", "archived",
    "not-applicable", "merge-ready", "pr-delivery",
  ];

  test("no dictionary value is exactly an enum literal", () => {
    // Board tally labels are the exception: the prototype prints `9 open 4 resolved`.
    const counterLabels = ["milestones.countLabels.open", "milestones.countLabels.resolved"];
    for (const { tree } of LOCALIZED) {
      expect(offendersIn(tree, (key, value) => LITERALS.includes(value.trim()) && !counterLabels.includes(key))).toEqual([]);
    }
  });

  test("no dictionary value embeds a path, an id or a timestamp", () => {
    const suspicious = /(?:^|\s)(?:[\w-]+\/[\w-\/]+\.\w+|I-\d{6}|\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/;
    for (const { tree } of LOCALIZED) {
      expect(offendersIn(tree, (_key, value) => suspicious.test(value))).toEqual([]);
    }
  });
});

describe("the four absence states own four key families", () => {
  test("each arm has its own family and no generic 'no data' key exists", () => {
    for (const arm of ABSENCE_ARMS) {
      expect(en.state[arm]).toBeDefined();
      expect(zh.state[arm]).toBeDefined();
    }
    expect(new Set(ABSENCE_ARMS.map((arm) => en.state[arm].labelWord)).size).toBe(4);
    expect(new Set(ABSENCE_ARMS.map((arm) => zh.state[arm].labelWord)).size).toBe(4);
    const generic = Object.keys(en.state).filter((key) => /^(no-?data|nothing|none|empty-state|placeholder)$/i.test(key));
    expect(generic).toEqual([]);
  });

  test("filtered-empty is a key inside the empty family, not a fifth state", () => {
    // Same state ("the read succeeded and there is nothing"), reached under
    // filters. It owns a distinct string so a translation cannot flatten the two.
    expect(en.state["empty-filtered"].body).not.toBe(en.state.empty.body);
    expect(zh.state["empty-filtered"].body).not.toBe(zh.state.empty.body);
    expect(absenceCopy(en, "empty-filtered").labelWord).toBe(en.state.empty.labelWord);
  });

  test("the four arms' copy is distinct within each locale", () => {
    for (const { copy } of LOCALIZED) {
      expect(new Set(ABSENCE_ARMS.map((arm) => copy.state[arm].body)).size).toBe(4);
    }
  });
});

describe("no key exists for a fact IA §8 marks not-rendered", () => {
  // The blacklist is §8.1's removed-fact list. A key family in any of these
  // spellings is how a surface comes back: someone adds the string, then a screen
  // mounts it. This test fails first.
  const REMOVED_FAMILIES = [
    "occurrence", "transition", "history", "provenance", "relation", "lease", "adoption",
    "document", "revision", "counter", "identity-line", "knowledge", "rollup", "pin",
    "external", "provider-link", "roadmap",
  ];

  // Kept §8 facts whose key name shares a removed-surface word (count, labels,
  // source/provenance/relation fields the prototype draws, and the row revision).
  const issueDetailKeys = (keys: readonly string[]): string[] => keys.map((key) => `issueDetail.${key}`);
  const KEPT_DESPITE_THE_WORD = new Set([
    ...issueDetailKeys(["fields.occurrences", "occurrenceCount"]),
    ...issueDetailKeys([
      "occurrencesHeading", "occurrenceObservedAt", "occurrenceLocation", "occurrenceRecorded",
      "historyHeading", "historyNote", "provenanceHeading", "revisionLabel", "relationsHeading",
      "sourceHeading", "sourceKindLabel", "sourceIdentityLabel", "sourceLocationLabel",
      "sourceRootCauseLabel", "sourceAcceptanceLabel", "identityKeysHeading", "identityKeyLabel", "providerLabel",
      "historyColumns.from", "historyColumns.to", "historyColumns.reason", "historyColumns.actor", "historyColumns.recorded",
      "provenanceColumns.kind", "provenanceColumns.target", "provenanceColumns.sourceHash", "provenanceColumns.origin", "provenanceColumns.importedAt",
      "relationsColumns.relation", "relationsColumns.issue", "relationsColumns.title",
    ]),
  ]);

  test("the kept-exception list contains only keys that exist", () => {
    // A stale exception would silently re-open the blacklist for that name.
    for (const key of KEPT_DESPITE_THE_WORD) expect(enLeaves[key]).toBeDefined();
  });

  test("no key name in either dictionary names a removed surface", () => {
    for (const { tree } of LOCALIZED) {
      // Matched per key segment so `workflows` is not a `flow` match.
      expect(offendersIn(tree, (key) =>
        !KEPT_DESPITE_THE_WORD.has(key) &&
        key.toLowerCase().split(".").some((segment) =>
          REMOVED_FAMILIES.some((family) => segment === family || segment.startsWith(family))),
      )).toEqual([]);
    }
  });

  test("the copy itself never promises a surface that does not exist", () => {
    // D26: no checklist-step phrasing the read model cannot answer.
    for (const { locale, tree } of LOCALIZED) {
      const forbidden = locale === "en" ? [/first uncompleted/i, /next step/i] : [/未完成的第/];
      expect(offendersIn(tree, (_key, value) => forbidden.some((pattern) => pattern.test(value)))).toEqual([]);
    }
  });
});

describe("the provider", () => {
  function Probe(): ReactNode {
    const copy = useCopy();
    return <span>{copy.overview.pageTitle}</span>;
  }

  test.each([
    ["zh", "总览"],
    ["en", "Overview"],
    ["fr", "Overview"],
  ])("LocaleProvider locale %s renders the expected page title", (locale, title) => {
    expect(renderToStaticMarkup(<LocaleProvider locale={locale}><Probe /></LocaleProvider>)).toContain(title);
  });

  test("using the hook outside a provider is a wiring error, not silent English", () => {
    expect(() => renderToStaticMarkup(<Probe />)).toThrow(/LocaleProvider/);
  });
});
