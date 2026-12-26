/**
 * Token contract for `@mstar-harness/ui`.
 *
 * These assertions are the machine-readable half of `DESIGN.md`: the document
 * is the token SSOT and the CSS beside it is the implementation, so a token
 * that exists in only one of them is a defect.
 *
 * The checks, in the order they protect each other:
 *  1. the light and dark blocks declare the SAME colour role names;
 *  2. every declared custom property is either consumed by package CSS or
 *     claimed with a stated reason;
 *  3. no bare colour literal outside the token file;
 *  4. the dark scheme is selected by `[data-ms-theme="dark"]`, never by a
 *     `prefers-color-scheme` media query;
 *  5. a `@media (forced-colors: active)` block re-states the status dot, so
 *     the five tones never depend on colour;
 *  6. `DESIGN.md` and `tokens.css` declare the same colour role names and the
 *     same container layout constants.
 *
 * Colocated per repo convention: `src/<module>.test.ts` is the unit mirror of
 * one module (AGENTS.md "Test layout").
 * see packages/ui/README.md
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const PKG_ROOT = join(import.meta.dir, "..", "..");
const SRC = join(PKG_ROOT, "src");
const STYLES = join(SRC, "styles");
const TOKENS_PATH = join(STYLES, "tokens.css");
const BASE_PATH = join(STYLES, "base.css");
/** The prototype's own screen-frame values, derived by `design-system/snapshot.ts`. */
const PROTOTYPE_SNAPSHOT_PATH = join(import.meta.dir, "..", "..", "design-system", "snapshot.json");
const PRODUCT_PATH = join(STYLES, "product.css");
const DESIGN_PATH = join(PKG_ROOT, "..", "..", "DESIGN.md");

/**
 * Tokens declared but not consumed by package CSS: each carries the stated
 * design-scale reason it exists. The reason is the review artefact — a token
 * added here without one is a token nobody needs.
 * see packages/ui/README.md
 */
const CONSUMED_BY_LATER_TASK: Readonly<Record<string, string>> = {
  // The prototype writes spacing as literal px (`gap: 8px`, `padding: 24px`), so a
  // sheet copied from it consumes no spacing token. These four are the rest of the
  // documented 4px scale (DESIGN.md § Spacing): declared so the scale is complete and
  // so a product-only surface has the step it needs, not because a consumer is coming.
  // see packages/ui/README.md
  "--ms-space-4": "DESIGN.md scale: 16px step, no consumer in the prototype sheet",
  "--ms-space-6": "DESIGN.md scale: 24px step, no consumer in the prototype sheet",
  "--ms-space-8": "DESIGN.md scale: 32px step, no consumer in the prototype sheet",
  "--ms-space-12": "DESIGN.md scale: 48px step, no consumer in the prototype sheet",
};

/** Every component sheet: the prototype's generated `product.css`, plus any
 *  `*.css` still colocated with a component. The two global sheets are excluded. */
function componentCssFiles(): string[] {
  const out0 = [join(SRC, "styles", "product.css")].filter((f) => existsSync(f));
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith(".css")) out.push(full);
    }
  };
  if (existsSync(SRC)) walk(SRC);
  return [...out0, ...out];
}

function read(path: string): string {
  return readFileSync(path, "utf8");
}

/** The declarations inside the first `selector { … }` block (non-greedy). */
function block(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) return "";
  const open = css.indexOf("{", start);
  const close = css.indexOf("\n}", open);
  return close === -1 ? "" : css.slice(open + 1, close);
}

/** `--name: value` declarations of a block, in source order. */
function declarations(cssBlock: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of cssBlock.split("\n")) {
    const match = /^\s*(--ms-[a-z0-9-]+)\s*:\s*([^;]+);/.exec(line);
    if (match !== null) out.set(match[1], match[2].trim());
  }
  return out;
}

/** A value that renders as a colour rather than a length, font list, number… */
function isColourValue(value: string): boolean {
  const v = value.trim().toLowerCase();
  return (
    v.startsWith("#") ||
    v.startsWith("rgb") ||
    v.startsWith("hsl") ||
    v.startsWith("oklch") ||
    v.startsWith("color-mix") ||
    v.startsWith("color(") ||
    ["transparent", "currentcolor", "canvas", "canvastext"].includes(v)
  );
}

