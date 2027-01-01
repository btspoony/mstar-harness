// see skills/mstar-design-md/SKILL.md
// see skills/mstar-design-md/references/design-md-spec.md
// see skills/mstar-design-md/references/completeness-checklist.md
import { describe, expect, test } from "bun:test";
import {
  assertLightDarkParity,
  completenessLevel,
  parseDesignFrontmatter,
  validateDesignTokenFrontmatter,
} from "../src/domains/lint/design-md.js";
import {
  checkDesignContrast,
  checkFixtureSync,
  checkSingleSource,
  knownTokensByTheme,
  parseDesignFixture,
  scanDanglingCssVars,
  wcagContrastRatio,
} from "../src/domains/lint/design-md-checks.js";

const DEFAULT_TYPOGRAPHY = `  copy-16:
    fontFamily: Geist Sans
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: 0`;

const DEFAULT_COLORS = `  background-100: "#ffffff"
  gray-1000: "#171717"
  blue-700: "#0066ff"`;

const DEFAULT_SPACING = `  base: 4px
  1: 4px`;

const DEFAULT_ROUNDED = `  sm: 6px`;

function buildFm(opts: {
  name?: string;
  description?: string;
  colors?: string | null;
  typography?: string;
  spacing?: string;
  rounded?: string;
  components?: string;
} = {}): string {
  const lines = [
    "---",
    "version: 0.1.0",
    `name: ${JSON.stringify(opts.name ?? "Acme Design")}`,
    `description: ${JSON.stringify(opts.description ?? "Test fixture.")}`,
  ];
  if (opts.colors !== null) lines.push("colors:", opts.colors ?? DEFAULT_COLORS);
  lines.push("typography:", opts.typography ?? DEFAULT_TYPOGRAPHY);
  lines.push("spacing:", opts.spacing ?? DEFAULT_SPACING);
  lines.push("rounded:", opts.rounded ?? DEFAULT_ROUNDED);
  if (opts.components) lines.push("components:", opts.components);
  lines.push("---", "");
  return lines.join("\n");
}

const FM_LEVEL1 = buildFm({
  description: "Acme Design is a minimal, high-contrast design system. This is the Light theme.",
  colors: `  background-100: "#ffffff"
  # LEVEL2_PLACEHOLDER: secondary surface — uncomment when upgrading
  # background-200: "#f5f5f5"
  gray-1000: "#171717"
  gray-900: "#666666"
  blue-700: "#0066ff"
  red-700: "#e60000"
  amber-700: "#ffaa00"`,
  typography: `${DEFAULT_TYPOGRAPHY}
  heading-32:
    fontFamily: Geist Sans
    fontSize: 32px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: -0.02em`,
  spacing: `  base: 4px
  1: 4px
  2: 8px
  3: 12px
  4: 16px
  6: 24px`,
});

