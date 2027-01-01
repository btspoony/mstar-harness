/** see skills/mstar-design-md/SKILL.md
 * Framework-agnostic DESIGN.md enforcement checks:
 * 1. Bidirectional DESIGN.md <-> resolved fixture.json sync
 * 2. Repo-wide per-theme dangling CSS variable & self-cycle scanner
 * 3. WCAG AA contrast checks (sRGB hex & OKLCH)
 * 4. Single-source guard (primitiveGlobs full-repo hard reject + consumer --diff-base ratchet)
 */
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import type { ValidationResult } from "../../kernel/core.js";
import type { DesignFrontmatter } from "./design-md.js";
import { CSS_DECLARATION_RE, effectiveStylesheetValues, parseDesignFrontmatter, parseStylesheetThemeDeclarations, resolveStylesheetVar } from "./design-md.js";

function violation(severity: ValidationResult["severity"], code: string, message: string, fix?: string): ValidationResult {
  return { ok: false, severity, code, message, fix };
}

const isMap = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const hop = (node: unknown, key: string): unknown =>
  isMap(node) && Object.hasOwn(node, key) ? node[key] : undefined;

function atPath(obj: Record<string, unknown>, dotted: string): unknown {
  return dotted.split(".").reduce<unknown>(hop, obj);
}

function collectLeafPaths(node: unknown, prefix: string): string[] {
  if (!isMap(node)) return [prefix];
  return Object.entries(node).flatMap(([key, child]) => collectLeafPaths(child, `${prefix}.${key}`));
}

// see skills/mstar-design-md/references/enforcement-checks.md - 1. Bidirectional DESIGN.md <-> fixture.json sync

export type FixtureLayer = Readonly<Record<string, string>>;
export type FixtureThemes = Readonly<Record<string, Readonly<Record<string, FixtureLayer>>>>;

export type FixtureDivergence = {
  token: string;
  at: string;
  document: string | undefined;
  fixture: string;
};

export type FixtureStaleKey = {
  at: string;
  document: string;
};

export type FixtureCollision = {
  at: string;
  first: string;
  firstValue: string;
  second: string;
  secondValue: string;
};

export type FixtureSyncResult = {
  ok: boolean;
  compared: number;
  divergences: FixtureDivergence[];
  stale: FixtureStaleKey[];
  collisions: FixtureCollision[];
  unexpressed: Record<string, number>;
  violations: ValidationResult[];
};

const TYPO_PROP: Readonly<Record<string, string>> = {
  family: "fontFamily",
  size: "fontSize",
  weight: "fontWeight",
  line: "lineHeight",
  tracking: "letterSpacing",
};

const RADIUS_KEY: Readonly<Record<string, string>> = {
  control: "sm",
  container: "md",
  pill: "full",
};

const NO_SLOT_COMPONENT = "component layer - frontmatter components is variant-shaped, not token-shaped";
const NO_SLOT_INVARIANT = "font family / breakpoint - carried per typography role, or body-only per the spec";
const NO_SLOT_MOTION = "motion token - body-only unless the frontmatter carries a motion group";
const NO_SLOT_ELEVATION = "elevation token - body-only unless the frontmatter carries an elevation group";

const DOCUMENT_ONLY_KEYS = new Set<string>(["spacing.base"]);

type FixtureSlot = { path: string; target: "light" | "dark" } | { reason: string };

function fixtureTokenSlot(layer: string, name: string, theme: string): FixtureSlot {
  if (layer === "component") return { reason: NO_SLOT_COMPONENT };

  const typo = /^typo-(.+)-(family|size|weight|line|tracking)$/.exec(name);
  if (typo !== null) return { path: `typography.${typo[1]}.${TYPO_PROP[typo[2]!]!}`, target: "light" };

  if (name.startsWith("spacing-")) return { path: `spacing.${name.slice("spacing-".length)}`, target: "light" };

  const radius = /^radius-(control|container|pill)$/.exec(name);
  if (radius !== null) return { path: `rounded.${RADIUS_KEY[radius[1]!]!}`, target: "light" };

  const controlH = /^control-h-(.+)$/.exec(name);
  if (controlH !== null) return { path: `geometry.controlHeights.${controlH[1]!}`, target: "light" };

  const rowH = /^row-h-(.+)$/.exec(name);
  if (rowH !== null) return { path: `geometry.rowHeights.${rowH[1]!}`, target: "light" };

  if (name === "tab-h") return { path: "geometry.tabHeight", target: "light" };

  if (/^(?:duration|ease)-/.test(name)) return { reason: NO_SLOT_MOTION };

  if (name.startsWith("shadow-")) return { reason: NO_SLOT_ELEVATION };

  if (layer === "primitive" && /^(?:font|breakpoint)-/.test(name)) return { reason: NO_SLOT_INVARIANT };

  return { path: `colors.${name}`, target: theme === "dark" ? "dark" : "light" };
}

/** Parse a resolved design-system fixture JSON document (`{ themes: { light: { layer: { key: value } }, ... } }`). */
export function parseDesignFixture(jsonText: string): FixtureThemes {
  const parsed: unknown = JSON.parse(jsonText);
  const themes = hop(parsed, "themes");
  if (!isMap(themes)) {
    throw new Error('fixture JSON has no "themes" object map');
  }
  const out: Record<string, Record<string, Record<string, string>>> = {};
  for (const [themeName, themeValue] of Object.entries(themes)) {
    if (!isMap(themeValue)) {
      throw new Error(`fixture theme "${themeName}" must be a layer map`);
    }
    const layers: Record<string, Record<string, string>> = {};
    for (const [layerName, layerValue] of Object.entries(themeValue)) {
      if (!isMap(layerValue)) {
        throw new Error(`fixture layer "${themeName}.${layerName}" must be a token map`);
      }
      const tokens: Record<string, string> = {};
      for (const [key, val] of Object.entries(layerValue)) {
        tokens[key] = String(val);
      }
      layers[layerName] = tokens;
    }
    out[themeName] = layers;
  }
  return out;
}

/**
 * Check bidirectional sync between resolved `fixture.json` and DESIGN.md (plus
 * optional DESIGN.dark.md) frontmatter. Includes `geometry` slots so
 * control/row/tab heights participate in both directions.
 */
