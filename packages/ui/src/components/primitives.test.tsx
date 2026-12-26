/**
 * The primitive branches that carry meaning.
 *
 * Rendering assertions run through `react-dom/server`, so they are about markup
 * and structure, never about paint. The two CSS-owned rules (the container
 * collapse and the truncation overlay) are asserted against the module sheet
 * text, because that is where the rule lives — a markup test cannot prove a
 * `@container` query.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";

import { Badge } from "./Badge.tsx";
import { Collapsible } from "./Collapsible.tsx";
import { DataTable, type DataTableColumn } from "./DataTable.tsx";
import { EmptyState, listEmptyFamily } from "./EmptyState.tsx";
import { Field } from "./Field.tsx";
import { FieldGroup } from "./FieldGroup.tsx";
import { FilterBar } from "./FilterBar.tsx";
import { LiveRegion } from "./LiveRegion.tsx";
import { Nav } from "./Nav.tsx";
import { Notice } from "./Notice.tsx";
import { Pager, hasNext, hasPrevious, pageRange } from "./Pager.tsx";
import { ProgressBar, progressPercent } from "./ProgressBar.tsx";
import { Row } from "./Row.tsx";
import { StatusDot } from "./StatusDot.tsx";
import { TruncatedText } from "./TruncatedText.tsx";

const stylesheet = (name: string): string =>
  readFileSync(join(import.meta.dir, "..", "styles", `${name}.css`), "utf8");
const productCss = stylesheet("product");
const baseCss = stylesheet("base");
const TONES = ["danger", "warning", "success", "neutral", "purple"] as const;

/**
 * Flatten a stylesheet's at-rule blocks for analysis.
 *
 * The tone rules live inside `@media (forced-colors: active)` and a plain-CSS file
 * cannot qualify them with a CSS-module class (those are hashed), so the check that
 * matters is whether the selectors can match the wrapper. Removing the prelude lines
 * lets the same matcher see them; the orphaned closing braces produce empty chunks.
 */
