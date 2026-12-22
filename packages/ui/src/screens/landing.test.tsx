import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

import type { OverviewDTO } from "@mstar-harness/engine/application";
import { copyFor } from "../locale/index.ts";
import { overviewModel } from "../view-model/overview.ts";
import { Overview, type OverviewCopy } from "./Overview.tsx";

const checkedAt = "2026-10-25T05:01:00.000Z";

// A function declaration, not an arrow: in a `.tsx` file `<T>(` parses as a JSX
// element rather than a generic.
function read<T>(data: T) {
  return { state: "read" as const, data };
}

const milestones = (count: number) => ({
  milestones: Array.from({ length: count }, (_, index) => ({
    milestoneId: `m-${index}`,
    name: `Milestone ${index}`,
    effortSessions: 12,
    status: "active" as const,
    ordinal: index,
    revision: 1,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-02T00:00:00.000Z",
    totalIssues: 10,
    openIssues: 4,
    resolvedIssues: 6,
    otherRetiredIssues: 0,
  })),
  issues: [],
  unassignedIssues: 3,
});

/** Three dated buckets: enough for a line, and small enough to state by hand. */
const FLOW: OverviewDTO["issueFlow"] = {
  state: "read",
  data: {
    buckets: [
      { date: "2026-10-10", capturedCumulative: 800, retiredCumulative: 300, openDifference: 500, origin: "store" },
      { date: "2026-10-18", capturedCumulative: 850, retiredCumulative: 320, openDifference: 530, origin: "register-history" },
      { date: "2026-10-25", capturedCumulative: 900, retiredCumulative: 350, openDifference: 550, origin: "store" },
    ],
    unknownCaptureDates: 2,
    unknownClosureDates: 0,
    currentOpen: 552,
    incompleteHistory: true,
  },
};

const overviewRead = (over: Partial<OverviewDTO> = {}): OverviewDTO => ({
  residuals: read({ open: 26, bySeverity: { critical: 2, high: 5, medium: 9, low: 7, nit: 3 } }),
  milestones: read(milestones(5)),
  issueFlow: FLOW,
  ...over,
});

const overviewCopy: OverviewCopy = {
  pageTitle: "Overview",
  screenSubtitle: (open: number, clock?: string | null) => `${open} open issues${clock == null ? "" : ` \u00b7 ${clock}`}`,
  identityRead: (at: string) => `read ${at}`,
  trendHeading: "Issue flow trend",
  trendRange: (from, to) => `${from} → ${to}`,
  trendChartTitle: (from, to) => `Cumulative captured and retired issues, ${from} to ${to}`,
  trendCaptured: "Captured (cumulative)",
  trendRetired: "Retired (cumulative)",
  trendLegend: (datedOpen, recordedOpen) => `${datedOpen} dated open · ${recordedOpen} recorded open`,
  trendGap: (datedOpen, undated) => `Dated history closes at ${datedOpen} open; ${undated} events undated.`,
  residualsHeading: "Open residuals",
  residualsTotal: () => "by severity",
  milestonesHeading: "Milestones",
  openMilestones: "Open milestones",
  milestonesSummary: (count, open) => `${count} milestones · ${open} open`,
  milestoneProgress: (done, total) => `${done}/${total}`,
  milestoneEffort: (sessions) => (sessions === null ? "unestimated" : `${sessions} sessions`),
  milestoneOpenCount: (open) => ` · ${open} open`,
  milestoneOpen: (open) => `${open} open`,
  absence: {
    "not-applicable": { labelWord: "n/a", body: "no subject resolves" },
    absent: { labelWord: "absent", body: "not declared", pointer: "see the repository" },
    empty: { labelWord: "empty", body: "nothing here", hint: "create one" },
    unavailable: { labelWord: "unavailable", body: "the read failed" },
  },
  severityLabels: { critical: "Critical", high: "High", medium: "Medium", low: "Low", nit: "Nit" },
};

const overview = (
  over: Partial<OverviewDTO> = {},
  options?: { compact?: boolean; checkedAt?: string; identity?: { packageName: string; version: string; harnessDir?: string } },
): string =>
  renderToStaticMarkup(
    <Overview
      model={overviewModel(overviewRead(over), { checkedAt: options?.checkedAt ?? checkedAt })}
      copy={overviewCopy}
      compact={options?.compact}
      identity={options?.identity}
    />,
  );

