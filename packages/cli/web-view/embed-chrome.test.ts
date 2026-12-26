import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { assertOffline } from "./build";
import { LOCALE_STORAGE_KEY, dictionaries } from "./locale";
import { buildEmbedPopOutHref, renderEmbedChrome } from "./navigation";
import {
  getProtoSlotMountCount,
  renderProtoStage,
  resetProtoSlots,
  shouldReuseIframeSlot,
  syncProtoSlotsForPacket,
} from "./stage-proto";
import {
  THEME_STORAGE_KEY,
  applyLocalePreference,
  applyThemePreference,
  resolveEmbedBoot,
  resolveNavTabClickTarget,
  resolveNavigationTabs,
} from "./state";
import type { AppState, PacketItem } from "./types";

const webViewDir = import.meta.dir;
const tokensPath = path.resolve(webViewDir, "../../ui/src/styles/tokens.css");
const globalScope = globalThis as unknown as { document?: unknown };
const originalDocument = globalScope.document;

afterEach(() => {
  if (originalDocument === undefined) delete globalScope.document;
  else globalScope.document = originalDocument;
  resetProtoSlots();
});

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const writes: Array<[string, string]> = [];
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      writes.push([key, value]);
      values.set(key, value);
    },
    writes,
  };
}

describe("resolveEmbedBoot host inheritance and full-page resolution", () => {
  const base = {
    dataset: {} as { msEmbed?: string; msLang?: string },
    savedTheme: "light",
    savedLocale: "en",
    prefersDark: false,
    autoLocale: "en-US",
  };

  test("embed sidebar and panel inherit query theme/lang ahead of saved, dataset and OS values", () => {
    const storage = memoryStorage({ "mstar-view-theme": "light", [LOCALE_STORAGE_KEY]: "en" });
    const sidebar = resolveEmbedBoot({
      ...base,
      search: "?theme=dark&lang=zh",
      dataset: { msEmbed: "sidebar", msLang: "en" },
      savedTheme: storage.getItem("mstar-view-theme"),
      savedLocale: storage.getItem(LOCALE_STORAGE_KEY),
      autoLocale: "en-US",
    });
    expect(sidebar).toEqual({
      fullPage: false,
      embedMode: "sidebar",
      theme: "dark",
      locale: "zh",
      persistTheme: false,
      persistLocale: false,
    });

    const panel = resolveEmbedBoot({
      ...base,
      search: "?theme=light&lang=en",
      dataset: { msEmbed: "panel" },
      savedTheme: "dark",
      savedLocale: "zh",
      prefersDark: true,
      autoLocale: "zh-CN",
    });
    expect(panel.embedMode).toBe("panel");
    expect(panel.theme).toBe("light");
    expect(panel.locale).toBe("en");
    expect(panel.persistTheme).toBe(false);
    expect(panel.persistLocale).toBe(false);
    expect(storage.writes).toEqual([]);
  });

  test("embed ignores invalid query values and falls back to dataset/saved/auto preferences without storage writes", () => {
    const invalidQuery = resolveEmbedBoot({
      ...base,
      search: "?theme=neon&lang=fr",
      dataset: { msEmbed: "sidebar", msLang: "zh" },
      savedTheme: "dark",
      savedLocale: "en",
      autoLocale: "en-US",
    });
    expect(invalidQuery).toMatchObject({
      embedMode: "sidebar",
      theme: "dark",
      locale: "zh",
      persistTheme: false,
      persistLocale: false,
    });

    const autoFallback = resolveEmbedBoot({
      ...base,
      search: "?theme=bogus&lang=xx",
      dataset: { msEmbed: "panel" },
      savedTheme: null,
      savedLocale: "zh",
      prefersDark: true,
      autoLocale: "zh-CN",
    });
    expect(autoFallback.theme).toBe("dark");
    expect(autoFallback.locale).toBe("zh");
    expect(autoFallback.persistTheme).toBe(false);
    expect(autoFallback.persistLocale).toBe(false);

    const enFallback = resolveEmbedBoot({
      ...base,
      search: "",
      dataset: { msEmbed: "panel" },
      savedTheme: null,
      savedLocale: "zh",
      prefersDark: false,
      autoLocale: "fr-FR",
    });
    expect(enFallback.locale).toBe("en");
  });

  test("?full=1 forces full page without embedMode and query theme/lang win over dataset and saved values", () => {
    const full = resolveEmbedBoot({
      ...base,
      search: "?full=1&theme=light&lang=zh",
      dataset: { msEmbed: "sidebar", msLang: "en" },
      savedTheme: "dark",
      savedLocale: "en",
      prefersDark: true,
    });
    expect(full).toEqual({
      fullPage: true,
      embedMode: null,
      theme: "light",
      locale: "zh",
      persistTheme: true,
      persistLocale: true,
    });

    const fullDark = resolveEmbedBoot({
      ...base,
      search: "?full=1&theme=dark&lang=en",
      dataset: { msEmbed: "panel", msLang: "zh" },
      savedTheme: "light",
      savedLocale: "zh",
    });
    expect(fullDark.theme).toBe("dark");
    expect(fullDark.locale).toBe("en");

    const fullFallback = resolveEmbedBoot({
      ...base,
      search: "?full=1&theme=invalid&lang=fr",
      dataset: { msEmbed: "sidebar", msLang: "zh" },
      savedTheme: "dark",
    });
    expect(fullFallback.theme).toBe("dark");
    expect(fullFallback.locale).toBe("zh");
  });

  test("ordinary non-embed ignores query theme/lang and keeps saved/dataset/OS resolution", () => {
    const nonEmbedQuery = resolveEmbedBoot({
      ...base,
      search: "?theme=dark&lang=zh",
      dataset: { msLang: "en" },
      savedTheme: "light",
      savedLocale: "en",
      prefersDark: false,
    });
    expect(nonEmbedQuery).toMatchObject({
      fullPage: false,
      embedMode: null,
      theme: "light",
      locale: "en",
    });

    const nonEmbedOs = resolveEmbedBoot({
      ...base,
      search: "?theme=light&lang=en",
      dataset: {},
      savedTheme: null,
      savedLocale: "zh",
      prefersDark: true,
      autoLocale: "zh-CN",
    });
    expect(nonEmbedOs.theme).toBe("dark");
    expect(nonEmbedOs.locale).toBe("zh");
  });

  test("non-embed without query keeps original saved/dataset/OS resolution", () => {
    const nonEmbed = resolveEmbedBoot({ ...base, search: "", dataset: {} });
    expect(nonEmbed).toEqual({
      fullPage: false,
      embedMode: null,
      theme: "light",
      locale: "en",
      persistTheme: true,
      persistLocale: true,
    });

    const nonEmbedOs = resolveEmbedBoot({
      ...base,
      search: "",
      dataset: {},
      savedTheme: null,
      savedLocale: null,
      prefersDark: true,
      autoLocale: "zh-CN",
    });
    expect(nonEmbedOs.theme).toBe("dark");
    expect(nonEmbedOs.locale).toBe("zh");
  });

  test("production preference helpers never persist theme or locale in embed mode", () => {
    for (const embedMode of ["sidebar", "panel"] as const) {
      const storage = memoryStorage({
        [THEME_STORAGE_KEY]: "light",
        [LOCALE_STORAGE_KEY]: "en",
      });
      const boot = resolveEmbedBoot({
        search: "?theme=dark&lang=zh",
        dataset: { msEmbed: embedMode },
        savedTheme: storage.getItem(THEME_STORAGE_KEY),
        savedLocale: storage.getItem(LOCALE_STORAGE_KEY),
        prefersDark: false,
        autoLocale: "en-US",
      });
      applyThemePreference({ embedMode: boot.embedMode, storage, theme: boot.theme });
      applyLocalePreference({ embedMode: boot.embedMode, storage, locale: boot.locale });
      expect(storage.writes).toEqual([]);
      expect(storage.getItem(THEME_STORAGE_KEY)).toBe("light");
      expect(storage.getItem(LOCALE_STORAGE_KEY)).toBe("en");
    }
  });

  test("production preference helpers persist theme and locale outside embed mode", () => {
    const storage = memoryStorage({
      [THEME_STORAGE_KEY]: "light",
      [LOCALE_STORAGE_KEY]: "en",
    });
    applyThemePreference({ embedMode: null, storage, theme: "dark" });
    applyLocalePreference({ embedMode: null, storage, locale: "zh" });
    expect(storage.writes).toEqual([
      [THEME_STORAGE_KEY, "dark"],
      [LOCALE_STORAGE_KEY, "zh"],
    ]);
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(storage.getItem(LOCALE_STORAGE_KEY)).toBe("zh");
  });
});

