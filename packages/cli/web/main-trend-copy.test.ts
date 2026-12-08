/**
 * see packages/ui/src/components/IssueFlowTable.tsx — the dated-history table's header cells, rendered.
 *
 * The table's five column labels are the one part of the trend panel the host composes:
 * the chart's words are the Overview's series vocabulary, the table states each dated
 * bucket's own numbers. When a label's family is missing from the dictionary the host
 * still compiles by borrowing a neighbouring one, and the header then states a different
 * fact ("Recorded" where the column is the date). Only a render catches that, so this
 * page is mounted and its header cells are read.
 */
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Issues,
  LocaleProvider,
  copyFor,
  type IssueFlowSeries,
  type IssueListModel,
  type Locale,
} from "@mstar-harness/ui";

import { issuesCopy } from "./issues-data";
import { issuesTrendCopy } from "./main";

/** Two dated buckets: the fewest the panel draws (a one-point line is not a trend). */
const series: IssueFlowSeries = {
  points: [
    { date: "2026-10-20", captured: 812, retired: 305, open: 507, origin: "store" },
    { date: "2026-10-25", captured: 838, retired: 312, open: 526, origin: "store" },
  ],
  firstDate: "2026-10-20",
  middleDate: null,
  lastDate: "2026-10-25",
  datedOpen: 526,
  recordedOpen: 530,
  undatedEvents: 5,
};

/** The trend panel renders above the rows, so the list itself can be empty. */
const model: IssueListModel = {
  rows: { kind: "empty" },
  total: 0,
  projectCount: 0,
  offset: 0,
  pageSize: 25,
  page: 1,
  hasNext: false,
  hasPrevious: false,
};

const query = { filters: { project: "", disposition: "open", kind: "", severity: "", q: "" }, offset: 0 };

/** The five header cells of the dated-history table, as the issues screen renders them. */
function headerCells(locale: Locale): string[] {
  const copy = copyFor(locale);
  const html = renderToStaticMarkup(
    createElement(
      LocaleProvider,
      { locale },
      createElement(Issues, {
        model,
        query,
        copy: issuesCopy(copy),
        options: { disposition: ["open"], project: [], kind: [], severity: [] },
        onQueryChange: () => {},
        trend: series,
        trendCopy: issuesTrendCopy(copy),
      }),
    ),
  );
  // Scoped to this table: the issue list's own table carries more columns above it.
  const table = html.match(/<table class="mini-table"[^>]*>[\s\S]*?<\/table>/)?.[0] ?? "";
  return [...table.matchAll(/<th scope="col">([^<]*)<\/th>/g)].map((match) => match[1] ?? "");
}

describe("the dated-history table's column labels", () => {
  test("the English headers name the columns the table draws", () => {
    expect(headerCells("en")).toEqual(["Date", "Captured", "Retired", "Open difference", "Origin"]);
  });

  test("both locales take all five from the trend family, not from a stand-in", () => {
    for (const locale of ["en", "zh"] as const) {
      const { overview } = copyFor(locale);
      expect(headerCells(locale)).toEqual([
        overview.flowDate,
        overview.flowCaptured,
        overview.flowRetired,
        overview.flowOpen,
        overview.flowOrigin,
      ]);
    }
  });
});