describe("Overview — collaboration panels", () => {
  const html = overview();

  test("the repository milestones panel links to #/milestones", () => {
    expect(html).toContain('id="ms-overview-milestones"');
    expect(html).toContain(">Milestones</h2>");
    expect(html).toContain('href="#/milestones"');
    expect(html).toContain('data-ms-open-milestones=""');
    expect(html).toContain("Open milestones");
  });

  test("NEGATIVE: no projects panel or project scope renders", () => {
    expect(html).not.toContain("ms-overview-projects");
    expect(html).not.toContain("data-ms-overview-project");
    expect(html).not.toContain("rm-project-row");
    expect(html).not.toContain("All projects");
    expect(html).not.toContain(">Projects</h2>");
  });

  test("five severity rows, zeros included, with the prototype's grouping meta", () => {
    for (const severity of ["critical", "high", "medium", "low", "nit"]) {
      expect(html).toContain(`data-ms-severity="${severity}"`);
    }
    expect(html).toContain("by severity");
  });

  test("a severity the read reports as zero is still rendered as 0, never dropped", () => {
    const zeroed = overview({
      residuals: read({ open: 0, bySeverity: { critical: 0, high: 0, medium: 0, low: 0, nit: 0 } }),
    });
    expect(zeroed.match(/data-ms-severity=/g)?.length).toBe(5);
    expect(zeroed).toContain("0 open");
  });

  test("milestones are capped at three and carry effort and progress", () => {
    expect(html.match(/data-ms-milestone-|Milestone \d/g)?.length).toBeGreaterThanOrEqual(3);
    expect(html).not.toContain("Milestone 4");
    expect(html).toContain("6/10");
    expect(html.match(/class="milestone-target">12 sessions/g)?.length).toBe(3);
  });

  test("an unestimated milestone states the word, never an empty slot", () => {
    const rows = milestones(3);
    const page = overview({
      milestones: read({
        ...rows,
        milestones: rows.milestones.map((row, index) => (index === 1 ? { ...row, effortSessions: null } : row)),
      }),
    });
    expect(page.match(/class="milestone-target">unestimated/g) ?? []).toHaveLength(1);
    expect(page.match(/class="milestone-target">12 sessions/g) ?? []).toHaveLength(2);
  });

  test("renders honest read time and optional identity without execution projection chrome", () => {
    expect(html).not.toContain("data-ms-projection");
    expect(html).not.toContain("data-ms-notice");
    expect(html).toContain('data-ms-read-at=""');
    expect(html).toContain("read 05:01:00");
    expect(html.trimEnd().endsWith("</article>")).toBe(true);

    const bare = overview({}, { checkedAt: "" });
    expect(bare).not.toContain("identity-line");
    expect(bare).not.toContain("data-ms-projection");
    expect(bare).not.toContain("data-ms-notice");

    const identified = overview({}, { checkedAt: "", identity: { packageName: "@mstar-harness/ui", version: "0.0.0-test" } });
    expect(identified).toContain("identity-line");
    expect(identified).toContain("@mstar-harness/ui");
    expect(identified).toContain("v0.0.0-test");
    expect(identified).not.toContain("data-ms-projection");
    expect(identified).not.toContain("data-ms-read-at");
  });
});

describe("Overview — the loading phase, and the literal severity", () => {
  test("a pending read renders no absence arm, and does not crash", () => {
    const html = renderToStaticMarkup(
      <Overview
        model={overviewModel(overviewRead(), { checkedAt, phase: "loading" })}
        copy={overviewCopy}
      />,
    );
    expect(html).toContain('data-ms-screen="overview"');
    expect(html).not.toContain("data-ms-absence=");
  });

  test("a severity row's label is the literal enum, never a translation", () => {
    const html = overview();
    expect(html).toContain('data-ms-severity="critical"');
    expect(html).toContain('<span class="label mono">critical</span>');
    expect(html).toContain('<dt class="sev">');
    expect(html).toContain('<dd class="num is-strong">');
    expect(html).not.toContain("<span>Critical</span>");
  });
});