function splitEmbedMarkup(html: string): { chromeSeg: string; hostStripSeg: string } {
  const marker = '</div><div class="embed-host-strip" data-host-strip="1">';
  const idx = html.indexOf(marker);
  expect(idx).toBeGreaterThan(0);
  return {
    chromeSeg: html.slice(0, idx + 6),
    hostStripSeg: `<div class="embed-host-strip" data-host-strip="1">${html.slice(idx + marker.length)}`,
  };
}

describe("renderEmbedChrome contract", () => {
  test("renders 32px chrome with tabs and Pop-out only, plus separate 28px host strip with readout and toggles", () => {
    const html = renderEmbedChrome({
      mode: "sidebar",
      tabs: ["review", "issues", "milestones"],
      active: "review",
      theme: "dark",
      locale: "zh",
      pathname: "/view",
      search: "?packet=p1&token=secret123&theme=dark&lang=zh",
    });
    const { chromeSeg, hostStripSeg } = splitEmbedMarkup(html);
    expect(chromeSeg).toContain('class="embed-chrome"');
    expect(chromeSeg).toContain('data-embed="sidebar"');
    expect(chromeSeg).toContain('data-chrome-height="32"');
    expect(chromeSeg).toContain("DSH");
    expect(chromeSeg).toContain('data-nav-tab="review"');
    expect(chromeSeg).toContain('data-nav-tab="issues"');
    expect(chromeSeg).toContain('data-nav-tab="milestones"');
    expect(chromeSeg).toContain('class="btn btn-sm embed-popout"');
    expect(chromeSeg).not.toContain("dark · 中文");
    expect(chromeSeg).not.toContain("data-embed-theme-toggle");
    expect(chromeSeg).not.toContain("data-embed-locale-toggle");
    expect(chromeSeg).not.toContain("embed-host-state");

    expect(hostStripSeg).toContain("dark · 中文");
    expect(hostStripSeg).toContain('data-embed-theme-toggle="1"');
    expect(hostStripSeg).toContain('data-embed-locale-toggle="1"');
    expect(hostStripSeg).toContain(dictionaries.zh.embedThemeToLight);
    expect(hostStripSeg).not.toContain('class="embed-tab');
    expect(hostStripSeg).not.toContain("embed-popout");

    expect(html).toContain(dictionaries.zh.inheritedHost);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener"');

    const hrefMatch = /class="btn btn-sm embed-popout" href="([^"]+)"/.exec(chromeSeg);
    expect(hrefMatch).not.toBeNull();
    const href = hrefMatch![1]!.replace(/&amp;/g, "&");
    const url = new URL(href, "http://localhost");
    expect(url.pathname).toBe("/view");
    expect(url.searchParams.get("packet")).toBe("p1");
    expect(url.searchParams.get("theme")).toBe("dark");
    expect(url.searchParams.get("lang")).toBe("zh");
    expect(url.searchParams.get("full")).toBe("1");
    expect(url.searchParams.get("token")).toBeNull();
  });

  test("sidebar uses short review label in zh and en so tab text budget fits 360px", () => {
    for (const locale of ["zh", "en"] as const) {
      const html = renderEmbedChrome({
        mode: "sidebar",
        tabs: ["review", "issues", "milestones"],
        active: "review",
        theme: "dark",
        locale,
        pathname: "/",
        search: "",
      });
      const { chromeSeg } = splitEmbedMarkup(html);
      const labels = [...chromeSeg.matchAll(/class="embed-tab[^"]*"[^>]*>([^<]+)<\/button>/g)].map((m) => m[1]);
      expect(labels).toEqual([
        dictionaries[locale].navReviewShort,
        "Issues",
        "Milestones",
      ]);
      expect(chromeSeg).not.toContain(dictionaries[locale].navReview);
      // 11px font, 6px horizontal padding per tab, DSH badge, gaps and Pop-out button.
      const textPx = labels.reduce((sum, label) => sum + [...label!].length * (locale === "zh" ? 11 : 6.5), 0);
      const estimatedPx = 12 + 24 + 12 + textPx + 3 * 14 + 8 + 54;
      expect(estimatedPx).toBeLessThan(360);
    }
  });

  test("panel mode shows Factory badge, English readout in host strip and follows supplied allowed tabs (OD-004 review only)", () => {
    const lockedTabs = resolveNavigationTabs({
      scopeMode: "target",
      locked: true,
      pathname: "/p/notes/demo/goal-contract.md",
      capabilities: { collaboration: true, issues: true, milestones: true },
    });
    expect(lockedTabs).toEqual(["review"]);
    const html = renderEmbedChrome({
      mode: "panel",
      tabs: lockedTabs,
      active: "review",
      theme: "light",
      locale: "en",
      pathname: "/p/notes/demo/goal-contract.md",
      search: "?full=0",
    });
    const { chromeSeg, hostStripSeg } = splitEmbedMarkup(html);
    expect(chromeSeg).toContain('data-embed="panel"');
    expect(chromeSeg).toContain("Factory");
    expect(chromeSeg).toContain('data-nav-tab="review"');
    expect(chromeSeg).not.toContain('data-nav-tab="issues"');
    expect(chromeSeg).not.toContain('data-nav-tab="milestones"');
    expect(chromeSeg).toContain(dictionaries.en.popOut);
    expect(hostStripSeg).toContain("light · EN");
  });

  test("buildEmbedPopOutHref replaces existing full param and renderEmbedChrome escapes attribute values", () => {
    const href = buildEmbedPopOutHref("/p/notes/a", "?full=0&token=t1&file=x.md");
    const url = new URL(href, "http://localhost");
    expect(url.searchParams.get("full")).toBe("1");
    expect(url.searchParams.getAll("full")).toEqual(["1"]);
    expect(url.searchParams.get("file")).toBe("x.md");
    expect(href).not.toContain("token=");

    const escaped = renderEmbedChrome({
      mode: "sidebar",
      tabs: ["review"],
      active: "review",
      theme: "light",
      locale: "en",
      pathname: '/p/notes/a"<b>',
      search: "?q=<script>",
    });
    expect(escaped).not.toContain("<b>");
    expect(escaped).not.toContain("<script>");
    expect(escaped).toContain("&quot;&lt;b&gt;");
    expect(escaped).toContain("%3Cscript%3E");
  });

  test("index.html provides a dedicated embed chrome slot", () => {
    const html = readFileSync(path.join(webViewDir, "index.html"), "utf8");
    expect(html).toContain('id="embed-chrome-slot"');
  });
});