export function checkFixtureSync(
  fixture: FixtureThemes,
  lightText: string,
  darkText?: string,
): FixtureSyncResult {
  const lightFm = parseDesignFrontmatter(lightText);
  if (lightFm === null) {
    return {
      ok: false,
      compared: 0,
      divergences: [],
      stale: [],
      collisions: [],
      unexpressed: {},
      violations: [
        violation(
          "medium",
          "design-md.fixture.drift",
          "cannot verify fixture sync because DESIGN.md has no valid YAML frontmatter",
          "add a `---` YAML frontmatter block to DESIGN.md, then rerun mstar lint --type design-md",
        ),
      ],
    };
  }
  const darkFm = darkText === undefined ? null : parseDesignFrontmatter(darkText);
  const lightMap = lightFm as unknown as Record<string, unknown>;
  const darkMap = darkFm as unknown as Record<string, unknown> | null;

  const divergences: FixtureDivergence[] = [];
  const stale: FixtureStaleKey[] = [];
  const collisions: FixtureCollision[] = [];
  const unexpressed: Record<string, number> = {};
  const emitted = new Map<string, { token: string; value: string }>();
  const liveLightColors = new Set<string>();
  const liveDarkColors = new Set<string>();
  const themeNames = Object.keys(fixture).sort();

  for (const theme of themeNames) {
    const layers = fixture[theme]!;
    for (const [layer, tokens] of Object.entries(layers)) {
      for (const [name, value] of Object.entries(tokens)) {
        const token = `${layer}/${name} [${theme}]`;
        const slot = fixtureTokenSlot(layer, name, theme);
        if ("reason" in slot) {
          unexpressed[slot.reason] = (unexpressed[slot.reason] ?? 0) + 1;
          continue;
        }
        // see skills/mstar-design-md/references/enforcement-checks.md - dark colors require DESIGN.dark.md
        if (slot.target === "dark" && darkMap === null) continue;

        const docKey = slot.target === "dark" ? `dark:${slot.path}` : slot.path;
        if (slot.path.startsWith("colors.")) {
          if (slot.target === "dark") liveDarkColors.add(name);
          else liveLightColors.add(name);
        }

        const prior = emitted.get(docKey);
        if (prior !== undefined) {
          if (prior.value !== value) {
            collisions.push({
              at: docKey,
              first: prior.token,
              firstValue: prior.value,
              second: token,
              secondValue: value,
            });
          }
          continue;
        }
        emitted.set(docKey, { token, value });
        const source = slot.target === "dark" ? darkMap! : lightMap;
        const held = atPath(source, slot.path);
        const docVal = held === undefined ? undefined : String(held);
        if (docVal !== value) {
          divergences.push({ token, at: docKey, document: docVal, fixture: value });
        }
      }
    }
  }

  for (const [name, value] of Object.entries(lightFm.colors)) {
    if (!liveLightColors.has(name) && themeNames.some((t) => t !== "dark")) {
      stale.push({ at: `colors.${name}`, document: String(value) });
    }
  }
  if (darkFm !== null && Object.hasOwn(fixture, "dark")) {
    for (const [name, value] of Object.entries(darkFm.colors)) {
      if (!liveDarkColors.has(name)) {
        stale.push({ at: `dark:colors.${name}`, document: String(value) });
      }
    }
  }

  const reverseGroups: (keyof DesignFrontmatter)[] = ["typography", "spacing", "rounded"];
  if (lightFm.geometry !== undefined) reverseGroups.push("geometry");
  for (const group of reverseGroups) {
    const declared = lightFm[group];
    if (!isMap(declared)) continue;
    for (const leaf of collectLeafPaths(declared, group)) {
      if (group === "geometry" && leaf.startsWith("geometry.bodyTypography")) continue;
      if (emitted.has(leaf) || DOCUMENT_ONLY_KEYS.has(leaf)) continue;
      stale.push({ at: leaf, document: String(atPath(lightMap, leaf)) });
    }
  }

  const violations: ValidationResult[] = [];
  for (const d of divergences) {
    const detail = d.document === undefined ? "missing from DESIGN.md" : `DESIGN.md has ${JSON.stringify(d.document)}`;
    violations.push(
      violation(
        "medium",
        "design-md.fixture.drift",
        `fixture token ${d.token} expects ${JSON.stringify(d.fixture)} at ${d.at}, but ${detail}`,
        "update DESIGN.md frontmatter to match the derived fixture.json (never hand-edit the fixture)",
      ),
    );
  }
  for (const c of collisions) {
    violations.push(
      violation(
        "medium",
        "design-md.fixture.drift",
        `fixture tokens ${c.first} (${JSON.stringify(c.firstValue)}) and ${c.second} (${JSON.stringify(c.secondValue)}) collide on ${c.at}`,
        "resolve the conflicting token values in your design-system source and regenerate fixture.json",
      ),
    );
  }
  for (const s of stale) {
    violations.push(
      violation(
        "medium",
        "design-md.fixture.stale-doc-key",
        `DESIGN.md declares ${s.at} (${JSON.stringify(s.document)}), which is no longer present in fixture.json`,
        "remove the retired token from DESIGN.md or restore it in your design-system source and regenerate fixture.json",
      ),
    );
  }

  return {
    ok: violations.length === 0,
    compared: emitted.size,
    divergences,
    stale,
    collisions,
    unexpressed,
    violations,
  };
}

// see skills/mstar-design-md/references/enforcement-checks.md - 2. Repo-wide per-theme dangling CSS variables & self-cycle rejection

export type CssSourceFile = { readonly file: string; readonly text: string };

export type DanglingCssVar = {
  file: string;
  name: string;
  theme: string;
};

export type SelfCycleCssVar = {
  file: string;
  name: string;
};

export type CssVarScanResult = {
  ok: boolean;
  checkedFiles: number;
  dangling: DanglingCssVar[];
  selfCycles: SelfCycleCssVar[];
  violations: ValidationResult[];
};

const CSS_REFERENCE_RE = /var\s*\(\s*--([a-z0-9-]+)[\s,)]/g;
const CSS_SHORTHAND_RE = /[a-z][a-z0-9-]*-\((?:[a-z-]+:)?--([a-z0-9-]+)\)/g;
const BLOCK_COMMENT_RE = /\/\*[\s\S]*?\*\//g;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const STYLE_BLOCK_RE = /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi;

type ConsumerKind = "style" | "markup" | "script";

function consumerKindOf(file: string): ConsumerKind | null {
  switch (path.extname(file).toLowerCase()) {
    case ".css":
      return "style";
    case ".html":
    case ".vue":
    case ".svelte":
      return "markup";
    case ".ts":
    case ".tsx":
    case ".js":
    case ".jsx":
      return "script";
    default:
      return null;
  }
}

function stripNonScriptComments(kind: ConsumerKind, text: string): string {
  if (kind === "style") return text.replace(BLOCK_COMMENT_RE, "");
  if (kind !== "markup") return text;
  return text
    .replace(HTML_COMMENT_RE, "")
    .replace(STYLE_BLOCK_RE, (_block, open: string, css: string, close: string) =>
      `${open}${css.replace(BLOCK_COMMENT_RE, "")}${close}`,
    );
}

function canStartRegex(prevChar: string, prevWord: string): boolean {
  if (prevChar === "" || "=(,[{:;!&|?+-*/%^~<>".includes(prevChar)) return true;
  return prevWord === "return" || prevWord === "case" || prevWord === "throw" || prevWord === "typeof" || prevWord === "in" || prevWord === "of";
}

function stripScriptComments(text: string): string {
  let out = "";
  let i = 0;
  let prevNonSpace = "";
  let prevWord = "";
  const track = (ch: string) => {
    if (/\s/.test(ch)) return;
    prevNonSpace = ch;
    if (/[A-Za-z0-9_$]/.test(ch)) {
      prevWord = /[A-Za-z0-9_$]/.test(out.at(-2) ?? "") ? prevWord + ch : ch;
    } else {
      prevWord = "";
    }
  };
  while (i < text.length) {
    const ch = text[i] ?? "";
    const next = text[i + 1] ?? "";
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      out += ch;
      track(ch);
      i += 1;
      while (i < text.length) {
        const inner = text[i] ?? "";
        const innerNext = text[i + 1] ?? "";
        if (inner === "\\" && i + 1 < text.length) {
          out += inner + innerNext;
          i += 2;
          continue;
        }
        // see skills/mstar-design-md/references/enforcement-checks.md - strip CSS /* */ inside template literals while preserving // URLs
        if (quote === "`" && inner === "/" && innerNext === "*") {
          out += "  ";
          i += 2;
          while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
            out += text[i] === "\n" ? "\n" : " ";
            i += 1;
          }
          if (i < text.length) {
            out += "  ";
            i += 2;
          }
          continue;
        }
        out += inner;
        i += 1;
        if (inner === quote) break;
      }
      prevNonSpace = quote;
      prevWord = "";
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        out += text[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < text.length) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    const isJsxClose = prevNonSpace === "<" && text[i - 1] === "<";
    const isJsxSelfClose =
      next === ">" &&
      (prevNonSpace === "}" ||
        prevNonSpace === '"' ||
        prevNonSpace === "'" ||
        (/[A-Za-z0-9_$]/.test(prevNonSpace) && prevWord !== "return"));
    const isJsxTagSlash = isJsxClose || isJsxSelfClose;
    if (ch === "/" && !isJsxTagSlash && canStartRegex(prevNonSpace, prevWord)) {
      out += ch;
      i += 1;
      let inClass = false;
      while (i < text.length) {
        const rc = text[i] ?? "";
        if (rc === "\\" && i + 1 < text.length) {
          out += rc + (text[i + 1] ?? "");
          i += 2;
          continue;
        }
        if (rc === "[") inClass = true;
        else if (rc === "]") inClass = false;
        out += rc;
        i += 1;
        if (rc === "/" && !inClass) break;
        if (rc === "\n") break;
      }
      prevNonSpace = "/";
      prevWord = "";
      continue;
    }
    out += ch;
    track(ch);
    i += 1;
  }
  return out;
}