describe("Overview — the issue-flow trend, drawn from the read", () => {
  const html = overview();

  test("two step lines, one solid and one dashed, labelled by their date range", () => {
    expect(html).toContain('data-ms-flow=""');
    expect(html).toContain('data-ms-flow-chart=""');
    expect(html).toMatch(/<svg[^>]*role="img"/);
    expect(html).toContain("Cumulative captured and retired issues, 2026-10-10 to 2026-10-25");
    const paths = html.match(/<path[^>]*d="M[^"]*"/g) ?? [];
    expect(paths.length).toBe(2);
    for (const path of paths) expect((path.match(/V/g) ?? []).length).toBe(2);
  });

  test("the axis carries the first, middle and last date", () => {
    for (const date of ["2026-10-10", "2026-10-18", "2026-10-25"]) expect(html).toContain(date);
  });

  test("both cumulative totals and the dated-history gap reach the text, not only the figure", () => {
    expect(html).toContain("550 dated open · 552 recorded open");
    expect(html).toContain("Dated history closes at 550 open; 2 events undated.");
  });

  test("NEGATIVE: the dated-history table disclosure is gone", () => {
    expect(html).not.toContain("Dated history (table alternative)");
    expect(html).not.toContain("<details");
  });

  test("an unavailable member renders the shared arm, never an empty chart", () => {
    const failed = overview({ issueFlow: { state: "unavailable", reason: "no such table: issue_transitions" } });
    expect(failed).toContain('data-ms-absence="unavailable"');
    expect(failed).toContain("no such table: issue_transitions");
    expect(failed).not.toMatch(/<svg/i);
    expect(failed).not.toContain("data-ms-flow-chart");
  });

  test("a flow with fewer than two buckets is the empty arm, not a one-point line", () => {
    const thin = overview({
      issueFlow: read({
        buckets: [{ date: "2026-10-10", capturedCumulative: 800, retiredCumulative: 300, openDifference: 500, origin: "store" }],
        unknownCaptureDates: 0,
        unknownClosureDates: 0,
        currentOpen: 500,
        incompleteHistory: false,
      }),
    });
    expect(thin).toContain('data-ms-absence="empty"');
    expect(thin).not.toMatch(/<svg/i);
  });
});

describe("Overview — NEGATIVE: removed surfaces stay absent", () => {
  const html = overview();

  test("no counter or execution-projection attribute renders", () => {
    for (const counter of ["storeRevision", "catalogRevision", "generation", "data-ms-projection", "data-ms-notice"]) {
      expect(html).not.toContain(counter);
    }
  });

  test("nothing session-scoped leaked in (no binding, no picker, no enforcement)", () => {
    expect(html).not.toContain("data-ms-binding");
    expect(html).not.toContain("data-ms-picker");
    expect(html).not.toContain("data-ms-enforcement");
  });
});

describe("Overview — the absence arms, and the short-container order", () => {
  test("read errors stay verbatim in both locales", () => {
    for (const locale of ["en", "zh"] as const) {
      const dictionary = copyFor(locale);
      const copy: OverviewCopy = { ...overviewCopy, ...dictionary.overview, absence: dictionary.state };
      const html = renderToStaticMarkup(
        <Overview
          copy={copy}
          model={overviewModel(
            overviewRead({ residuals: { state: "unavailable", reason: "store read failed" } }),
            { checkedAt },
          )}
        />,
      );
      expect(html).toContain("store read failed");
    }
  });

  test("each reachable arm reaches a distinct structure and label word", () => {
    const pages = {
      empty: overview({ milestones: read(milestones(0)) }),
      unavailable: overview({ residuals: { state: "unavailable", reason: "no such table" } }),
    };
    expect(pages.empty).toContain('data-ms-absence="empty"');
    expect(pages.unavailable).toContain('data-ms-absence="unavailable"');
    expect(pages.unavailable).toContain("no such table");
    expect(new Set(Object.values(pages)).size).toBe(2);
  });

  test("absent is unreachable on Overview, and the component still types it", () => {
    const page = overview({ milestones: read(milestones(0)) });
    expect(page).not.toContain('data-ms-absence="absent"');
    expect(page).toContain('data-ms-absence="empty"');
  });

  test("a degraded member leaves its neighbours rendered (per-member, not per-page)", () => {
    const page = overview({ residuals: { state: "unavailable", reason: "read failed" } });
    expect(page).toContain('data-ms-absence="unavailable"');
    expect(page).toContain("Milestone 0");
  });

  test("the short-container order: milestones collapse to one summary line first", () => {
    const compact = overview({}, { compact: true });
    expect(compact).toContain('data-ms-milestone-summary=""');
    expect(compact).toContain("3 milestones");
    expect(compact).toContain('href="#/milestones"');
    expect(compact).toContain('data-ms-severity="critical"');
    expect(compact).not.toContain("data-ms-projection");
  });

  test("residual grid stays two columns above the narrow stack floor", () => {
    const productCss = readFileSync(join(import.meta.dir, "..", "styles", "product.css"), "utf8");
    const baseCss = readFileSync(join(import.meta.dir, "..", "styles", "base.css"), "utf8");
    expect(productCss).toMatch(/\.res-grid\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
    expect(baseCss).not.toContain(".res-grid.res-grid");
  });
});