type FakeNode = {
  tagName: string;
  attrs: Record<string, string>;
  className: string;
  title: string;
  src: string;
  innerHTML: string;
  textContent: string;
  clientWidth: number;
  clientHeight: number;
  isConnected: boolean;
  dataset: Record<string, string>;
  style: Record<string, string>;
  children: FakeNode[];
  parentElement: FakeNode | null;
  classList: { toggle: (name: string, force?: boolean) => void; add: (name: string) => void; remove: (name: string) => void };
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | null;
  insertBefore: (node: FakeNode, ref: FakeNode | null) => FakeNode;
  appendChild: (node: FakeNode) => FakeNode;
  querySelector: (selector: string) => FakeNode | null;
};

function makeFakeNode(tagName: string): FakeNode {
  const classes = new Set<string>();
  const node: FakeNode = {
    tagName: tagName.toUpperCase(), attrs: {}, className: "", title: "", src: "", innerHTML: "", textContent: "",
    clientWidth: 1200, clientHeight: 720, isConnected: true, dataset: {}, style: {}, children: [], parentElement: null,
    classList: {
      toggle: (name, force) => {
        const on = force ?? !classes.has(name);
        if (on) classes.add(name);
        else classes.delete(name);
      },
      add: (name) => { classes.add(name); },
      remove: (name) => { classes.delete(name); },
    },
    setAttribute: (name, value) => { node.attrs[name] = value; },
    getAttribute: (name) => node.attrs[name] ?? null,
    insertBefore: (child, ref) => {
      child.parentElement = node;
      child.isConnected = true;
      const idx = ref ? node.children.indexOf(ref) : -1;
      if (idx === -1) node.children.push(child);
      else node.children.splice(idx, 0, child);
      return child;
    },
    appendChild: (child) => {
      child.parentElement = node;
      child.isConnected = true;
      node.children.push(child);
      return child;
    },
    querySelector: (selector) =>
      selector === "iframe.proto-iframe"
        ? node.children.find((c) => c.tagName === "IFRAME" && c.className === "proto-iframe") ?? null
        : null,
  };
  return node;
}