const unwrapAtRules = (css: string): string => css.replace(/^\s*@[a-z-]+[^{]*\{\s*$/gm, "");

/**
 * The paint rules of one component sheet, matched against an element by selector
 * semantics rather than by string shape.
 *
 * A rule paints a given element when its **subject** compound (the last one in the
 * selector) requires nothing the element lacks: same class set, same attribute
 * values. Pseudo-classes are ignored — they cannot paint unconditionally — and any
 * other qualified class disqualifies the match, which is exactly the distinction
 * between `.dot` and a bare `[data-ms-tone]`.
 */
type PaintRule = { selector: string; subject: string; paint: string };

function paintRules(css: string): PaintRule[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: PaintRule[] = [];
  for (const chunk of withoutComments.split("}")) {
    const brace = chunk.indexOf("{");
    if (brace < 0) continue;
    const selectors = chunk.slice(0, brace);
    const body = chunk.slice(brace + 1);
    const paint = /(?:^|[;\s])(background(?:-color)?|border(?:-color|-radius|-width)?|color|transform)\s*:\s*([^;]+)/.exec(body);
    if (paint === null) continue;
    for (const selector of selectors.split(",")) {
      const trimmed = selector.trim();
      if (trimmed === "" || trimmed.startsWith("@")) continue;
      // The subject is the last compound of the selector.
      const subject = trimmed.split(/\s+|>/).filter(Boolean).pop() ?? trimmed;
      rules.push({ selector: trimmed, subject, paint: `${paint[1]}: ${paint[2]!.trim()}` });
    }
  }
  return rules;
}

/**
 * The attributes each `<span>` in a rendered `StatusDot` actually carries.
 *
 * Read from the markup rather than hand-written, so the check follows the component:
 * the matcher is given the real attribute set (tone on both elements, the dot's marker,
 * its `aria-hidden`) and the two symbolic class names the module's selectors use — the
 * rendered classes are hashed, so only the source-level names are comparable.
 */
function renderedSpans(html: string): Record<string, string>[] {
  return [...html.matchAll(/<span\b([^>]*)>/g)].map((match) => {
    const attrs: Record<string, string> = {};
    for (const [, name, value] of match[1]!.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)) {
      if (name === "class") continue;
      attrs[name!] = value ?? "";
    }
    return attrs;
  });
}

/** The wrapper (tone, no dot marker) and the dot (carries the marker), by what they carry. */
type SpanShape = { classes: string[]; attrs: Record<string, string> };

function statusElements(html: string): { wrapper: SpanShape; dot: SpanShape } {
  const spans = renderedSpans(html);
  const wrapper = spans.find((span) => span["data-ms-tone"] !== undefined && span["data-ms-dot"] === undefined);
  const dot = spans.find((span) => span["data-ms-dot"] !== undefined);
  if (wrapper === undefined || dot === undefined) throw new Error("StatusDot must render a tone wrapper and a marked dot");
  return { wrapper: { classes: ["status"], attrs: wrapper }, dot: { classes: ["dot"], attrs: dot } };
}

/** Whether a rule's subject can match an element with these classes and attributes. */
function matches(element: { classes: readonly string[]; attrs: Record<string, string> }, rule: PaintRule): boolean {
  const required = [...rule.subject.matchAll(/\.([A-Za-z0-9_-]+)/g)].map((match) => match[1]!);
  const conditions = [...rule.subject.matchAll(/\[([a-z-]+)(?:="([^"]*)")?\]/g)];
  // A subject with no class and no attribute (a bare element selector) is not
  // keyed on either, so it is outside what this check is about.
  if (required.length === 0 && conditions.length === 0) return false;
  for (const name of required) if (!element.classes.includes(name)) return false;
  for (const [, attr, value] of conditions) {
    if (element.attrs[attr!] === undefined) return false;
    if (value !== undefined && element.attrs[attr!] !== value) return false;
  }
  return true;
}

const render = (node: Parameters<typeof renderToStaticMarkup>[0]): string => renderToStaticMarkup(node);

const expectRulesPaintDotOnly = (rules: PaintRule[], backgroundOnly: boolean): void => {
  const active = rules.filter((rule) => !backgroundOnly || /background/.test(rule.paint));
  for (const tone of TONES) {
    const { wrapper, dot } = statusElements(render(<StatusDot label={tone} tone={tone} />));
    expect(active.filter((rule) => matches(wrapper, rule))).toEqual([]);
    expect(active.filter((rule) => matches(dot, rule)).length).toBeGreaterThan(0);
  }
};

describe("StatusDot — the label is the signal, colour is secondary", () => {
  test("the literal enum label is rendered as text beside the dot", () => {
    const html = render(<StatusDot label="InProgress" tone="neutral" />);
    expect(html).toContain("InProgress");
    // The dot is decorative; the label carries the meaning.
    expect(html).toContain('aria-hidden="true"');
  });

  test("the tone rides on an attribute, so CSS and forced colors can hook it", () => {
    const html = render(<StatusDot label="critical" tone="danger" emphasis />);
    expect(html).toContain('data-ms-tone="danger"');
    expect(html).toContain('data-ms-emphasis="true"');
  });

  test("no colour is written into markup: the tone is a name, not a value", () => {
    const html = render(<StatusDot label="open" tone="neutral" />);
    expect(html).not.toMatch(/#[0-9a-f]{3,8}/i);
    expect(html).not.toContain("rgb(");
  });

  test("the tone paints the dot and nothing else: the label is never a colour block", () => {
    const rules = paintRules(productCss);
    const { wrapper, dot } = statusElements(render(<StatusDot label="high" tone="danger" emphasis />));
    expect(rules.filter((rule) => matches(wrapper, rule) && /background/.test(rule.paint)).map((rule) => rule.selector)).toEqual([]);
    expect(rules.filter((rule) => matches(dot, rule) && /background/.test(rule.paint)).length).toBeGreaterThan(0);
  });

  test("the forced-colors shape rules draw the dot, never the label", () => {
    expectRulesPaintDotOnly(paintRules(unwrapAtRules(baseCss)), false);
  });

  test("every tone's fill is on the dot, not on the wrapper", () => {
    expectRulesPaintDotOnly(paintRules(productCss), true);
  });
});

describe("DataTable — the collapse rule", () => {
  type RowT = { id: string; title: string; project: string; severity: string };
  const rows: RowT[] = [{ id: "I-000870", title: "A title", project: "engine", severity: "critical" }];
  const columns: DataTableColumn<RowT>[] = [
    { key: "id", header: "ID", render: (row) => row.id },
    { key: "title", header: "Title", render: (row) => row.title },
    { key: "project", header: "Project", render: (row) => row.project, secondary: true },
    { key: "severity", header: "Severity", render: (row) => row.severity, secondary: true },
  ];
  const tableHtml = (options: {
    rows?: RowT[];
    meta?: (row: RowT) => string;
    activate?: boolean;
    emptyBody?: ReactNode;
  } = {}): string =>
    render(
      <DataTable
        caption="Issues"
        columns={columns}
        rowKey={(row) => row.id}
        rows={options.rows ?? rows}
        meta={options.meta ?? ((row) => `${row.project} · ${row.severity}`)}
        {...(options.activate ? { onRowActivate: () => {} } : {})}
        {...(options.emptyBody !== undefined ? { emptyBody: options.emptyBody } : {})}
      />,
    );

  test("secondary columns are marked in the header and the body alike", () => {
    expect(tableHtml().match(/data-ms-col="secondary"/g)?.length).toBe(4); // 2 columns × (th + td)
  });

  test("the collapsed row keeps the primary cell and grows a meta line from the same data", () => {
    const html = tableHtml();
    expect(html).toContain('data-ms-row-meta=""');
    expect(html).toContain("engine · critical");
  });

  test("the second line lives in the record's first cell, as the prototype draws it", () => {
    const html = tableHtml({ meta: (row) => row.project });
    expect(html).toContain('class="row-meta"');
    expect(html.match(/<tr/g)?.length).toBe(rows.length + 1); // one row per record + header
    expect(html).not.toContain("data-ms-row-meta-row");
    expect(html).not.toContain("colspan");
  });

  test("activation stays one target and one tab stop per record", () => {
    const html = tableHtml({ meta: (row) => row.project, activate: true });
    expect(html.match(/tabindex="0"/g)?.length).toBe(rows.length);
    expect(html).not.toContain("data-ms-row-meta-activate");
  });

  test("the collapse is a container query at the declared floor, not a viewport query", () => {
    expect(productCss).not.toContain("@container pane");
    for (const marker of ["@container (max-width: 619px)", "[data-narrow-cols", "nth-child(n+3)", ".row-meta"]) {
      expect(productCss).toContain(marker);
    }
    const html = tableHtml();
    expect(html).toContain('data-narrow-cols="2"');
    expect(html).toContain('class="row-meta"');
  });

  test("the narrow mechanism is the prototype's, not a per-column attribute", () => {
    for (const selector of ["[data-narrow-cols", ":nth-child(n+3)", ".row-meta"]) expect(productCss).toContain(selector);
  });

  test("the pane's head band carries the prototype's nav inset", () => {
    expect(baseCss).toMatch(/\.ms-pane-head\s*\{[^}]*padding-inline: 12px;/);
  });

  test("the navigation is styled by the band both hosts mount it in, narrow rules included", () => {
    const patterns = [
      /\.ms-pane-head \.app-nav\s*\{[^}]*display: flex;/,
      /\.ms-pane-head \.nav-btn\s*\{[^}]*height: var\(--ms-header-h\);/,
      /\.ms-pane-head \.nav-btn\[aria-current="page"\]\s*\{[^}]*box-shadow: inset 0 -2px 0 0 var\(--ms-accent\);/,
      /@container \(max-width: 479px\) \{\s*\.ms-pane-head \.app-nav \{[^}]*flex-wrap: wrap;/,
      /\.ms-pane-head \.nav-btn \{[^}]*height: 28px;/,
    ];
    for (const pattern of patterns) expect(baseCss).toMatch(pattern);
  });

  test("an empty body renders the caller's absence node inside the table", () => {
    const html = tableHtml({
      rows: [],
      emptyBody: <EmptyState arm="empty" labelWord="empty" heading="Issues" body="nothing here" />,
    });
    expect(html).toContain('data-ms-absence="empty"');
  });
});

describe("Pager — the bounds are computed, never offered", () => {
  test.each([[0, false], [50, true]] as const)("hasPrevious(%i) is %s", (offset, expected) => {
    expect(hasPrevious(offset)).toBe(expected);
  });

  test.each([
    [0, 50, 26, false],
    [0, 50, 51, true],
    [50, 50, 100, false],
  ] as const)("hasNext(%i, %i, %i) is %s", (offset, pageSize, total, expected) => {
    expect(hasNext(offset, pageSize, total)).toBe(expected);
  });

  test.each([
    [0, 50, 26, { from: 1, to: 26 }],
    [50, 50, 120, { from: 51, to: 100 }],
    [0, 50, 0, { from: 0, to: 0 }],
  ] as const)("pageRange(%i, %i, %i) clamps to its 1-based window", (offset, pageSize, total, expected) => {
    expect(pageRange(offset, pageSize, total)).toEqual(expected);
  });

  test("the disabled state is in the markup, not only in behaviour", () => {
    const html = render(
      <Pager
        total={26}
        offset={0}
        pageSize={50}
        onOffsetChange={() => {}}
        previousLabel="Previous"
        nextLabel="Next"
        rangeLabel={(from, to, total) => `${from}–${to} of ${total}`}
      />,
    );
    expect(html.match(/disabled=""/g)?.length).toBe(2);
    expect(html).toContain("1–26 of 26");
  });
});

describe("EmptyState — four arms, four structures, one label word each", () => {
  const arms = ["not-applicable", "absent", "empty", "unavailable"] as const;
  const renderArm = (arm: (typeof arms)[number]): string =>
    render(<EmptyState arm={arm} labelWord={arm} heading="Roadmap" body="a sentence" reason="why" pointer="see X" hint="create one" />);

  test("each arm renders its own structural hook", () => {
    for (const arm of arms) {
      const html = renderArm(arm);
      expect(html).toContain(`data-ms-absence="${arm}"`);
      expect(html).toContain(`>${arm}<`); // the label word is text, not colour
    }
  });

  test("the four arms are structurally distinct, not four copies of one line", () => {
    const html = Object.fromEntries(arms.map((arm) => [arm, renderArm(arm)]));
    expect(html.unavailable).toContain('data-ms-reason=""');
    expect(html.unavailable).not.toContain('data-ms-pointer=""');
    expect(html.absent).toContain('data-ms-pointer=""');
    expect(html.absent).not.toContain('data-ms-reason=""');
    expect(html.empty).toContain('data-ms-hint=""');
    expect(html.empty).not.toContain('data-ms-pointer=""');
    for (const attr of ["pointer", "hint", "reason"]) expect(html["not-applicable"]).not.toContain(`data-ms-${attr}=""`);
    expect(new Set(Object.values(html)).size).toBe(4);
  });

  test("the heading stays even when the body is absent (IA §5 structure)", () => {
    const html = render(<EmptyState arm="absent" labelWord="absent" heading="Milestones" body="no roadmap row" />);
    expect(html).toContain("Milestones");
  });

  test.each([
    [true, "state.empty.filtered"],
    [false, "state.empty.store"],
  ] as const)("listEmptyFamily(%s) selects its copy family", (filtered, family) => {
    expect(listEmptyFamily(filtered)).toEqual({ arm: "empty", family });
  });
});

describe("TruncatedText — the one truncation affordance (D24)", () => {
  const text = "a very long stored value that clips";
  const html = render(<TruncatedText text={text} />);

  test("the FULL text is the element's content, so selection and find still work", () => {
    expect(html).toContain(text);
  });

  test("it is focusable, and carries the same string in data-ms-full and title", () => {
    expect(html).toContain('tabindex="0"');
    expect(html).toContain(`data-ms-full="${text}"`);
    expect(html).toContain(`title="${text}"`);
  });

  test("truncation is the prototype's one class", () => {
    expect(productCss).toMatch(/\.trunc\s*\{[^}]*text-overflow: ellipsis;/);
    expect(html).toContain('class="trunc"');
    expect(html).toContain(`title="${text}"`);
  });
});

describe("Notice — the read failure banner", () => {
  test("the read's own reason is carried verbatim", () => {
    const html = render(<Notice reason="no such table: projection_workflows" lead="Could not read workflows" />);
    expect(html).toContain("no such table: projection_workflows");
    expect(html).toContain('data-ms-reason=""');
    expect(html).toContain('role="status"');
  });

  test("it is not an EmptyState: no absence arm is rendered", () => {
    expect(render(<Notice reason="failed" />)).not.toContain("data-ms-absence");
  });
});

describe("Nav — the active state is text plus a marker", () => {
  test("only the active destination carries aria-current", () => {
    const html = render(
      <Nav
        items={[{ id: "overview", label: "Overview" }, { id: "issues", label: "Issues" }]}
        activeId="issues"
        onSelect={() => {}}
        label="Destinations"
      />,
    );
    expect(html.match(/aria-current="page"/g)?.length).toBe(1);
    expect(html.indexOf('aria-current="page"')).toBeGreaterThan(html.indexOf('data-ms-nav-item="issues"') - 80);
  });

  test("the nav marks its landmark with the caller's label", () => {
    const html = render(<Nav items={[]} activeId={null} onSelect={() => {}} label="Destinations" />);
    expect(html).toContain('aria-label="Destinations"');
    expect(html).not.toContain("aria-current");
  });
});

describe("ProgressBar — a measured fraction, never a series", () => {
  test.each([
    [3, 6, 50],
    [9, 6, 100],
    [-1, 6, 0],
    [0, 0, 0],
  ] as const)("progressPercent(%i, %i) is %i", (done, total, expected) => {
    expect(progressPercent(done, total)).toBe(expected);
  });

  test("a screen reader gets the same numbers as the bar", () => {
    const html = render(<ProgressBar done={3} total={6} label="plans" />);
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="3"');
    expect(html).toContain('aria-valuemax="6"');
  });

  test("the bar's width is the clamped percentage", () => {
    expect(render(<ProgressBar done={3} total={6} />)).toContain("inline-size:50%");
  });

  test("a complete bar carries the prototype's completed tone", () => {
    expect(render(<ProgressBar done={4} total={4} />)).toContain('class="bar is-done"');
    expect(render(<ProgressBar done={3} total={6} />)).toContain('class="bar"');
    expect(productCss).toContain(".bar.is-done > i");
  });
});

describe("the remaining primitives keep their contract", () => {
  type MarkupCase = { name: string; node: ReactNode; present: string[]; absent?: string[] };
  const cases: MarkupCase[] = [
    { name: "Field renders a label/value pair", node: <Field label="Project" mono>engine</Field>, present: ["<dt", "Project", "engine"] },
    {
      name: "FieldGroup is a definition list with caller columns",
      node: <FieldGroup title="Identity" columns={1}><Field label="Kind">project</Field></FieldGroup>,
      present: ["<dl", 'class="fields one"', "Identity"],
    },
    {
      name: "Row is keyboard-operable when it activates",
      node: <Row primary="20261025-x" trailing="3/6" onActivate={() => {}} />,
      present: ['role="button"', 'tabindex="0"', "3/6"],
    },
    {
      name: "Row without activation is plain content",
      node: <Row primary="20261025-x" />,
      present: [],
      absent: ['role="button"', "tabindex"],
    },
    {
      name: "Badge renders its child and tone",
      node: <Badge tone="warning">catalog-missing</Badge>,
      present: ["catalog-missing", 'data-ms-badge-tone="warning"'],
    },
    {
      name: "Collapsible is a native disclosure",
      node: <Collapsible summary="Direction"><p>text</p></Collapsible>,
      present: ["<details", "<summary", "Direction"],
    },
    {
      name: "LiveRegion is a polite status region",
      node: <LiveRegion message="26 results" />,
      present: ['role="status"', 'aria-live="polite"', "26 results"],
    },
  ];
  test.each(cases)("$name", ({ node, present, absent = [] }) => {
    const html = render(node);
    for (const marker of present) expect(html).toContain(marker);
    for (const marker of absent) expect(html).not.toContain(marker);
  });

  const filterBarBase = {
    onFieldChange: () => {},
    onClearFilter: () => {},
    onClearAll: () => {},
    clearLabel: "Clear filters",
  };

  test("FilterBar disables clear while nothing is applied", () => {
    const html = render(
      <FilterBar
        {...filterBarBase}
        fields={[{ key: "severity", label: "Severity", value: "", options: [{ value: "", label: "Any" }] }]}
        applied={[]}
        resultSummary="26 results"
      />,
    );
    expect(html).toContain("disabled");
    expect(html).not.toContain("data-ms-applied-filters");
  });

  test("FilterBar shows one chip per applied filter", () => {
    const html = render(
      <FilterBar
        {...filterBarBase}
        fields={[]}
        applied={[{ key: "severity", text: "severity: high" }, { key: "project", text: "project: engine" }]}
        resultSummary="5 results"
      />,
    );
    expect(html).toContain("severity: high");
    expect(html).toContain("project: engine");
    expect(html).toContain('data-ms-applied-filters=""');
  });
});

describe("the component layer obeys the token rules", () => {
  test("no component sheet hard-codes a colour", () => {
    expect(productCss).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  test("no component sheet selects a scheme from the viewport", () => {
    expect(productCss).not.toContain("prefers-color-scheme");
  });

  test("product layout reflow is always an UNNAMED container query", () => {
    expect(productCss).not.toContain("@container pane");
    expect(productCss).toContain("@container (max-width: 619px)");
    for (const block of productCss.match(/@media[^{]+\{/g) ?? []) {
      expect(block).not.toContain("max-width: 6");
    }
  });
});