const STYLE_OBJ_CONTEXT_RE = /\bstyle\s*(?:=\s*\{|:)\s*\{/g;
const STYLE_IDENT_REF_RE = /\bstyle\s*=\s*\{\s*([A-Za-z_$][\w$]*)(?:\.([A-Za-z_$][\w$]*))?\s*\}/g;

function balancedBraceEnd(text: string, openBrace: number): number {
  let depth = 1;
  let i = openBrace + 1;
  while (i < text.length && depth > 0) {
    const ch = text[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      i += 1;
      while (i < text.length) {
        if (text[i] === "\\" && i + 1 < text.length) {
          i += 2;
          continue;
        }
        if (text[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
    i += 1;
  }
  return i;
}

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isObjectKeyPosition(text: string, openBrace: number, index: number): boolean {
  let j = index - 1;
  while (j > openBrace && /\s/.test(text[j]!)) j -= 1;
  return j === openBrace || text[j] === "{".charAt(0) || text[j] === ",";
}

function topLevelPropertyValueSpan(text: string, openBrace: number, closeBrace: number, prop: string): readonly [number, number] | null {
  let depth = 1;
  let i = openBrace + 1;
  const quotedKeyRe = new RegExp(`^(["'])${escapeRe(prop)}\\1\\s*:`);
  const unquotedKeyRe = new RegExp(`^${escapeRe(prop)}\\s*:`);
  while (i < closeBrace && depth > 0) {
    const ch = text[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      if (depth === 1 && (ch === '"' || ch === "'") && isObjectKeyPosition(text, openBrace, i)) {
        const hit = quotedKeyRe.exec(text.slice(i, closeBrace));
        if (hit !== null) {
          const valStart = i + hit[0].length;
          return [valStart, propertyValueEnd(text, valStart, closeBrace)];
        }
      }
      i = skipQuoted(text, i, closeBrace);
      continue;
    }
    if (depth === 1 && /[A-Za-z_$]/.test(ch) && isObjectKeyPosition(text, openBrace, i)) {
      const hit = unquotedKeyRe.exec(text.slice(i, closeBrace));
      if (hit !== null) {
        const valStart = i + hit[0].length;
        return [valStart, propertyValueEnd(text, valStart, closeBrace)];
      }
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
    i += 1;
  }
  return null;
}

function skipQuoted(text: string, start: number, limit: number): number {
  const quote = text[start]!;
  let i = start + 1;
  while (i < limit) {
    if (text[i] === "\\" && i + 1 < limit) {
      i += 2;
      continue;
    }
    if (text[i] === quote) return i + 1;
    i += 1;
  }
  return limit;
}

function propertyValueEnd(text: string, start: number, limit: number): number {
  let braces = 0;
  let parens = 0;
  let brackets = 0;
  let i = start;
  while (i < limit) {
    const ch = text[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipQuoted(text, i, limit);
      continue;
    }
    if (ch === "{") braces += 1;
    else if (ch === "}") {
      if (braces === 0 && parens === 0 && brackets === 0) return i;
      braces = Math.max(0, braces - 1);
    } else if (ch === "(") parens += 1;
    else if (ch === ")") parens = Math.max(0, parens - 1);
    else if (ch === "[") brackets += 1;
    else if (ch === "]") brackets = Math.max(0, brackets - 1);
    else if (ch === "," && braces === 0 && parens === 0 && brackets === 0) return i;
    i += 1;
  }
  return limit;
}

function styleObjectSpans(text: string): Array<readonly [number, number]> {
  const spans: Array<readonly [number, number]> = [];
  for (const match of text.matchAll(STYLE_OBJ_CONTEXT_RE)) {
    const openBrace = match.index! + match[0].length - 1;
    spans.push([openBrace, balancedBraceEnd(text, openBrace)]);
  }
  const refs = new Map<string, { ident: string; prop?: string }>();
  for (const match of text.matchAll(STYLE_IDENT_REF_RE)) {
    const ident = match[1]!;
    const prop = match[2];
    const key = prop === undefined ? ident : `${ident}.${prop}`;
    if (!refs.has(key)) refs.set(key, prop === undefined ? { ident } : { ident, prop });
  }
  for (const { ident, prop } of refs.values()) {
    const declRe = new RegExp(`\\b(?:const|let|var)\\s+${escapeRe(ident)}(?:\\s*:[^=\\n]+)?\\s*=\\s*\\{`, "g");
    for (const match of text.matchAll(declRe)) {
      const openBrace = match.index! + match[0].length - 1;
      const closeBrace = balancedBraceEnd(text, openBrace);
      if (prop === undefined) {
        spans.push([openBrace, closeBrace]);
      } else {
        const valueSpan = topLevelPropertyValueSpan(text, openBrace, closeBrace, prop);
        if (valueSpan !== null) spans.push(valueSpan);
      }
    }
  }
  return spans;
}

const CSS_QUOTED_OBJ_DECL_RE = /["'`](--[a-z0-9-]+)["'`]\s*:\s*(["'`])([^"'`]*)\2/g;

/** Build per-theme known CSS custom property sets from a fixture or DESIGN.md frontmatters. */
export function knownTokensByTheme(
  fixture: FixtureThemes | undefined,
  lightFm: DesignFrontmatter | null,
  darkFm: DesignFrontmatter | null,
  generatedStylesheetCss?: string,
): Record<string, ReadonlySet<string>> {
  const out: Record<string, Set<string>> = {};
  if (fixture !== undefined) {
    for (const [theme, layers] of Object.entries(fixture)) {
      const names = new Set<string>();
      for (const tokens of Object.values(layers)) {
        for (const name of Object.keys(tokens)) names.add(name);
      }
      out[theme] = names;
    }
  } else {
    const addFromFm = (fm: DesignFrontmatter | null): Set<string> => {
      const names = new Set<string>();
      if (fm === null) return names;
      for (const key of Object.keys(fm.colors)) {
        names.add(key);
        names.add(`color-${key}`);
      }
      for (const key of Object.keys(fm.spacing)) names.add(`spacing-${key}`);
      for (const key of Object.keys(fm.rounded)) names.add(`rounded-${key}`);
      for (const key of Object.keys(fm.typography)) names.add(`typo-${key}`);
      if (isMap(fm.geometry)) {
        if (isMap(fm.geometry.controlHeights)) {
          for (const key of Object.keys(fm.geometry.controlHeights)) names.add(`control-h-${key}`);
        }
        if (isMap(fm.geometry.rowHeights)) {
          for (const key of Object.keys(fm.geometry.rowHeights)) names.add(`row-h-${key}`);
        }
        if (typeof fm.geometry.tabHeight === "string" && fm.geometry.tabHeight.trim() !== "") {
          names.add("tab-h");
        }
      }
      return names;
    };
    out.light = addFromFm(lightFm);
    if (darkFm !== null) out.dark = addFromFm(darkFm);
  }
  if (generatedStylesheetCss !== undefined) {
    const sheet = parseStylesheetThemeDeclarations(generatedStylesheetCss);
    const rootNames = [...sheet.root.keys()];
    const lightNames = [...sheet.light.keys()];
    const darkNames = [...sheet.dark.keys()];
    if (Object.keys(out).length === 0) out.light = new Set();
    for (const names of Object.values(out)) {
      for (const name of rootNames) names.add(name);
    }
    if (lightNames.length > 0) {
      const light = out.light ?? (out.light = new Set());
      for (const name of rootNames) light.add(name);
      for (const name of lightNames) light.add(name);
    }
    if (sheet.hasDarkBlock || darkNames.length > 0 || out.dark !== undefined) {
      const dark = out.dark ?? (out.dark = new Set());
      for (const name of rootNames) dark.add(name);
      for (const name of darkNames) dark.add(name);
    }
  }
  return out;
}

/**
 * Scan consumer source files for dangling `var(--x)` / Tailwind `bg-(--x)`
 * references per theme and self-referential CSS declarations (`--x: var(--x)`).
 * Script files keep fail-safe comment spans so a URL `//` inside a declaration
 * value can never mask a self-cycle.
 */
export function scanDanglingCssVars(
  files: readonly CssSourceFile[],
  themeTokens: Readonly<Record<string, ReadonlySet<string>>>,
): CssVarScanResult {
  const dangling: DanglingCssVar[] = [];
  const selfCycles: SelfCycleCssVar[] = [];
  const themes = Object.keys(themeTokens).sort();
  let checkedFiles = 0;

  for (const { file, text } of files) {
    const kind = consumerKindOf(file);
    if (kind === null) continue;
    checkedFiles += 1;

    const live = kind === "script" ? stripScriptComments(text) : stripNonScriptComments(kind, text);
    const local = new Set<string>();
    const seenCycles = new Set<string>();

    const recordDecl = (declProp: string, declVal: string): void => {
      const cycleRe = new RegExp(`var\\s*\\(\\s*${declProp}(?=[\\s,)])`);
      if (cycleRe.test(declVal)) {
        const bare = declProp.slice(2);
        if (!seenCycles.has(bare)) {
          seenCycles.add(bare);
          selfCycles.push({ file, name: bare });
        }
        return;
      }
      local.add(declProp.slice(2));
    };

    for (const match of live.matchAll(CSS_DECLARATION_RE)) {
      recordDecl(match[1]!, match[2]!);
    }
    if (kind === "script") {
      for (const match of live.matchAll(CSS_QUOTED_OBJ_DECL_RE)) {
        recordDecl(match[1]!, match[3]!);
      }
    }

    const refs = new Set<string>();
    for (const match of live.matchAll(CSS_REFERENCE_RE)) refs.add(match[1]!);
    for (const match of live.matchAll(CSS_SHORTHAND_RE)) refs.add(match[1]!);
    const sortedRefs = [...refs].sort();

    for (const theme of themes) {
      const known = themeTokens[theme]!;
      for (const name of sortedRefs) {
        if (!known.has(name) && !local.has(name)) {
          dangling.push({ file, name, theme });
        }
      }
    }
  }

  const violations: ValidationResult[] = [];
  for (const c of selfCycles) {
    violations.push(
      violation(
        "medium",
        "design-md.css.self-cycle",
        `${c.file}: --${c.name} references itself in its own declaration (CSS guaranteed-invalid cycle)`,
        `point --${c.name} at a concrete value or a different custom property`,
      ),
    );
  }
  for (const d of dangling) {
    violations.push(
      violation(
        "medium",
        "design-md.css.dangling-var",
        `${d.file}: --${d.name} is not declared in theme "${d.theme}" or locally in the file`,
        `declare --${d.name} for theme "${d.theme}" in your design-system source or replace the reference`,
      ),
    );
  }

  return { ok: violations.length === 0, checkedFiles, dangling, selfCycles, violations };
}

// see skills/mstar-design-md/references/enforcement-checks.md - 3. WCAG AA Contrast checks (sRGB hex & OKLCH)

export const TEXT_CONTRAST_MIN = 4.5;
export const NONTEXT_CONTRAST_MIN = 3.0;

export type ContrastMeasurement = {
  theme: string;
  kind: "text" | "nontext";
  foreground: string;
  background: string;
  foregroundValue: string;
  backgroundValue: string;
  ratio: number;
  minRatio: number;
  ok: boolean;
};

export type ContrastSkip = {
  theme: string;
  kind: "text" | "nontext";
  foreground: string;
  background: string;
  foregroundValue: string;
  backgroundValue: string;
  reason: string;
};

export type ContrastCheckResult = {
  ok: boolean;
  measurements: ContrastMeasurement[];
  skipped: ContrastSkip[];
  violations: ValidationResult[];
};

type Rgb = readonly [number, number, number];

function parseHexToRgb(hex: string): Rgb | null {
  const clean = hex.trim();
  const short = /^#([0-9a-f]{3})([0-9a-f])?$/i.exec(clean);
  if (short !== null) {
    if (short[2] !== undefined && short[2].toLowerCase() !== "f") return null;
    const d = short[1]!;
    return [
      parseInt(d[0]! + d[0]!, 16) / 255,
      parseInt(d[1]! + d[1]!, 16) / 255,
      parseInt(d[2]! + d[2]!, 16) / 255,
    ];
  }
  const full = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(clean);
  if (full !== null) {
    if (full[2] !== undefined && full[2].toLowerCase() !== "ff") return null;
    const d = full[1]!;
    return [
      parseInt(d.slice(0, 2), 16) / 255,
      parseInt(d.slice(2, 4), 16) / 255,
      parseInt(d.slice(4, 6), 16) / 255,
    ];
  }
  return null;
}

function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055;
}

function srgbToLinear(c: number): number {
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function parseAlphaComponent(raw: string | undefined): number | null {
  if (raw === undefined) return 1;
  const text = raw.trim();
  const percent = text.endsWith("%");
  const value = Number(percent ? text.slice(0, -1) : text);
  if (!Number.isFinite(value)) return null;
  const alpha = percent ? value / 100 : value;
  if (alpha < 0 || alpha > 1) return null;
  return alpha;
}

function rgbFunctionParts(input: string): { channels: string[]; alpha: string | undefined } | null {
  const m = /^rgba?\(\s*([^)]+?)\s*\)$/i.exec(input.trim());
  if (m === null) return null;
  const body = m[1]!;
  if (body.includes(",")) {
    if (body.includes("/")) return null;
    const parts = body.split(",").map((part) => part.trim());
    if (parts.length !== 3 && parts.length !== 4) return null;
    if (parts.some((part) => part === "")) return null;
    return { channels: parts.slice(0, 3), alpha: parts[3] };
  }
  const slashParts = body.split("/");
  if (slashParts.length > 2) return null;
  const channels = slashParts[0]!.split(/\s+/).filter((part) => part !== "");
  if (channels.length !== 3) return null;
  const alpha = slashParts[1]?.trim();
  if (slashParts.length === 2 && (alpha === undefined || alpha === "")) return null;
  return { channels, alpha };
}

function parseRgbFunctionToRgb(input: string): Rgb | null {
  const parts = rgbFunctionParts(input);
  if (parts === null) return null;
  const alpha = parseAlphaComponent(parts.alpha);
  if (alpha !== 1) return null;
  const channels: number[] = [];
  for (const part of parts.channels) {
    const percent = part.endsWith("%");
    const value = Number(percent ? part.slice(0, -1) : part);
    if (!Number.isFinite(value)) return null;
    if (percent ? value < 0 || value > 100 : value < 0 || value > 255) return null;
    channels.push(percent ? value / 100 : value / 255);
  }
  return [channels[0]!, channels[1]!, channels[2]!];
}

function parseHslFunctionToRgb(input: string): Rgb | null {
  const m = /^hsla?\(\s*([^)]+?)\s*\)$/i.exec(input.trim());
  if (m === null) return null;
  const body = m[1]!;
  const slashParts = body.split("/");
  if (slashParts.length > 2) return null;
  const main = slashParts[0]!;
  let alpha = slashParts[1];
  let pieces: string[];
  if (main.includes(",")) {
    if (alpha !== undefined) return null;
    const commaParts = main.split(",").map((part) => part.trim());
    if (commaParts.length === 4) {
      alpha = commaParts[3];
      pieces = commaParts.slice(0, 3);
    } else if (commaParts.length === 3) {
      pieces = commaParts;
    } else {
      return null;
    }
  } else {
    pieces = main.split(/\s+/).filter((part) => part !== "");
  }
  if (pieces.length !== 3) return null;
  const alphaValue = parseAlphaComponent(alpha);
  if (alphaValue !== 1) return null;
  const hueText = pieces[0]!.replace(/deg$/i, "");
  const hue = Number(hueText);
  const saturationText = pieces[1]!;
  const lightnessText = pieces[2]!;
  if (!saturationText.endsWith("%") || !lightnessText.endsWith("%")) return null;
  const saturation = Number(saturationText.slice(0, -1));
  const lightness = Number(lightnessText.slice(0, -1));
  if (![hue, saturation, lightness].every(Number.isFinite)) return null;
  if (saturation < 0 || saturation > 100 || lightness < 0 || lightness > 100) return null;
  const h = ((hue % 360) + 360) % 360;
  const s = saturation / 100;
  const l = lightness / 100;
  if (s === 0) return [l, l, l];
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const mValue = l - c / 2;
  const sector = Math.floor(h / 60) % 6;
  const [r, g, b] =
    sector === 0 ? [c, x, 0] :
    sector === 1 ? [x, c, 0] :
    sector === 2 ? [0, c, x] :
    sector === 3 ? [0, x, c] :
    sector === 4 ? [x, 0, c] :
    [c, 0, x];
  return [r + mValue, g + mValue, b + mValue];
}

function parseColorToRgb(input: string): Rgb | null {
  return parseHexToRgb(input) ?? parseOklchToRgb(input) ?? parseRgbFunctionToRgb(input) ?? parseHslFunctionToRgb(input);
}

function parseOklchToRgb(input: string): Rgb | null {
  const m = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)(?:deg)?(?:\s*\/\s*([\d.]+)(%?))?\s*\)$/i.exec(input.trim());
  if (m === null) return null;
  if (m[5] !== undefined) {
    const alpha = m[6] === "%" ? Number(m[5]) / 100 : Number(m[5]);
    if (alpha < 1) return null;
  }
  const L = m[2] === "%" ? Number(m[1]) / 100 : Number(m[1]);
  const C = Number(m[3]);
  const hRad = (Number(m[4]) * Math.PI) / 180;
  const a = C * Math.cos(hRad);
  const b = C * Math.sin(hRad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

  const l = l_ * l_ * l_;
  const mm = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const rLin = +4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s;
  const gLin = -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * mm + 1.7076147010 * s;
  return [linearToSrgb(rLin), linearToSrgb(gLin), linearToSrgb(bLin)];
}

/** Compute relative luminance (WCAG 2.x) for an opaque hex, oklch(), rgb() or hsl() color, or null if non-opaque/unparseable. */
export function relativeLuminance(color: string): number | null {
  const rgb = parseColorToRgb(color);
  if (rgb === null) return null;
  const [r, g, b] = rgb.map(srgbToLinear) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Compute WCAG 2.x contrast ratio between two opaque hex, oklch(), rgb() or hsl() colors. */
export function wcagContrastRatio(a: string, b: string): number | null {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  if (la === null || lb === null) return null;
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

const COLOR_REF_RE = /^\{colors\.([^}]+)\}$/;

function resolveColorLiteral(value: unknown, colors: Record<string, unknown>): { label: string; color: string } | null {
  if (typeof value !== "string") return null;
  const ref = COLOR_REF_RE.exec(value);
  if (ref !== null) {
    const resolved = colors[ref[1]!];
    if (typeof resolved !== "string") return null;
    return { label: ref[1]!, color: resolved };
  }
  return { label: value, color: value };
}

type ContrastRecorder = (kind: "text" | "nontext", fg: string, bg: string, fgVal: string, bgVal: string) => void;

const SEMANTIC_SURFACES = ["bg-surface", "bg-canvas"] as const;
const SEMANTIC_TEXT_ROLES = ["text-primary", "text-secondary", "text-muted"] as const;
const SEMANTIC_STATUS_ROLES = ["success", "warning", "danger"] as const;

function measureSemanticPairs(record: ContrastRecorder, colors: Record<string, unknown>): void {
  const surface = resolveColorLiteral(colors["bg-surface"], colors)?.color;
  const canvas = resolveColorLiteral(colors["bg-canvas"], colors)?.color;
  for (const role of SEMANTIC_TEXT_ROLES) {
    const fg = resolveColorLiteral(colors[role], colors)?.color;
    if (fg === undefined) continue;
    if (surface !== undefined) record("text", role, "bg-surface", fg, surface);
    if (canvas !== undefined) record("text", role, "bg-canvas", fg, canvas);
  }
  const accent = resolveColorLiteral(colors["accent"], colors)?.color;
  if (accent !== undefined) {
    if (surface !== undefined) record("text", "accent", "bg-surface", accent, surface);
    if (canvas !== undefined) record("nontext", "accent", "bg-canvas", accent, canvas);
  }
  for (const role of SEMANTIC_STATUS_ROLES) {
    const fg = resolveColorLiteral(colors[role], colors)?.color;
    if (fg === undefined) continue;
    for (const [bg, bgVal] of [["bg-surface", surface], ["bg-canvas", canvas]] as const) {
      if (bgVal !== undefined) record("nontext", role, bg, fg, bgVal);
    }
  }
}

function measureContrastPairsForTheme(
  theme: string,
  colors: Record<string, unknown>,
  components: Record<string, unknown>,
  out: ContrastMeasurement[],
  skipped: ContrastSkip[],
): void {
  const record: ContrastRecorder = (kind, fg, bg, fgVal, bgVal) => {
    const ratio = wcagContrastRatio(fgVal, bgVal);
    if (ratio === null) {
      skipped.push({ theme, kind, foreground: fg, background: bg, foregroundValue: fgVal, backgroundValue: bgVal, reason: "color value could not be parsed for WCAG contrast" });
      return;
    }
    const minRatio = kind === "text" ? TEXT_CONTRAST_MIN : NONTEXT_CONTRAST_MIN;
    out.push({ theme, kind, foreground: fg, background: bg, foregroundValue: fgVal, backgroundValue: bgVal, ratio, minRatio, ok: ratio >= minRatio });
  };

  for (const [compName, compVal] of Object.entries(components)) {
    if (!isMap(compVal)) continue;
    const fg = resolveColorLiteral(compVal.textColor, colors);
    const bg = resolveColorLiteral(compVal.backgroundColor, colors);
    if (fg !== null && bg !== null) {
      record("text", `components.${compName}.textColor (${fg.label})`, `components.${compName}.backgroundColor (${bg.label})`, fg.color, bg.color);
    }
  }

  const baseBg = typeof colors["background-100"] === "string" ? colors["background-100"] : undefined;
  if (baseBg !== undefined) {
    for (const fgKey of ["gray-1000", "gray-900"] as const) {
      if (typeof colors[fgKey] === "string") {
        record("text", fgKey, "background-100", colors[fgKey] as string, baseBg);
      }
    }
  }

  const chartKeys = Object.keys(colors).filter((k) => /^chart-\d+$/.test(k)).sort();
  if (chartKeys.length > 0) {
    const declaredSurfaces = (["surface-page", "surface-card", "surface-inset"] as const).filter(
      (k) => typeof colors[k] === "string",
    );
    const backdrops = declaredSurfaces.length > 0 ? declaredSurfaces : (baseBg !== undefined ? ["background-100"] : []);
    for (const fill of chartKeys) {
      if (typeof colors[fill] !== "string") continue;
      for (const backdrop of backdrops) {
        record("nontext", fill, backdrop, colors[fill] as string, colors[backdrop] as string);
      }
    }
  }

  measureSemanticPairs(record, colors);
}

function darkThemeColorsFromStylesheet(css: string): Record<string, string> {
  const sheet = parseStylesheetThemeDeclarations(css);
  const effective = effectiveStylesheetValues(sheet, "dark");
  const candidateNames = [...sheet.dark.keys(), ...effective.keys()];
  const colors: Record<string, string> = {};
  for (const role of [...SEMANTIC_SURFACES, ...SEMANTIC_TEXT_ROLES, "accent", ...SEMANTIC_STATUS_ROLES]) {
    const key = candidateNames.find((name) => name === role || name.endsWith(`-${role}`));
    if (key === undefined) continue;
    colors[role] = resolveStylesheetVar(key, effective) ?? effective.get(key) ?? "";
  }
  return colors;
}

/** Check WCAG AA text (>= 4.5:1) and non-text/chart (>= 3.0:1) contrast across declared themes. */
export function checkDesignContrast(
  lightText: string,
  darkText?: string,
  fixture?: FixtureThemes,
  generatedStylesheetCss?: string,
): ContrastCheckResult {
  const measurements: ContrastMeasurement[] = [];
  const skipped: ContrastSkip[] = [];
  const lightFm = parseDesignFrontmatter(lightText);
  if (lightFm !== null) {
    measureContrastPairsForTheme("light", lightFm.colors, lightFm.components, measurements, skipped);
  }
  if (darkText !== undefined) {
    const darkFm = parseDesignFrontmatter(darkText);
    if (darkFm !== null) {
      measureContrastPairsForTheme("dark", darkFm.colors, darkFm.components, measurements, skipped);
    }
  } else if (generatedStylesheetCss !== undefined) {
    measureContrastPairsForTheme("dark", darkThemeColorsFromStylesheet(generatedStylesheetCss), {}, measurements, skipped);
  }
  if (fixture !== undefined) {
    const alreadyMeasured = new Set(
      measurements.map((m) => `${m.theme}\0${m.kind}\0${m.foreground}\0${m.background}\0${m.foregroundValue}\0${m.backgroundValue}`),
    );
    for (const [theme, layers] of Object.entries(fixture)) {
      const merged: Record<string, unknown> = {};
      for (const layer of Object.values(layers)) {
        for (const [k, v] of Object.entries(layer)) merged[k] = v;
      }
      const chartKeys = Object.keys(merged).filter((k) => /^chart-\d+$/.test(k)).sort();
      const backdrops = (["surface-page", "surface-card", "surface-inset"] as const).filter(
        (k) => typeof merged[k] === "string",
      );
      for (const fill of chartKeys) {
        for (const backdrop of backdrops) {
          const fgVal = String(merged[fill]);
          const bgVal = String(merged[backdrop]);
          const key = `${theme}\0nontext\0${fill}\0${backdrop}\0${fgVal}\0${bgVal}`;
          if (alreadyMeasured.has(key)) continue;
          const ratio = wcagContrastRatio(fgVal, bgVal);
          if (ratio === null) {
            skipped.push({ theme, kind: "nontext", foreground: fill, background: backdrop, foregroundValue: fgVal, backgroundValue: bgVal, reason: "color value could not be parsed for WCAG contrast" });
            continue;
          }
          measurements.push({ theme, kind: "nontext", foreground: fill, background: backdrop, foregroundValue: fgVal, backgroundValue: bgVal, ratio, minRatio: NONTEXT_CONTRAST_MIN, ok: ratio >= NONTEXT_CONTRAST_MIN });
        }
      }
    }
  }

  const violations: ValidationResult[] = [];
  for (const s of skipped) {
    violations.push(
      violation(
        "medium",
        "design-md.contrast.unresolved",
        `${s.theme} ${s.foreground} (${s.foregroundValue}) on ${s.background} (${s.backgroundValue}) could not be measured: ${s.reason}`,
        "declare concrete opaque colors or resolvable var(...) aliases for both foreground and background tokens",
      ),
    );
  }
  for (const m of measurements) {
    if (m.ok) continue;
    const code = m.kind === "text" ? "design-md.contrast.text-aa" : "design-md.contrast.nontext-aa";
    violations.push(
      violation(
        "medium",
        code,
        `${m.theme} ${m.foreground} (${m.foregroundValue}) on ${m.background} (${m.backgroundValue}) measures ${m.ratio.toFixed(2)}:1 (requires >= ${m.minRatio.toFixed(1)}:1)`,
        `adjust ${m.foreground} or ${m.background} in the ${m.theme} theme to reach at least ${m.minRatio.toFixed(1)}:1 contrast`,
      ),
    );
  }
  return { ok: violations.length === 0, measurements, skipped, violations };
}

// see skills/mstar-design-md/references/enforcement-checks.md - 4. Single-Source Guard (primitiveGlobs full-repo + consumer diff-base ratchet)

export type DesignAllowlistEntry = {
  rule: string;
  file: string;
  key: string;
  expires: string;
  approvedBy: string;
};

export type SingleSourceFinding = {
  rule: "primitive-hardcode" | "consumer-override";
  file: string;
  line: number;
  key: string;
  message: string;
};

export type SingleSourceResult = {
  ok: boolean;
  checkedPrimitiveFiles: number;
  checkedConsumerFiles: number;
  consumerMode: "diff-base" | "skipped-no-diff-base" | "skipped-no-consumer-roots";
  findings: SingleSourceFinding[];
  allowlisted: SingleSourceFinding[];
  violations: ValidationResult[];
};

const PRIMITIVE_TW_RE = /(?<![\w-])(h-(?:\d+(?:\.\d+)?|\[(?!var\()[^\]]+\])|text-(?:xs|sm|base|lg|xl|[2-6]xl|\[\d+(?:\.\d+)?(?:px|rem|em)\])|rounded-(?:none|sm|md|lg|xl|2xl|3xl|\[(?!var\()[^\]]+\]))(?![\w-])/g;
const PRIMITIVE_CSS_PX_RE = /(?:^|[;{\s,])(height|min-height|font-size|border-radius|minHeight|fontSize|borderRadius)\s*:\s*(?:["']?(\d+(?:\.\d+)?(?:px|rem|em))["']?|(\d+(?:\.\d+)?))(?![\w.%-])/g;
const CONSUMER_OVERRIDE_RE = /(?<![\w-])(h-\d+\.\d+|h-\[\d+(?:\.\d+)?(?:px|rem|em)\]|text-\[\d+(?:\.\d+)?(?:px|rem|em)\]|rounded-\[\d+(?:\.\d+)?(?:px|rem|em)\])(?![\w-])/g;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function inRanges(line: number, ranges: readonly [number, number][]): boolean {
  return ranges.some(([start, end]) => line >= start && line <= end);
}

/** Match a POSIX-normalized relative path against a simple glob (`**`, `*`, `{a,b}`). */
export function matchDesignGlob(relPath: string, pattern: string): boolean {
  const norm = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  const expanded = expandBraces(pattern.replace(/\\/g, "/").replace(/^\.\//, ""));
  return expanded.some((pat) => globToRegExp(pat).test(norm));
}

function expandBraces(pattern: string): string[] {
  const match = /\{([^{}]+)\}/.exec(pattern);
  if (match === null) return [pattern];
  const prefix = pattern.slice(0, match.index);
  const suffix = pattern.slice(match.index + match[0].length);
  return match[1]!.split(",").flatMap((alt) => expandBraces(`${prefix}${alt}${suffix}`));
}

function globToRegExp(pattern: string): RegExp {
  let out = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]!;
    if (ch === "*" && pattern[i + 1] === "*") {
      if (pattern[i + 2] === "/") {
        out += "(?:.*/)?";
        i += 2;
      } else {
        out += ".*";
        i += 1;
      }
    } else if (ch === "*") {
      out += "[^/]*";
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`${out}$`);
}

function stripLineAndBlockCommentsPreserveLines(text: string): string {
  return text
    .replace(BLOCK_COMMENT_RE, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[ \t])\/\/[^\n]*/gm, (m, lead: string) => `${lead}${" ".repeat(m.length - lead.length)}`);
}

/** Validate and load allowlist entries, reporting malformed or expired entries as hard violations. */
export function validateAllowlistEntries(
  entries: readonly unknown[],
  todayIso: string = new Date().toISOString().slice(0, 10),
): { active: DesignAllowlistEntry[]; violations: ValidationResult[] } {
  const active: DesignAllowlistEntry[] = [];
  const violations: ValidationResult[] = [];
  for (const [idx, raw] of entries.entries()) {
    if (!isMap(raw)) {
      violations.push(
        violation(
          "medium",
          "design-md.single-source.allowlist-invalid",
          `allowlist entry #${idx + 1} must be an object with { rule, file, key, expires, approvedBy }`,
          "fix or remove the malformed entry in .design-system-allowlist.json",
        ),
      );
      continue;
    }
    const rule = typeof raw.rule === "string" ? raw.rule.trim() : "";
    const file = typeof raw.file === "string" ? raw.file.trim().replace(/\\/g, "/") : "";
    const key = typeof raw.key === "string" ? raw.key.trim() : "";
    const expires = typeof raw.expires === "string" ? raw.expires.trim() : "";
    const approvedBy = typeof raw.approvedBy === "string" ? raw.approvedBy.trim() : "";
    if (!rule || !file || !key || !isValidIsoDate(expires) || !approvedBy) {
      violations.push(
        violation(
          "medium",
          "design-md.single-source.allowlist-invalid",
          `allowlist entry #${idx + 1} is incomplete (requires non-empty rule, file, key, YYYY-MM-DD expires, and approvedBy)`,
          "supply all five fields or remove the entry from .design-system-allowlist.json",
        ),
      );
      continue;
    }
    if (expires < todayIso) {
      violations.push(
        violation(
          "medium",
          "design-md.single-source.allowlist-expired",
          `allowlist entry for ${rule} in ${file} [${key}] approved by ${approvedBy} expired on ${expires} (today: ${todayIso})`,
          "remove the expired exemption and fix the underlying hardcode/override, or renew it with a new expiry and approver",
        ),
      );
      continue;
    }
    active.push({ rule, file, key, expires, approvedBy });
  }
  return { active, violations };
}

/**
 * Enforce OD-002 Single-Source Guard:
 * - Files matching `primitiveGlobs` are checked full-repo (always hard reject).
 * - Consumer files are checked on touched lines when `diffRanges` is supplied (`--diff-base`).
 * - Expiring approver-signed allowlist entries suppress matching findings until `expires`.
 */
export function checkSingleSource(options: {
  files: readonly CssSourceFile[];
  primitiveGlobs: readonly string[];
  generatedStylesheet?: string;
  diffRanges?: ReadonlyMap<string, readonly [number, number][]>;
  hasConsumerRoots?: boolean;
  allowlist?: readonly unknown[];
  todayIso?: string;
}): SingleSourceResult {
  const { active: activeAllowlist, violations } = validateAllowlistEntries(options.allowlist ?? [], options.todayIso);
  const generatedNorm = options.generatedStylesheet?.replace(/\\/g, "/").replace(/^\.\//, "");
  const isAllowed = (finding: SingleSourceFinding): boolean => {
    const fileNorm = finding.file.replace(/\\/g, "/").replace(/^\.\//, "");
    return activeAllowlist.some((a) => a.rule === finding.rule && a.file === fileNorm && a.key === finding.key);
  };

  const findings: SingleSourceFinding[] = [];
  const allowlisted: SingleSourceFinding[] = [];
  let checkedPrimitiveFiles = 0;
  let checkedConsumerFiles = 0;
  const consumerMode: SingleSourceResult["consumerMode"] =
    options.hasConsumerRoots === false
      ? "skipped-no-consumer-roots"
      : options.diffRanges !== undefined
        ? "diff-base"
        : "skipped-no-diff-base";

  for (const { file, text } of options.files) {
    const norm = file.replace(/\\/g, "/").replace(/^\.\//, "");
    if (generatedNorm !== undefined && norm === generatedNorm) continue;
    const isPrimitive = options.primitiveGlobs.some((glob) => matchDesignGlob(norm, glob));
    const kind = consumerKindOf(norm);
    if (kind === null) continue;
    const cleaned = kind === "style"
      ? text.replace(BLOCK_COMMENT_RE, (m) => m.replace(/[^\n]/g, " "))
      : kind === "script"
        ? stripScriptComments(text)
        : stripLineAndBlockCommentsPreserveLines(text);
    const styleSpans = kind === "script" ? styleObjectSpans(cleaned) : [];
    const inStyleSpan = (pos: number): boolean => styleSpans.some(([from, to]) => pos >= from && pos < to);

    if (isPrimitive) {
      checkedPrimitiveFiles += 1;
      for (const match of cleaned.matchAll(PRIMITIVE_TW_RE)) {
        const key = match[1]!;
        const line = lineNumberAt(cleaned, match.index!);
        const finding: SingleSourceFinding = {
          rule: "primitive-hardcode",
          file: norm,
          line,
          key,
          message: `primitive file ${norm}:${line} hardcodes "${key}"; reference a design-system token instead`,
        };
        if (isAllowed(finding)) allowlisted.push(finding);
        else findings.push(finding);
      }
      for (const match of cleaned.matchAll(PRIMITIVE_CSS_PX_RE)) {
        const prop = match[1]!;
        const val = match[2] ?? match[3]!;
        const propIndex = match.index! + match[0].indexOf(prop);
        if (match[3] !== undefined && (kind !== "script" || !inStyleSpan(propIndex))) continue;
        const key = `${prop}:${val}`;
        const line = lineNumberAt(cleaned, propIndex);
        const finding: SingleSourceFinding = {
          rule: "primitive-hardcode",
          file: norm,
          line,
          key,
          message: `primitive file ${norm}:${line} hardcodes "${prop}: ${val}"; use a var(--*) token instead`,
        };
        if (isAllowed(finding)) allowlisted.push(finding);
        else findings.push(finding);
      }
      continue;
    }

    if (options.hasConsumerRoots === false || options.diffRanges === undefined) continue;
    const touched = options.diffRanges.get(norm);
    if (touched === undefined || touched.length === 0) continue;
    checkedConsumerFiles += 1;
    for (const match of cleaned.matchAll(CONSUMER_OVERRIDE_RE)) {
      const line = lineNumberAt(cleaned, match.index!);
      if (!inRanges(line, touched)) continue;
      const key = match[1]!;
      const finding: SingleSourceFinding = {
        rule: "consumer-override",
        file: norm,
        line,
        key,
        message: `consumer file ${norm}:${line} introduces arbitrary DS override "${key}"; use a design-system token or propose a Token & Pattern Delta`,
      };
      if (isAllowed(finding)) allowlisted.push(finding);
      else findings.push(finding);
    }
    for (const match of cleaned.matchAll(PRIMITIVE_CSS_PX_RE)) {
      const prop = match[1]!;
      const val = match[2] ?? match[3]!;
      const propIndex = match.index! + match[0].indexOf(prop);
      if (match[3] !== undefined && (kind !== "script" || !inStyleSpan(propIndex))) continue;
      const line = lineNumberAt(cleaned, propIndex);
      if (!inRanges(line, touched)) continue;
      const key = `${prop}:${val}`;
      const finding: SingleSourceFinding = {
        rule: "consumer-override",
        file: norm,
        line,
        key,
        message: `consumer file ${norm}:${line} hardcodes "${prop}: ${val}"; use a design-system token or propose a Token & Pattern Delta`,
      };
      if (isAllowed(finding)) allowlisted.push(finding);
      else findings.push(finding);
    }
  }

  for (const f of findings) {
    violations.push(
      violation(
        "medium",
        f.rule === "primitive-hardcode"
          ? "design-md.single-source.primitive-hardcode"
          : "design-md.single-source.consumer-override",
        f.message,
        f.rule === "primitive-hardcode"
          ? "replace the hardcoded dimension/size/radius with a design-system token, or add a dated approver-signed exemption in .design-system-allowlist.json"
          : "use the existing design-system token/variant instead of an arbitrary override, or add a dated approver-signed exemption in .design-system-allowlist.json",
      ),
    );
  }

  return {
    ok: violations.length === 0,
    checkedPrimitiveFiles,
    checkedConsumerFiles,
    consumerMode,
    findings,
    allowlisted,
    violations,
  };
}

export type ConsumerWalkDiagnostics = {
  missingRoots: string[];
  failures: string[];
};

/** Walk directories under `repoRoot` collecting CSS/HTML/JS/TS/TSX/Vue/Svelte source files (relative POSIX paths). Skips directory symlinks to prevent loops and records missing/unreadable paths when `diagnostics` is supplied. */
export function collectDesignConsumerFiles(
  repoRoot: string,
  roots: readonly string[],
  excludeFile?: string,
  diagnostics?: ConsumerWalkDiagnostics,
): CssSourceFile[] {
  const excludedNorm = excludeFile?.replace(/\\/g, "/").replace(/^\.\//, "");
  const seen = new Set<string>();
  const visitedDirs = new Set<string>();
  const out: CssSourceFile[] = [];

  const walk = (dir: string) => {
    let realDir: string;
    try {
      realDir = realpathSync(dir);
    } catch (error) {
      diagnostics?.failures.push(`${path.relative(repoRoot, dir) || "."}: unreadable (${error instanceof Error ? error.message : String(error)})`);
      return;
    }
    if (visitedDirs.has(realDir)) return;
    visitedDirs.add(realDir);
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch (error) {
      diagnostics?.failures.push(`${path.relative(repoRoot, dir) || "."}: unreadable (${error instanceof Error ? error.message : String(error)})`);
      return;
    }
    for (const entry of entries) {
      if (entry === "node_modules" || entry === ".git" || entry === "dist") continue;
      const full = path.join(dir, entry);
      let lstat;
      try {
        lstat = lstatSync(full);
      } catch (error) {
        diagnostics?.failures.push(`${path.relative(repoRoot, full)}: unreadable (${error instanceof Error ? error.message : String(error)})`);
        continue;
      }
      if (lstat.isSymbolicLink()) continue;
      if (lstat.isDirectory()) {
        walk(full);
        continue;
      }
      if (!lstat.isFile() || consumerKindOf(entry) === null) continue;
      const rel = path.relative(repoRoot, full).split(path.sep).join("/");
      if (excludedNorm !== undefined && rel === excludedNorm) continue;
      if (seen.has(rel)) continue;
      seen.add(rel);
      try {
        out.push({ file: rel, text: readFileSync(full, "utf8") });
      } catch (error) {
        diagnostics?.failures.push(`${rel}: unreadable (${error instanceof Error ? error.message : String(error)})`);
      }
    }
  };

  for (const root of roots) {
    const abs = path.isAbsolute(root) ? root : path.join(repoRoot, root);
    if (!existsSync(abs)) {
      diagnostics?.missingRoots.push(root);
      continue;
    }
    try {
      const rootStat = statSync(abs);
      if (rootStat.isDirectory()) {
        walk(abs);
      } else if (consumerKindOf(abs) !== null) {
        const rel = path.relative(repoRoot, abs).split(path.sep).join("/");
        if (rel !== excludedNorm && !seen.has(rel)) {
          seen.add(rel);
          out.push({ file: rel, text: readFileSync(abs, "utf8") });
        }
      }
    } catch (error) {
      diagnostics?.failures.push(`${root}: unreadable (${error instanceof Error ? error.message : String(error)})`);
    }
  }
  return out.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

/** Collect repo-relative files matching any of `globs` (skipping node_modules/.git/dist and symlinks). */
export function collectDesignGlobFiles(repoRoot: string, globs: readonly string[]): CssSourceFile[] {
  if (globs.length === 0) return [];
  const visitedDirs = new Set<string>();
  const out: CssSourceFile[] = [];
  const walk = (dir: string) => {
    let realDir: string;
    try {
      realDir = realpathSync(dir);
    } catch {
      return;
    }
    if (visitedDirs.has(realDir)) return;
    visitedDirs.add(realDir);
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry === "node_modules" || entry === ".git" || entry === "dist") continue;
      const full = path.join(dir, entry);
      let lstat;
      try {
        lstat = lstatSync(full);
      } catch {
        continue;
      }
      if (lstat.isSymbolicLink()) continue;
      if (lstat.isDirectory()) {
        walk(full);
        continue;
      }
      if (!lstat.isFile()) continue;
      const rel = path.relative(repoRoot, full).split(path.sep).join("/");
      if (consumerKindOf(entry) === null) continue;
      if (!globs.some((glob) => matchDesignGlob(rel, glob))) continue;
      try {
        out.push({ file: rel, text: readFileSync(full, "utf8") });
      } catch {
      }
    }
  };
  walk(repoRoot);
  return out.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}