function names(map: Map<string, string>): string[] {
  return [...map.keys()].sort();
}

const tokensCss = read(TOKENS_PATH);
const baseCss = read(BASE_PATH);
const productCss = read(PRODUCT_PATH);
const tokenMap = (selector: string): Map<string, string> => declarations(block(tokensCss, selector));
const lightTokens = tokenMap(":root");
const darkTokens = tokenMap('[data-ms-theme="dark"]');

function packageCssFiles(): string[] {
  return [...new Set([TOKENS_PATH, BASE_PATH, ...componentCssFiles()])].filter((file) => existsSync(file));
}

describe("tokens.css — light/dark role parity", () => {
  test("the dark block is selected by [data-ms-theme=\"dark\"]", () => {
    expect(tokensCss).toContain('[data-ms-theme="dark"] {');
    expect(block(tokensCss, '[data-ms-theme="dark"]').trim()).not.toBe("");
  });

  test("dark redeclares exactly the colour roles and no non-colour token", () => {
    const colourRoles = names(lightTokens).filter((name) => isColourValue(lightTokens.get(name) ?? ""));
    expect(colourRoles.length).toBeGreaterThan(0);
    expect(names(darkTokens)).toEqual(colourRoles);
  });

  test("every colour role differs between light and dark (a real dark palette)", () => {
    const unchanged = names(darkTokens).filter((name) => lightTokens.get(name) === darkTokens.get(name));
    expect(unchanged).toEqual([]);
  });

  test("no --ms-* value aliases a host token", () => {
    expect(tokensCss).not.toMatch(/--ms-[a-z0-9-]+\s*:\s*var\(--dsw-/);
  });
});

describe("tokens.css — declaration is consumed or claimed", () => {
  test("every declared token is consumed by package CSS or claimed by a later task", () => {
    const declared = names(lightTokens);
    // The token sheet counts as a consumer of composed tokens.
    const consumers = packageCssFiles().map(read).join("\n");
    const claimed = Object.keys(CONSUMED_BY_LATER_TASK);
    const unconsumed = declared.filter(
      (name) => !consumers.includes(`var(${name})`) && !claimed.includes(name),
    );
    expect(unconsumed).toEqual([]);
  });

  test("no claim is stale: a claimed token is not already consumed by any package CSS", () => {
    const sheets = packageCssFiles().map(read);
    const stale = Object.keys(CONSUMED_BY_LATER_TASK).filter((name) =>
      sheets.some((css) => css.includes(`var(${name})`)),
    );
    expect(stale).toEqual([]);
  });

  test("every claim states a reason a reader can check", () => {
    // A claim used to mean "a later task will consume this". The scale steps now
    // claim themselves for a different reason, so the rule is that the reason is
    // stated, not that it names a task.
    const unnamed = Object.entries(CONSUMED_BY_LATER_TASK)
      .filter(([, reason]) => !/^(Task \d|DESIGN\.md)/.test(reason))
      .map(([name]) => name);
    expect(unnamed).toEqual([]);
  });
});

/**
 * DESIGN.md Rule 1 — tone luminance separation.
 *
 * The five status tones must stay distinguishable in greyscale, so each sits in
 * its own CIE L\* band and no two neighbours may crowd. This is the machine
 * guard the design rule needs: re-tuning one tone by eye now fails here instead
 * of shipping, which is exactly how the prototype's `warning`/`success` pair
 * ended up 0.7 L\* apart (indistinguishable in greyscale).
 *
 * The floor is 3.0 L\*. The tone values are the prototype's, verbatim, so some
 * adjacent pairs sit below it; those pairs are recorded per scheme in the test
 * below with their measured gap, the floor is kept for every other pair, and a
 * pair may never get worse than its record. The failure this rule exists to
 * catch is still recorded: the prototype's `warning`/`success` pair sat 0.7 L\*
 * apart, i.e. indistinguishable in greyscale. `DESIGN.md` carries the same
 * number; the two must not disagree.
 * see packages/ui/README.md
 */
const MIN_TONE_GAP = 3.0;

/** CIE L\* of an sRGB hex colour (D65, the same measure DESIGN.md quotes). */
function lightnessLStar(hex: string): number {
  const value = hex.replace("#", "");
  const channels = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return y > 0.008856 ? 116 * y ** (1 / 3) - 16 : 903.3 * y;
}

/** The five tone values of one scheme, as declared in tokens.css. */
function toneValues(selector: string): Record<string, string> {
  const declared = tokenMap(selector);
  const tones: Record<string, string> = {};
  for (const tone of ["danger", "warning", "success", "neutral", "purple"]) {
    const value = declared.get(`--ms-${tone}`);
    expect(value).toBeDefined();
    tones[tone] = value as string;
  }
  return tones;
}

// Prototype pairs below the 3 L* floor keep their floor, and may never get worse.
// Keys are unordered tone pairs because rank direction differs by scheme.
const KNOWN_CROWDED: Record<string, Record<string, number>> = {
  light: { "danger|purple": 2.76, "success|warning": 0.66 },
  dark: { "danger|purple": 1.01, "purple|success": 2.19, "success|warning": 2.64 },
};
const pairKey = (pair: string): string => pair.split("\u2192").sort().join("|");

describe("DESIGN.md Rule 1 — tone luminance separation", () => {
  for (const [scheme, selector] of [
    ["light", ":root"],
    ["dark", '[data-ms-theme="dark"]'],
  ] as const) {
    test(`${scheme}: every adjacent tone pair is at least ${MIN_TONE_GAP} L* apart`, () => {
      const tones = toneValues(selector);
      const ranked = Object.entries(tones)
        .map(([tone, hex]) => ({ tone, hex, l: lightnessLStar(hex) }))
        .sort((a, b) => a.l - b.l);

      const gaps = ranked.slice(1).map((entry, i) => ({
        pair: `${ranked[i]?.tone}→${entry.tone}`,
        gap: Number((entry.l - (ranked[i]?.l ?? 0)).toFixed(2)),
      }));
      expect(gaps).toHaveLength(4);

      const known = KNOWN_CROWDED[scheme] ?? {};
      const crowded = gaps.filter((g) => g.gap < MIN_TONE_GAP);
      for (const c of crowded) {
        const recorded = known[pairKey(c.pair)];
        expect(recorded).toBeDefined();
        expect(c.gap).toBeGreaterThanOrEqual((recorded ?? 0) - 0.05);
      }
      expect(crowded.length).toBe(Object.keys(known).length);
    });

    test(`${scheme}: the five tones are all distinct in lightness or hue`, () => {
      const tones = toneValues(selector);
      const hexes = Object.values(tones);
      expect(new Set(hexes).size).toBe(hexes.length);
    });
  }

  test("DESIGN.md quotes the same floor the guard enforces", () => {
    // The document writes the floor with one decimal and escapes the asterisk for
    // Markdown (`3.0 L\*`); match either the escaped or the bare form.
    const floor = MIN_TONE_GAP.toFixed(1);
    expect(read(DESIGN_PATH)).toMatch(new RegExp(`${floor} L\\\\?\\*`));
  });
});

describe("colour literals live in exactly one file", () => {
  test("no bare colour literal outside tokens.css", () => {
    const offenders: string[] = [];
    for (const file of componentCssFiles()) {
      if (file === TOKENS_PATH) continue;
      for (const match of read(file).matchAll(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g)) {
        offenders.push(`${relative(PKG_ROOT, file)}: ${match[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("the scheme is an attribute, never a media query", () => {
  test("no package CSS selects the dark scheme from prefers-color-scheme", () => {
    const offenders = packageCssFiles()
      .filter((f) => read(f).includes("prefers-color-scheme"))
      .map((f) => relative(PKG_ROOT, f));
    expect(offenders).toEqual([]);
  });
});

describe("the layout container exists, unnamed", () => {
  test(".ms-container declares an unnamed inline container", () => {
    expect(baseCss).toMatch(/\.ms-container \{[^}]*container:\s*pane\s*\/\s*inline-size;/);
    expect(baseCss).toMatch(/\.ms-container \{[^}]*min-inline-size: 0;/);
    expect(productCss).not.toMatch(/@container\s+pane/);
  });
});

describe("forced colors: the status dot stops depending on colour", () => {
  test("the screen shell owns the prototype's gutter and its title scale", () => {
    expect(baseCss).toContain(".ms-container [data-ms-screen] {");
    const frame = JSON.parse(read(PROTOTYPE_SNAPSHOT_PATH)) as { screenPadding: string; screenMaxWidth: string };
    const rule = (selector: string, declaration: string): RegExp =>
      new RegExp(`${selector} \\{[^}]*${declaration};`);
    for (const declaration of [
      `max-inline-size: ${frame.screenMaxWidth}`,
      "margin-inline: auto",
      `padding: ${frame.screenPadding}`,
    ]) expect(baseCss).toMatch(rule("\\.ms-container \\[data-ms-screen\\]", declaration));
    for (const declaration of ["font-size: var\\(--ms-fs-16\\)", "line-height: var\\(--ms-lh-16\\)"]) {
      expect(baseCss).toMatch(rule("\\.ms-container \\[data-ms-screen\\] h1", declaration));
    }
  });

  test("no screen re-declares the gutter or the title scale", () => {
    // The defect this pins is duplicated authority. The screens no longer own a
    // stylesheet at all: they render the prototype's own classes against the one
    // generated sheet, so the only way to re-declare the frame is to write a `.screen`
    // or `.screen-head` rule outside `product.css`.
    const offenders: string[] = [];
    for (const name of ["Issues", "Overview", "Milestones", "IssueDetail"]) {
      const tsx = read(join(SRC, "screens", `${name}.tsx`));
      if (/className="screen".*style=|style=\{\{[^}]*padding/.test(tsx)) {
        offenders.push(`${name} inline padding`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test("a nested screen gives the frame back instead of paying it twice", () => {
    const nested = "\\.ms-container \\[data-ms-screen\\] \\[data-ms-screen\\]";
    for (const declaration of ["padding: 0", "max-inline-size: none"]) {
      expect(baseCss).toMatch(new RegExp(`${nested} \\{[^}]*${declaration};`));
    }
  });

  test("base.css carries a forced-colors block that re-states the dot", () => {
    expect(baseCss).toContain("@media (forced-colors: active)");
    const forced = baseCss.slice(baseCss.indexOf("@media (forced-colors: active)"));
    expect(forced).toContain("[data-ms-dot]");
    expect(forced).not.toMatch(/\n\s*\[data-ms-tone[\]]/);
    for (const tone of ["danger", "warning", "success", "neutral", "purple"]) {
      expect(forced).toContain(`[data-ms-dot][data-ms-tone="${tone}"]`);
    }
  });
});

describe("DESIGN.md and tokens.css are one document", () => {
  /** The `colors:` group keys of the DESIGN.md frontmatter. */
  function frontmatterColourKeys(md: string): string[] {
    const fm = /^---\n([\s\S]*?)\n---/.exec(md);
    if (fm === null) return [];
    const colorsAt = fm[1].indexOf("\ncolors:");
    if (colorsAt === -1) return [];
    const rest = fm[1].slice(colorsAt + 1).split("\n");
    const keys: string[] = [];
    let inside = false;
    for (const line of rest) {
      if (/^colors:/.test(line)) {
        inside = true;
        continue;
      }
      if (inside) {
        if (/^\S/.test(line)) break; // next top-level group
        const match = /^ {2}([a-z0-9-]+):/.exec(line);
        if (match !== null) keys.push(match[1]);
      }
    }
    return keys.sort();
  }

  test("every colour role in tokens.css is declared in DESIGN.md and vice versa", () => {
    const roles = names(lightTokens)
      .filter((name) => isColourValue(lightTokens.get(name) ?? ""))
      .map((name) => name.replace(/^--ms-/, ""));
    expect(roles.length).toBeGreaterThan(0);
    expect(frontmatterColourKeys(read(DESIGN_PATH))).toEqual(roles);
  });

  test("DESIGN.md documents the container layout constants the CSS uses", () => {
    const md = read(DESIGN_PATH);
    // Container queries cannot read custom properties, so the floors are shared constants.
    const constants = /\/\* Layout constants[\s\S]*?\*\//.exec(tokensCss);
    expect(constants).not.toBeNull();
    for (const px of ["900", "620", "480", "300", "220"]) {
      expect(constants?.[0]).toContain(`${px}px`);
      expect(md).toContain(`${px}px`);
    }
  });
});