describe("embed prototype iframe zero-reload preservation", () => {
  test("mount count and iframe identity stay constant across tab, theme, locale and note switches", () => {
    resetProtoSlots();
    const nodes = new Map<string, FakeNode>();
    const created: FakeNode[] = [];
    const get = (id: string) => {
      let node = nodes.get(id);
      if (!node) { node = makeFakeNode("div"); nodes.set(id, node); }
      return node;
    };
    globalScope.document = {
      getElementById: get,
      createElement: (tag: string) => {
        const node = makeFakeNode(tag);
        created.push(node);
        return node;
      },
    };

    const packet: PacketItem = {
      root: "notes",
      bundleId: "notes:embed",
      title: "Embed Demo",
      relPath: "2026-12-27/embed",
      pendingCount: 0,
      approvedCount: 0,
      changesRequestedCount: 0,
      files: [
        { relPath: "2026-12-27/embed/prototypes/t4-preserve.html", kind: "prototype", revision: "p3", sandboxCapability: "cap-t4-preserve" },
      ] as PacketItem["files"],
    };
    const state = {
      locale: "zh", theme: "dark", stageView: "proto", splitMode: "single",
      slotP1Rel: null, slotP2Rel: null, activeProtoSlot: "p2",
      protoWidth: "fit", oneToOne: false, pinModeArmed: false, pins: [], pinAnchors: new Map(),
      navTab: "review", draftNote: new Map(), embedMode: "sidebar",
    } as unknown as AppState;

    try {
      syncProtoSlotsForPacket(state, packet, packet.files[0]!.relPath);
      const iframe = makeFakeNode("iframe");
      iframe.className = "proto-iframe";
      iframe.src = "/sandbox/cap-t4-preserve/prototypes/t4-preserve.html";
      get("box-p2").appendChild(iframe);
      created.push(iframe);
      renderProtoStage(state, packet);
      const mountP2 = getProtoSlotMountCount("p2");
      const mountP1 = getProtoSlotMountCount("p1");
      expect(get("box-p2").querySelector("iframe.proto-iframe")).toBe(iframe);
      expect(shouldReuseIframeSlot(iframe.src, iframe.src)).toBe(true);

      const steps: Array<[AppState["navTab"], AppState["theme"], AppState["locale"]]> = [
        ["issues", "dark", "en"],
        ["milestones", "light", "zh"],
        ["review", "light", "en"],
        ["issues", "dark", "zh"],
        ["review", "dark", "zh"],
      ];
      for (const [navTab, theme, locale] of steps) {
        state.navTab = navTab;
        state.theme = theme;
        state.locale = locale;
        state.draftNote.set("notes:embed::approve", `draft-${navTab}-${theme}-${locale}`);
        renderProtoStage(state, packet);
        expect(get("box-p2").querySelector("iframe.proto-iframe")).toBe(iframe);
        expect(iframe.isConnected).toBe(true);
        expect(getProtoSlotMountCount("p2")).toBe(mountP2);
        expect(getProtoSlotMountCount("p1")).toBe(mountP1);
      }
    } finally {
      for (const node of created) {
        if (node.parentElement) {
          node.parentElement.children = node.parentElement.children.filter((c) => c !== node);
        }
        node.parentElement = null;
        node.isConnected = false;
      }
      nodes.clear();
      resetProtoSlots();
    }
  });
});