const FM_LEVEL3 = buildFm({
  description: "Acme Design full design system. Light theme; dark theme at DESIGN.dark.md.",
  colors: `  background-100: "#ffffff"
  background-200: "#f5f5f5"
  background-300: "#e5e5e5"
  gray-100: "#f5f5f5"
  gray-200: "#ebebeb"
  gray-300: "#e6e6e6"
  gray-400: "#eaeaea"
  gray-500: "#c9c9c9"
  gray-600: "#a8a8a8"
  gray-700: "#8f8f8f"
  gray-800: "#7d7d7d"
  gray-900: "#666666"
  gray-1000: "#171717"
  gray-alpha-100: "#0000000d"
  gray-alpha-200: "#00000015"
  gray-alpha-300: "#0000001a"
  gray-alpha-400: "#00000014"
  gray-alpha-500: "#00000036"
  gray-alpha-600: "#0000003d"
  blue-700: "#006bff"
  blue-800: "#0059ec"
  blue-900: "#005ff2"
  blue-1000: "#002359"
  red-700: "#fc0035"
  red-800: "#ea001d"
  red-900: "#d8001b"
  red-1000: "#47000c"
  amber-700: "#ffae00"
  amber-800: "#ff9300"
  amber-900: "#aa4d00"
  amber-1000: "#561900"
  green-700: "#28a948"
  green-800: "#279141"
  green-900: "#107d32"
  green-1000: "#003a00"
  teal-700: "#00ac96"
  teal-800: "#00927f"
  teal-900: "#007f70"
  teal-1000: "#003f34"
  purple-700: "#a000f8"
  purple-800: "#8500d1"
  purple-900: "#7d00cc"
  purple-1000: "#2f004e"
  pink-700: "#f22782"
  pink-800: "#e4106e"
  pink-900: "#c41562"
  pink-1000: "#460523"
  blue-700-p3: "oklch(57.61% 0.2508 258.23)"`,
  typography: `${DEFAULT_TYPOGRAPHY}
  heading-32:
    fontFamily: Geist Sans
    fontSize: 32px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: -0.02em
  heading-24:
    fontFamily: Geist Sans
    fontSize: 24px
    fontWeight: 600
    lineHeight: 32px
    letterSpacing: -0.01em
  heading-20:
    fontFamily: Geist Sans
    fontSize: 20px
    fontWeight: 600
    lineHeight: 26px
    letterSpacing: -0.005em
  label-14:
    fontFamily: Geist Sans
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0
  button-14:
    fontFamily: Geist Sans
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0`,
  spacing: `  base: 4px
  1: 4px
  2: 8px
  3: 12px
  4: 16px
  6: 24px
  8: 32px
  10: 40px
  16: 64px
  24: 96px`,
  rounded: `  sm: 6px
  md: 12px
  lg: 16px
  full: 9999px`,
  components: `  button-primary:
    backgroundColor: "{colors.gray-1000}"
    textColor: "{colors.background-100}"
    typography: "{typography.button-14}"
    rounded: "{rounded.sm}"
    padding: "0 10px"
    height: 40px
  button-secondary:
    backgroundColor: "{colors.background-100}"
    textColor: "{colors.gray-1000}"
    typography: "{typography.button-14}"
    rounded: "{rounded.sm}"
    padding: "0 10px"
    height: 40px
  button-small:
    typography: "{typography.button-14}"
    rounded: "{rounded.sm}"
    padding: "0 6px"
    height: 32px
  input:
    backgroundColor: "{colors.background-100}"
    textColor: "{colors.gray-1000}"
    typography: "{typography.label-14}"
    rounded: "{rounded.sm}"
    padding: "0 12px"
    height: 40px
  card:
    backgroundColor: "{colors.background-100}"
    rounded: "{rounded.lg}"
  modal:
    backgroundColor: "{colors.background-200}"
    rounded: "{rounded.md}"
  tooltip:
    backgroundColor: "{colors.gray-1000}"
    rounded: "{rounded.sm}"
  menu:
    backgroundColor: "{colors.background-100}"
    rounded: "{rounded.md}"`,
});

const FM_DARK = FM_LEVEL3
  .replace(/"#ffffff"/, '"#111111"')
  .replace(/"#f5f5f5"/, '"#1a1a1a"')
  .replace(/"#e5e5e5"/, '"#242424"')
  .replace(/"#171717"/, '"#f5f5f5"')
  .replace(/"#666666"/, '"#a3a3a3"')
  .replace(/"#006bff"/, '"#58a6ff"');

const FM_NONE = "# Acme Design\n\nAcme Design is a minimal design system.\n";

const codesOf = (g: { violations: { code: string }[] }) => g.violations.map((v) => v.code);

describe("parseDesignFrontmatter", () => {
  test("parses the five token groups from a full frontmatter", () => {
    const fm = parseDesignFrontmatter(FM_LEVEL3);
    expect(fm).not.toBeNull();
    expect(fm!.colors["background-100"]).toBe("#ffffff");
    expect(fm!.colors["blue-700-p3"]).toBe("oklch(57.61% 0.2508 258.23)");
    expect((fm!.typography["copy-16"] as Record<string, unknown>).fontFamily).toBe("Geist Sans");
    expect(fm!.spacing.base).toBe("4px");
    expect(fm!.spacing["10"]).toBe("40px");
    expect(fm!.rounded.full).toBe("9999px");
    expect((fm!.components["button-primary"] as Record<string, unknown>).height).toBe("40px");
  });

  test("skips commented-out (LEVEL2_PLACEHOLDER) keys and returns null without frontmatter", () => {
    const fm = parseDesignFrontmatter(FM_LEVEL1);
    expect(fm!.colors["background-200"]).toBeUndefined();
    expect(fm!.colors["background-100"]).toBe("#ffffff");
    expect(parseDesignFrontmatter(FM_NONE)).toBeNull();
  });
});

describe("validateDesignTokenFrontmatter", () => {
  test.each([
    ["Level 3", FM_LEVEL3],
    ["Level 1", FM_LEVEL1],
  ])("passes complete %s frontmatter", (_label, input) => {
    const result = validateDesignTokenFrontmatter(input);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test.each([
    ["missing frontmatter block", FM_NONE, ["design-md.tokens.missing-frontmatter"]],
    ["missing colors group", buildFm({ colors: null }), ["design-md.tokens.missing-group"]],
    [
      "invalid color and placeholder values",
      buildFm({ colors: '  background-100: "not-a-color"\n  gray-1000: "[#171717]"\n  blue-700: "#0066ff"' }),
      ["design-md.tokens.color-format", "design-md.tokens.placeholder"],
    ],
    [
      "typography missing one of five required properties",
      buildFm({ typography: "  copy-16:\n    fontFamily: Geist Sans\n    fontSize: 16px\n    fontWeight: 400\n    lineHeight: 1.6" }),
      ["design-md.tokens.typography-shape"],
    ],
    [
      "spacing without base and non-px value",
      buildFm({ spacing: '  1: 4px\n  2: 8px\n  3: "12"' }),
      ["design-md.tokens.spacing-base", "design-md.tokens.spacing-format"],
    ],
    [
      "rounded value not in px",
      buildFm({ rounded: '  sm: "6rem"' }),
      ["design-md.tokens.rounded-format"],
    ],
  ])("reports %s", (_label, input, expectedCodes) => {
    const result = validateDesignTokenFrontmatter(input);
    expect(result.ok).toBe(false);
    expect(codesOf(result)).toEqual(expect.arrayContaining(expectedCodes));
    if (expectedCodes[0] === "design-md.tokens.missing-group") {
      expect(result.violations.filter((v) => v.code === "design-md.tokens.missing-group")).toHaveLength(1);
    }
  });

  test("reports unresolvable {path} references in components", () => {
    const input = buildFm({
      colors: '  background-100: "#ffffff"\n  gray-1000: "#171717"',
      components: `  button-primary:
    backgroundColor: "{colors.gray-1000}"
    typography: "{typography.copy-16}"
    rounded: "{rounded.sm}"
    height: 40px
  button-error:
    backgroundColor: "{colors.red-800}"`,
    });
    const result = validateDesignTokenFrontmatter(input);
    expect(result.ok).toBe(false);
    const refViolations = result.violations.filter((v) => v.code === "design-md.tokens.ref-unresolved");
    expect(refViolations).toHaveLength(1);
    expect(refViolations[0]!.message).toContain("{colors.red-800}");
  });
});

describe("assertLightDarkParity", () => {
  test("passes when keys match regardless of differing values", () => {
    expect(assertLightDarkParity(FM_LEVEL3, FM_DARK)).toEqual({ ok: true, violations: [] });
  });

  test.each([
    [
      "token missing in dark",
      FM_DARK.replace(/\n  gray-alpha-100: "#0000000d"/, ""),
      "design-md.parity.missing-dark",
      "colors.gray-alpha-100",
    ],
    [
      "token missing in light",
      FM_DARK.replace('  blue-700-p3: "oklch(57.61% 0.2508 258.23)"\n', '  blue-700-p3: "oklch(57.61% 0.2508 258.23)"\n  extra-token: "#123456"\n'),
      "design-md.parity.missing-light",
      "extra-token",
    ],
    ["missing frontmatter in dark", FM_NONE, "design-md.parity.missing-frontmatter", ""],
  ])("flags %s", (_label, dark, expectedCode, expectedText) => {
    const result = assertLightDarkParity(FM_LEVEL3, dark);
    expect(result.ok).toBe(false);
    const hit = result.violations.find((v) => v.code === expectedCode);
    expect(hit).toBeDefined();
    if (expectedText) expect(hit!.message).toContain(expectedText);
  });
});

describe("completenessLevel", () => {
  test("Level 1 audits as MVP with unverified body, Level 2 placeholders, and per-level items", () => {
    const result = completenessLevel(FM_LEVEL1);
    expect(result.level).toBe("MVP");
    expect(result.bodyUnverified).toBe(true);
    expect(result.placeholders.length).toBeGreaterThan(0);
    expect(result.placeholders.some((p) => p.level === 2)).toBe(true);
    expect(result.upgradeTo).toBe(2);
    expect(result.items.find((i) => i.id === "type-copy")?.ok).toBe(true);
    const label = result.items.find((i) => i.id === "type-label");
    expect(label).toMatchObject({ ok: false, level: 2 });
  });

  test("Level 3 audits as Production with full body checklist and Standard without it", () => {
    const body = [
      "breakpoints-2", "breakpoints-4", "components-button-states", "components-input-states",
      "spacing-rhythm", "dark-exists", "dark-parity", "elevation-shadows",
      "motion-easing", "motion-durations", "motion-reduced", "voice-content",
    ];
    expect(completenessLevel(FM_LEVEL3, body)).toMatchObject({ level: "Production", missing: [], bodyUnverified: false });
    expect(completenessLevel(FM_LEVEL3).level).toBe("Standard");
  });

  test("missing gray-900 and template placeholder values demote below MVP", () => {
    const noGray900 = completenessLevel(FM_LEVEL1.replace(/\n  gray-900: "#666666"/, ""));
    expect(noGray900.level).toBe("BELOW_MVP");
    expect(noGray900.missing).toContain("colors-text");

    const placeholderDoc = buildFm({
      name: "[Design System Name]",
      description: "[Design System Name] is a minimal design system.",
      colors: '  background-100: "[#ffffff]"\n  gray-1000: "#171717"\n  gray-900: "#666666"\n  blue-700: "#0066ff"\n  red-700: "#e60000"\n  amber-700: "#ffaa00"',
      typography: '  copy-16:\n    fontFamily: "[font-family]"\n    fontSize: 16px\n    fontWeight: 400\n    lineHeight: 1.6\n    letterSpacing: 0\n  heading-32:\n    fontFamily: "[font-family]"\n    fontSize: 32px\n    fontWeight: 600\n    lineHeight: 1.2\n    letterSpacing: -0.02em',
      spacing: "  base: 4px\n  1: 4px\n  2: 8px\n  3: 12px\n  4: 16px\n  6: 24px",
    });
    const placeholders = completenessLevel(placeholderDoc);
    expect(placeholders.level).toBe("BELOW_MVP");
    expect(placeholders.missing).toEqual(expect.arrayContaining(["name-description", "colors-background", "type-copy"]));
  });
});

describe("V7-C1a additive frontmatter & pure checks", () => {
  const withGeometry = `${FM_LEVEL1.trimEnd().replace(/\n---$/, "")}
geometry:
  bodyTypography: "{typography.copy-16}"
  controlHeights:
    sm: "26px"
    md: "30px"
  rowHeights:
    head: "34px"
  tabHeight: "32px"
surfacePatterns:
  settingsContainer: "GroupCard + ListRow"
primitiveGlobs:
  - "src/primitives/**/*.{ts,tsx}"
designSystem:
  fixture: "src/ds/fixture.json"
  consumerRoots:
    - "src/app"
  generatedStylesheet: "src/app/tokens.css"
---
`;

  test("validates additive geometry, surfacePatterns, primitiveGlobs, and designSystem keys", () => {
    expect(validateDesignTokenFrontmatter(withGeometry).ok).toBe(true);
    const bad = withGeometry
      .replace('sm: "26px"', 'sm: "2rem"')
      .replace('bodyTypography: "{typography.copy-16}"', 'bodyTypography: "{typography.missing}"');
    const res = validateDesignTokenFrontmatter(bad);
    expect(res.ok).toBe(false);
    expect(codesOf(res)).toEqual(
      expect.arrayContaining(["design-md.tokens.geometry-shape", "design-md.tokens.ref-unresolved"]),
    );
  });

  test("checks geometry parity across light and dark DESIGN files", () => {
    const darkMissing = withGeometry.replace('\n  tabHeight: "32px"', "");
    const res = assertLightDarkParity(withGeometry, darkMissing);
    expect(res.ok).toBe(false);
    expect(codesOf(res)).toContain("design-md.parity.missing-dark");
    expect(res.violations[0]!.message).toContain("geometry.tabHeight");
  });

  test("reports stale doc keys, oklch contrast failures, and unexpired allowlist suppression", () => {
    const fixture = parseDesignFixture(JSON.stringify({
      themes: {
        light: {
          primitive: {
            "background-100": "#ffffff",
            "gray-1000": "#171717",
            "gray-900": "#666666",
          },
        },
      },
    }));
    const sync = checkFixtureSync(fixture, buildFm({
      colors: '  background-100: "#ffffff"\n  gray-1000: "#171717"\n  gray-900: "#666666"\n  retired-color: "#112233"',
    }));
    expect(sync.ok).toBe(false);
    expect(codesOf(sync)).toContain("design-md.fixture.stale-doc-key");

    const ratio = wcagContrastRatio("oklch(0% 0 0)", "oklch(100% 0 0)");
    expect(ratio).not.toBeNull();
    expect(ratio!).toBeGreaterThan(20);

    const lowContrast = checkDesignContrast(buildFm({
      colors: '  background-100: "#ffffff"\n  gray-1000: "#cccccc"\n  gray-900: "#666666"',
    }));
    expect(lowContrast.ok).toBe(false);
    expect(codesOf(lowContrast)).toContain("design-md.contrast.text-aa");

    const css = scanDanglingCssVars(
      [{ file: "src/app/a.css", text: "/* var(--ignored) */ .a { background: var(--ok); color: var(--miss); }" }],
      { light: new Set(["ok"]) },
    );
    expect(css.dangling.map((d) => d.name)).toEqual(["miss"]);

    const ss = checkSingleSource({
      files: [
        { file: "src/primitives/Btn.tsx", text: 'const c = "h-9";\n' },
        { file: "src/app/Page.tsx", text: 'const c = "text-[13px]";\n' },
      ],
      primitiveGlobs: ["src/primitives/**/*.{ts,tsx}"],
      diffRanges: new Map([["src/app/Page.tsx", [[1, 1]]]]),
      allowlist: [
        { rule: "primitive-hardcode", file: "src/primitives/Btn.tsx", key: "h-9", expires: "2099-12-31", approvedBy: "owner" },
      ],
      todayIso: "2026-12-29",
    });
    expect(ss.allowlisted).toHaveLength(1);
    expect(ss.findings).toHaveLength(1);
    expect(ss.findings[0]!.key).toBe("text-[13px]");
  });
});

describe("knownTokensByTheme generated stylesheet tokens", () => {
  const stylesheet = `
    @charset "UTF-8";
    @import url("fonts.css");
    @namespace svg url("http://www.w3.org/2000/svg");
    :root {
      --ms-bg-surface: #ffffff;
      --ms-space-2: 8px;
      --ms-loop: var(--ms-loop);
      /* --ms-commented: 1px; */
    }
    [data-ms-theme="light"] {
      --ms-light-only: #fafafa;
    }
    [data-ms-theme="dark"] {
      --ms-bg-surface: #14171b;
      --ms-dark-only: #123456;
    }
  `;

  test("parses :root and dark blocks, ignores comments and self-references, and inherits root into dark", () => {
    const tokens = knownTokensByTheme(undefined, null, null, stylesheet);
    expect(tokens.light?.has("ms-bg-surface")).toBe(true);
    expect(tokens.light?.has("ms-space-2")).toBe(true);
    expect(tokens.light?.has("ms-dark-only")).toBe(false);
    expect(tokens.light?.has("ms-loop")).toBe(false);
    expect(tokens.light?.has("ms-commented")).toBe(false);
    expect(tokens.light?.has("ms-light-only")).toBe(true);
    expect(tokens.light?.has("ms-dark-only")).toBe(false);
    expect(tokens.dark?.has("ms-bg-surface")).toBe(true);
    expect(tokens.dark?.has("ms-space-2")).toBe(true);
    expect(tokens.dark?.has("ms-dark-only")).toBe(true);
    expect(tokens.dark?.has("ms-light-only")).toBe(false);
    expect(tokens.dark?.has("ms-loop")).toBe(false);
  });

  test("adds global root tokens to every fixture theme without leaking theme-specific declarations", () => {
    const fixture = parseDesignFixture(JSON.stringify({
      themes: {
        light: { primitive: { "gray-1000": "#171717" } },
        dark: { primitive: { "gray-1000": "#f5f5f5" } },
        sepia: { primitive: { "gray-1000": "#3b2f1f" } },
      },
    }));
    const tokens = knownTokensByTheme(fixture, null, null, stylesheet);
    expect(tokens.sepia?.has("gray-1000")).toBe(true);
    expect(tokens.sepia?.has("ms-space-2")).toBe(true);
    expect(tokens.sepia?.has("ms-light-only")).toBe(false);
    expect(tokens.sepia?.has("ms-dark-only")).toBe(false);
    expect(tokens.light?.has("ms-light-only")).toBe(true);
    expect(tokens.light?.has("ms-dark-only")).toBe(false);
    expect(tokens.dark?.has("ms-light-only")).toBe(false);
    expect(tokens.dark?.has("ms-dark-only")).toBe(true);
  });

  test("merges stylesheet tokens into fixture themes and keeps the three-argument result unchanged", () => {
    const fixture = parseDesignFixture(JSON.stringify({
      themes: {
        light: { primitive: { "gray-1000": "#171717" } },
        dark: { primitive: { "gray-1000": "#f5f5f5" } },
      },
    }));
    const withoutSheet = knownTokensByTheme(fixture, null, null);
    expect(withoutSheet.light?.has("ms-space-2")).toBe(false);
    const withSheet = knownTokensByTheme(fixture, null, null, stylesheet);
    expect(withSheet.light?.has("gray-1000")).toBe(true);
    expect(withSheet.light?.has("ms-space-2")).toBe(true);
    expect(withSheet.dark?.has("ms-dark-only")).toBe(true);
    const fm = parseDesignFrontmatter(buildFm());
    expect(knownTokensByTheme(undefined, fm, null).light?.has("ms-space-2")).toBe(false);
  });

  test("flags a dark-only token in light while root tokens stay valid in dark", () => {
    const tokens = knownTokensByTheme(undefined, null, null, stylesheet);
    const scan = scanDanglingCssVars(
      [{ file: "src/app/view.css", text: ".a { color: var(--ms-bg-surface); gap: var(--ms-space-2); outline-color: var(--ms-dark-only); }" }],
      tokens,
    );
    expect(scan.dangling.map((d) => `${d.name}@${d.theme}`)).toEqual(["ms-dark-only@light"]);
  });
});

const SEMANTIC_FM = `---
version: 0.1.0
name: "Semantic Design"
description: "Semantic role tokens only."
colors:
  bg-canvas: "#f6f7f8"
  bg-surface: "#ffffff"
  text-primary: "#191c20"
  text-secondary: "#565d67"
  text-muted: "#6d727b"
  accent: "#2f6fed"
  success: "#17784a"
  warning: "#96590a"
  danger: "#b3261e"
typography:
  page-title:
    fontFamily: Geist Sans
    fontSize: 20px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: 0
  screen-title:
    fontFamily: Geist Sans
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: 0
  emphasis:
    fontFamily: Geist Sans
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0
  body:
    fontFamily: Geist Sans
    fontSize: 13px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0
spacing:
  base: 4px
  1: 4px
  2: 8px
  3: 12px
  4: 16px
  6: 24px
rounded:
  sm: 4px
---
`;

const SEMANTIC_DARK_CSS = `[data-ms-theme="dark"] {
  --ms-bg-canvas: #0c0e11;
  --ms-bg-surface: #14171b;
  --ms-text-primary: #e7eaee;
  --ms-text-secondary: #a4acb7;
  --ms-text-muted: #7c8491;
  --ms-accent: #7aa2ff;
  --ms-success: #4cbd85;
  --ms-warning: #dda65c;
  --ms-danger: #f08078;
}`;

describe("semantic role token completeness and contrast", () => {
  test("audits semantic role tokens at Level 1 and rejects missing semantic roles", () => {
    const result = completenessLevel(SEMANTIC_FM);
    expect(result.level).toBe("MVP");
    for (const id of ["colors-background", "colors-text", "colors-accent", "colors-semantic", "type-copy", "type-heading"]) {
      expect(result.items.find((item) => item.id === id)?.ok).toBe(true);
    }

    const noMuted = completenessLevel(SEMANTIC_FM.replace('  text-muted: "#6d727b"\n', ""));
    expect(noMuted.level).toBe("BELOW_MVP");
    expect(noMuted.missing).toContain("colors-text");

    const noAccent = completenessLevel(SEMANTIC_FM.replace('  accent: "#2f6fed"\n', ""));
    expect(noAccent.missing).toContain("colors-accent");

    const noDanger = completenessLevel(SEMANTIC_FM.replace('  danger: "#b3261e"\n', ""));
    expect(noDanger.missing).toContain("colors-semantic");
  });

  test("recognizes a dark block in the generated stylesheet as single-file dark parity", () => {
    const dual = completenessLevel(SEMANTIC_FM, undefined, { generatedStylesheetCss: SEMANTIC_DARK_CSS });
    expect(dual.level).toBe("MVP");
    expect(dual.items.find((item) => item.id === "dark-exists")?.ok).toBe(true);
    expect(dual.items.find((item) => item.id === "dark-parity")?.ok).toBe(true);

    const lightOnly = completenessLevel(SEMANTIC_FM, undefined, { generatedStylesheetCss: ":root { --ms-bg-surface: #ffffff; }\n" });
    expect(lightOnly.items.find((item) => item.id === "dark-exists")?.ok).toBe(false);
  });

  test("measures semantic text, accent and status pairs for light and dark themes", () => {
    const result = checkDesignContrast(SEMANTIC_FM, undefined, undefined, SEMANTIC_DARK_CSS);
    expect(result.ok).toBe(true);
    expect(result.measurements.length).toBeGreaterThan(0);
    expect(result.measurements.some((m) => m.theme === "light" && m.foreground === "text-primary" && m.background === "bg-surface")).toBe(true);
    expect(result.measurements.some((m) => m.theme === "dark" && m.foreground === "text-primary" && m.background === "bg-canvas")).toBe(true);
    expect(result.measurements.some((m) => m.theme === "light" && m.foreground === "danger")).toBe(true);

    const low = checkDesignContrast(SEMANTIC_FM.replace('  text-primary: "#191c20"', '  text-primary: "#cccccc"'));
    expect(low.ok).toBe(false);
    expect(low.violations.some((v) => v.code === "design-md.contrast.text-aa")).toBe(true);
  });

  test("separates dark existence from parity and detects padding-only dark blocks", () => {
    const paddingOnly = completenessLevel(SEMANTIC_FM, undefined, { generatedStylesheetCss: '[data-ms-theme="dark"] { --ms-padding: 4px; }\n' });
    expect(paddingOnly.items.find((item) => item.id === "dark-exists")?.ok).toBe(true);
    expect(paddingOnly.items.find((item) => item.id === "dark-parity")?.ok).toBe(false);

    const partial = completenessLevel(SEMANTIC_FM, undefined, { generatedStylesheetCss: '[data-ms-theme="dark"] { --ms-text-primary: #e7eaee; }\n' });
    expect(partial.items.find((item) => item.id === "dark-exists")?.ok).toBe(true);
    expect(partial.items.find((item) => item.id === "dark-parity")?.ok).toBe(false);

    const dotDark = completenessLevel(SEMANTIC_FM, undefined, {
      generatedStylesheetCss: `.dark {${SEMANTIC_DARK_CSS.slice(SEMANTIC_DARK_CSS.indexOf("{") + 1)}`,
    });
    expect(dotDark.items.find((item) => item.id === "dark-exists")?.ok).toBe(true);
    expect(dotDark.items.find((item) => item.id === "dark-parity")?.ok).toBe(true);
  });

  test("resolves root inheritance and var aliases and reports unresolved contrast pairs", () => {
    const inherited = checkDesignContrast(
      SEMANTIC_FM,
      undefined,
      undefined,
      ':root { --ms-bg-surface: #ffffff; }\n[data-ms-theme="dark"] { --ms-text-primary: #ffffff; }\n',
    );
    expect(inherited.ok).toBe(false);
    expect(inherited.measurements.some((m) => m.theme === "dark" && m.foreground === "text-primary" && m.background === "bg-surface" && !m.ok)).toBe(true);
    expect(inherited.violations.some((v) => v.code === "design-md.contrast.text-aa")).toBe(true);

    const aliased = checkDesignContrast(
      SEMANTIC_FM,
      undefined,
      undefined,
      ':root { --ms-white: #ffffff; --ms-bg-surface: var(--ms-white); }\n[data-ms-theme="dark"] { --ms-text-primary: var(--ms-white); }\n',
    );
    expect(aliased.ok).toBe(false);
    expect(aliased.measurements.some((m) => m.theme === "dark" && m.foreground === "text-primary" && m.foregroundValue === "#ffffff" && m.backgroundValue === "#ffffff" && !m.ok)).toBe(true);

    const unresolved = checkDesignContrast(
      SEMANTIC_FM,
      undefined,
      undefined,
      ':root { --ms-bg-surface: var(--ms-missing); }\n[data-ms-theme="dark"] { --ms-text-primary: #ffffff; }\n',
    );
    expect(unresolved.ok).toBe(false);
    expect(unresolved.skipped.length).toBeGreaterThan(0);
    expect(unresolved.violations.some((v) => v.code === "design-md.contrast.unresolved")).toBe(true);
  });

  test("measures opaque rgb() and hsl() colors and keeps transparent or invalid values unresolved", () => {
    expect(wcagContrastRatio("rgb(0 0 0)", "rgb(255 255 255)")).toBeGreaterThan(20);
    expect(wcagContrastRatio("rgba(255, 255, 255, 1)", "rgb(0, 0, 0)")).toBeGreaterThan(20);
    expect(wcagContrastRatio("hsl(0 0% 0%)", "hsl(0 0% 100%)")).toBeGreaterThan(20);
    const css = `:root {
      --ms-bg-surface: rgb(255 255 255);
      --ms-bg-canvas: hsl(0 0% 97%);
      --ms-text-primary: rgb(10 10 10);
      --ms-text-secondary: rgb(60 60 60);
      --ms-text-muted: hsl(0 0% 35%);
      --ms-accent: rgb(0 80 200);
      --ms-success: hsl(140 80% 20%);
      --ms-warning: hsl(35 90% 25%);
      --ms-danger: rgb(160 20 20);
    }
    [data-ms-theme="dark"] {
      --ms-bg-surface: rgb(20 20 20);
      --ms-bg-canvas: hsl(0 0% 10%);
      --ms-text-primary: rgb(240 240 240);
      --ms-text-secondary: hsl(0 0% 80%);
      --ms-text-muted: hsl(0 0% 70%);
      --ms-accent: rgb(120 160 255);
      --ms-success: hsl(140 60% 55%);
      --ms-warning: hsl(35 85% 60%);
      --ms-danger: rgb(240 130 120);
    }`;
    const measured = checkDesignContrast(SEMANTIC_FM, undefined, undefined, css);
    expect(measured.skipped).toEqual([]);
    expect(measured.ok).toBe(true);
    expect(measured.measurements.some((m) => m.theme === "dark" && m.foreground === "text-primary" && m.foregroundValue === "rgb(240 240 240)" && m.ok)).toBe(true);

    const commaOpaque = checkDesignContrast(
      SEMANTIC_FM,
      undefined,
      undefined,
      ':root { --ms-bg-surface: rgba(255, 255, 255, 1); --ms-text-primary: rgb(0, 0, 0); }\n',
    );
    expect(commaOpaque.skipped).toEqual([]);
    expect(commaOpaque.ok).toBe(true);

    const transparent = checkDesignContrast(
      SEMANTIC_FM,
      undefined,
      undefined,
      ':root { --ms-bg-surface: rgba(255, 255, 255, 0.5); --ms-text-primary: rgb(0 0 0); }\n',
    );
    expect(transparent.ok).toBe(false);
    expect(transparent.skipped.length).toBeGreaterThan(0);
    expect(transparent.violations.some((v) => v.code === "design-md.contrast.unresolved")).toBe(true);

    const fullyTransparent = checkDesignContrast(
      SEMANTIC_FM,
      undefined,
      undefined,
      ':root { --ms-bg-surface: rgba(255, 255, 255, 0); --ms-text-primary: rgb(0, 0, 0); }\n',
    );
    expect(fullyTransparent.ok).toBe(false);
    expect(fullyTransparent.skipped.length).toBeGreaterThan(0);
    expect(fullyTransparent.violations.some((v) => v.code === "design-md.contrast.unresolved")).toBe(true);

    const invalid = checkDesignContrast(
      SEMANTIC_FM,
      undefined,
      undefined,
      ':root { --ms-bg-surface: rgb(not-a-color); --ms-text-primary: hsl(0 0% 0%); }\n',
    );
    expect(invalid.ok).toBe(false);
    expect(invalid.skipped.length).toBeGreaterThan(0);
  });

  test("merges root and dark declarations in stylesheet source order", () => {
    const darkThenRoot = '[data-ms-theme="dark"] { --ms-bg-surface: #000000; --ms-text-primary: #ffffff; }\n:root { --ms-bg-surface: #ffffff; --ms-text-primary: #111111; }\n';
    const rootWins = checkDesignContrast(SEMANTIC_FM, undefined, undefined, darkThenRoot);
    expect(rootWins.measurements.some((m) => m.theme === "dark" && m.foreground === "text-primary" && m.foregroundValue === "#111111" && m.backgroundValue === "#ffffff" && m.ok)).toBe(true);

    const rootThenDark = ':root { --ms-bg-surface: #ffffff; --ms-text-primary: #111111; }\n[data-ms-theme="dark"] { --ms-bg-surface: #000000; --ms-text-primary: #000000; }\n';
    const darkWins = checkDesignContrast(SEMANTIC_FM, undefined, undefined, rootThenDark);
    expect(darkWins.measurements.some((m) => m.theme === "dark" && m.foreground === "text-primary" && m.foregroundValue === "#000000" && m.backgroundValue === "#000000" && !m.ok)).toBe(true);

    for (const lowSpecificity of ["html", "*"]) {
      const darkThenLow = `[data-ms-theme="dark"] { --ms-bg-surface: #000000; --ms-text-primary: #000000; }\n${lowSpecificity} { --ms-bg-surface: #ffffff; --ms-text-primary: #000000; }\n`;
      const lowLoses = checkDesignContrast(SEMANTIC_FM, undefined, undefined, darkThenLow);
      expect(lowLoses.measurements.some((m) => m.theme === "dark" && m.foreground === "text-primary" && m.foregroundValue === "#000000" && m.backgroundValue === "#000000" && !m.ok)).toBe(true);
    }
  });
});

describe("checkSingleSource consumerMode contract", () => {
  const files = [
    { file: "src/primitives/Btn.tsx", text: "export const Btn = () => <button />;\n" },
    { file: "src/app/Page.tsx", text: 'export const Page = () => <div className="h-[13px]" />;\n' },
  ];
  const primitiveGlobs = ["src/primitives/**/*.{ts,tsx}"];
  const diffRanges: ReadonlyMap<string, readonly [number, number][]> = new Map([["src/app/Page.tsx", [[1, 1]]]]);

  test("skips consumer scanning and reports skipped-no-consumer-roots when hasConsumerRoots is false with diffRanges", () => {
    const result = checkSingleSource({ files, primitiveGlobs, diffRanges, hasConsumerRoots: false });
    expect(result.consumerMode).toBe("skipped-no-consumer-roots");
    expect(result.checkedConsumerFiles).toBe(0);
    expect(result.findings).toHaveLength(0);
  });

  test("reports skipped-no-consumer-roots when hasConsumerRoots is false without diffRanges", () => {
    const result = checkSingleSource({ files, primitiveGlobs, hasConsumerRoots: false });
    expect(result.consumerMode).toBe("skipped-no-consumer-roots");
    expect(result.checkedConsumerFiles).toBe(0);
  });

  test("keeps diff-base mode and detects overrides when hasConsumerRoots is omitted with diffRanges", () => {
    const result = checkSingleSource({ files, primitiveGlobs, diffRanges });
    expect(result.consumerMode).toBe("diff-base");
    expect(result.checkedConsumerFiles).toBe(1);
    expect(result.findings).toEqual([expect.objectContaining({
      rule: "consumer-override",
      file: "src/app/Page.tsx",
      key: "h-[13px]",
    })]);
  });

  test("keeps skipped-no-diff-base mode when hasConsumerRoots is omitted without diffRanges", () => {
    const result = checkSingleSource({ files, primitiveGlobs });
    expect(result.consumerMode).toBe("skipped-no-diff-base");
    expect(result.checkedConsumerFiles).toBe(0);
  });
});