describe("embed chrome click delegation regression", () => {
  type ClickEl = {
    tag: string;
    dataset: Record<string, string>;
    parent: ClickEl | null;
    closest: (selector: string) => { dataset: Record<string, string> } | null;
  };
  const el = (tag: string, dataset: Record<string, string> = {}, parent: ClickEl | null = null): ClickEl => {
    const node: ClickEl = {
      tag,
      dataset,
      parent,
      closest(selector) {
        let cur: ClickEl | null = node;
        while (cur) {
          if (selector === "button[data-nav-tab]" && cur.tag === "button" && cur.dataset.navTab !== undefined) {
            return cur;
          }
          cur = cur.parent;
        }
        return null;
      },
    };
    return node;
  };

  test("theme, locale and Pop-out clicks are not treated as nav tabs; embed nav buttons still are", () => {
    const workbench = el("div", { activeNavTab: "review" });
    const embedBar = el("div", {}, workbench);
    const themeBtn = el("button", {}, embedBar);
    const topThemeBtn = el("button", {}, workbench);
    const localeBtn = el("button", { setLocale: "zh" }, embedBar);
    const embedLocaleBtn = el("button", {}, embedBar);
    const popOut = el("a", {}, embedBar);

    for (const control of [themeBtn, topThemeBtn, localeBtn, embedLocaleBtn, popOut]) {
      expect(resolveNavTabClickTarget(control)).toBeNull();
    }

    const issuesTab = el("button", { navTab: "issues" }, embedBar);
    expect(resolveNavTabClickTarget(issuesTab)).toBe("issues");
  });

  test("rendered Pop-out href navigates to full=1 with inherited theme/lang and is outside button nav matching", () => {
    const html = renderEmbedChrome({
      mode: "panel",
      tabs: ["review", "issues"],
      active: "review",
      theme: "dark",
      locale: "zh",
      pathname: "/p/notes/2026-12-27/demo",
      search: "?theme=dark&lang=zh",
    });
    const href = /class="btn btn-sm embed-popout" href="([^"]+)"/.exec(html)?.[1]?.replace(/&amp;/g, "&");
    expect(href).toBeDefined();
    const url = new URL(href!, "http://localhost");
    expect(url.searchParams.get("full")).toBe("1");
    expect(url.searchParams.get("theme")).toBe("dark");
    expect(url.searchParams.get("lang")).toBe("zh");
    expect(url.pathname).toBe("/p/notes/2026-12-27/demo");
  });
});

describe("embed locale keys, offline purity and CSS tokens/contrast", () => {
  test("new embed locale keys exist and are non-empty in both zh and en", () => {
    const keys = ["inheritedHost", "popOut", "popOutDesc", "embedPanelBadge", "embedThemeToLight", "embedThemeToDark"] as const;
    for (const key of keys) {
      expect(dictionaries.zh[key]).toBeTruthy();
      expect(dictionaries.en[key]).toBeTruthy();
    }
  });

  test("assertOffline passes for index.html, styles.css and bundled app.js", async () => {
    const html = readFileSync(path.join(webViewDir, "index.html"), "utf8");
    const css = readFileSync(path.join(webViewDir, "styles.css"), "utf8");
    const build = await Bun.build({
      entrypoints: [path.join(webViewDir, "app.ts")],
      target: "browser",
      minify: true,
      define: { "process.env.NODE_ENV": '"production"' },
    });
    expect(build.success).toBe(true);
    const js = await build.outputs[0]!.text();
    expect(() => {
      assertOffline("index.html", html);
      assertOffline("styles.css", css);
      assertOffline("app.js", js);
    }).not.toThrow();
  });

  function hexLuminance(hex: string): number {
    const h = hex.trim().replace(/^#/, "");
    const channels = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    const lin = channels.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
  }
  function contrastRatio(a: string, b: string): number {
    const la = hexLuminance(a);
    const lb = hexLuminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  test("embed CSS hides redundant topbar, keeps 32px nowrap bar and uses contrast-safe --ms tokens", () => {
    const css = readFileSync(path.join(webViewDir, "styles.css"), "utf8");
    const start = css.indexOf("/* Embed chrome:");
    const end = css.indexOf("@media (prefers-reduced-motion: reduce)", start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const block = css.slice(start, end);
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(block).toContain("var(--ms-");

    const barBody = /\.embed-chrome\s*\{([^}]*)\}/.exec(block)?.[1] ?? "";
    expect(barBody).toMatch(/height:\s*32px/);
    expect(barBody).toMatch(/flex-wrap:\s*nowrap/);
    expect(barBody).toMatch(/overflow:\s*hidden/);
    const tabBody = /\.embed-tab\s*\{([^}]*)\}/.exec(block)?.[1] ?? "";
    expect(tabBody).toMatch(/flex:\s*0 0 auto/);
    expect(tabBody).toMatch(/overflow:\s*visible/);
    expect(tabBody).toMatch(/text-overflow:\s*clip/);
    expect(tabBody).not.toMatch(/text-overflow:\s*ellipsis/);
    const tabsBody = /\.embed-tabs\s*\{([^}]*)\}/.exec(block)?.[1] ?? "";
    expect(tabsBody).toMatch(/flex:\s*0 0 auto/);
    expect(tabsBody).toMatch(/overflow:\s*visible/);
    const stripBody = /\.embed-host-strip\s*\{([^}]*)\}/.exec(block)?.[1] ?? "";
    expect(stripBody).toMatch(/height:\s*28px/);
    expect(stripBody).toMatch(/flex-wrap:\s*nowrap/);
    const topbarRule = /\.workbench\[data-embed-mode\]\s+\.topbar\s*\{([^}]*)\}/.exec(block)?.[1] ?? "";
    expect(topbarRule).toMatch(/display:\s*none/);

    const tokensCss = readFileSync(tokensPath, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const parseVars = (source: string, selector: string) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(?:^|})\\s*${escaped}\\s*\\{([^}]*)\\}`, "g");
      const out: Record<string, string> = {};
      let m: RegExpExecArray | null;
      while ((m = re.exec(source)) !== null) {
        for (const d of m[1]!.matchAll(/(--ms-[a-z0-9-]+)\s*:\s*([^;]+);/g)) out[d[1]!] = d[2]!.trim();
      }
      return out;
    };

    for (const selector of [":root", '[data-ms-theme="dark"]']) {
      const vars = { ...parseVars(tokensCss, selector), ...parseVars(css, selector) };
      for (const fg of ["--ms-text-primary", "--ms-text-secondary", "--ms-purple"]) {
        expect(contrastRatio(vars[fg]!, vars["--ms-bg-surface"]!)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(vars["--ms-text-primary"]!, vars["--ms-bg-selected"]!)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(vars["--ms-text-primary"]!, vars["--ms-bg-hover"]!)).toBeGreaterThanOrEqual(4.5);
      expect(vars["--ms-on-accent"]?.toLowerCase() === "#0c0e11" || selector === ":root").toBe(true);
    }
  });
});
