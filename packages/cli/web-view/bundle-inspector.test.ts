import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import type { ArtifactManifest } from "../../engine/src/domains/artifact/types";
import { loadBundleManifest } from "./api";
import { assertOffline } from "./build";
import {
  buildBundleServeCommand,
  buildBundleVerifyCommand,
  bundleInspectorOptionsFromState,
  ensureBundleManifest,
  formatBundleSize,
  renderBundleInspector,
  type BundleLoaderState,
} from "./bundle-inspector";
import { dictionaries } from "./locale";
import { esc } from "./dom";
import { applyBootScopeLock, isBundlePaneVisible, parsePacketsResponse, shouldLoadBundleManifest } from "./state";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const webViewDir = import.meta.dir;
const tokensPath = path.resolve(webViewDir, "../../../design-system/tokens.css");

function makeManifest(patch: Partial<ArtifactManifest> = {}): ArtifactManifest {
  return {
    schemaVersion: "mstar-artifact/1",
    bundleId: "b0f3c2d4-1111-4222-8333-444455556666",
    role: "owner-full",
    redacted: true,
    createdAt: "2026-12-27T08:30:00.000Z",
    sourceRepo: "example-org/example-repo",
    sourceRef: "refs/heads/feature-sample",
    sections: {
      anchor: ["goal-contract.md"],
      evidence: ["evidence/check-1.log", "evidence/check-2.json"],
      decisions: ["decisions/owner-decisions.md"],
      tamperLock: ["tamper/locked-paths.json"],
    },
    entries: [
      { path: "goal-contract.md", section: "anchor", size: 512, sha256: "a".repeat(64) },
      { path: "evidence/check-1.log", section: "evidence", size: 2048, sha256: "b".repeat(64) },
      { path: "changes/pack.diff", section: "tamperLock", size: 3 * 1024 * 1024, sha256: "c".repeat(64) },
    ],
    strippedEntries: [],
    ...patch,
  };
}

function makeBlindManifest(patch: Partial<ArtifactManifest> = {}): ArtifactManifest {
  return makeManifest({
    role: "blind-verifier",
    sections: {
      anchor: ["goal-contract.md"],
      evidence: ["evidence/check-1.log"],
      decisions: [],
      tamperLock: ["tamper/locked-paths.json"],
    },
    entries: [
      { path: "goal-contract.md", section: "anchor", size: 512, sha256: "a".repeat(64) },
      { path: "evidence/check-1.log", section: "evidence", size: 2048, sha256: "b".repeat(64) },
    ],
    strippedEntries: [
      { path: "changes/pack.diff", section: "decisions", reason: "blind cut removes diffs" },
      { path: "qc/review-verdict.md", section: "decisions", reason: "blind cut removes QC verdicts" },
    ],
    ...patch,
  });
}

function expectReadOnlyMarkup(html: string): void {
  expect(html).not.toMatch(/<form\b/i);
  expect(html).not.toMatch(/<textarea\b/i);
  expect(html).not.toMatch(/<input\b/i);
  expect(html).not.toMatch(/\b(action|method)\s*=/i);
  expect(html).not.toMatch(/\b(POST|PUT|PATCH|DELETE)\b/);
  expect(html).not.toContain("/api/decisions");
  expect(() => assertOffline("bundle-inspector", html)).not.toThrow();
}

function loaderState(scopeMode: string, patch: Partial<BundleLoaderState> = {}): BundleLoaderState {
  return {
    scope: { mode: scopeMode },
    lockedScope: false,
    scopeLocked: false,
    bundleManifest: null,
    bundleLoaded: false,
    bundleLoading: false,
    bundleLoadError: null,
    ...patch,
  };
}

describe("renderBundleInspector manifest fields and role differences", () => {
  test("renders every manifest field, sections with counts/paths, and human-readable entry sizes", () => {
    const manifest = makeManifest();
    for (const locale of ["zh", "en"] as const) {
      const html = renderBundleInspector(manifest, { locale, scopeMode: "bundle" });
      expect(html).toContain(manifest.schemaVersion);
      expect(html).toContain(manifest.bundleId);
      expect(html).toContain("owner-full");
      expect(html).toContain("redacted");
      expect(html).toContain(">true</dd>");
      expect(html).toContain(manifest.createdAt);
      expect(html).toContain(manifest.sourceRepo);
      expect(html).toContain(manifest.sourceRef);
      for (const [section, paths] of Object.entries(manifest.sections)) {
        expect(html).toContain(`data-section="${section}"`);
        for (const p of paths) expect(html).toContain(p);
      }
      expect(html).toContain('data-section="tamperLock"');
      expect(html).toContain("goal-contract.md");
      expect(html).toContain("512 B");
      expect(html).toContain("2.0 KB");
      expect(html).toContain("3.0 MB");
      expect(html).toContain("tamperLock");
      expect(formatBundleSize(0)).toBe("0 B");
      expect(formatBundleSize(Number.NaN)).toBe("0 B");
      expectReadOnlyMarkup(html);
    }
  });

  test("blind-verifier shows Stripped for blindness banner and per-row marker plus reason on every stripped entry", () => {
    const blind = makeBlindManifest();
    for (const locale of ["en", "zh"] as const) {
      const html = renderBundleInspector(blind, { locale, scopeMode: "bundle" });
      expect(html).toContain('data-testid="stripped-for-blindness"');
      expect(html).toContain("Stripped for blindness");
      const rows = html.match(/<div class="bundle-file-row bundle-stripped-row">[\s\S]*?<\/div>/g) ?? [];
      expect(rows).toHaveLength(blind.strippedEntries.length);
      for (const item of blind.strippedEntries) {
        const row = rows.find((r) => r.includes(item.path));
        expect(row).toBeDefined();
        expect(row).toContain("Stripped for blindness");
        expect(row).toContain(item.reason);
      }
      expect(html).toContain('data-role-card="blind-verifier" data-active="true"');
      expect(html).toContain('data-role-card="owner-full" data-active="false"');
      expect(html).not.toContain('data-role-note="owner-full"');
      expectReadOnlyMarkup(html);
    }

    const ownerWithStripped = makeManifest({ strippedEntries: makeBlindManifest().strippedEntries });
    const ownerHtml = renderBundleInspector(ownerWithStripped, { locale: "en", scopeMode: "bundle" });
    expect(ownerHtml).not.toContain('data-testid="stripped-for-blindness"');
    const ownerRows = ownerHtml.match(/<div class="bundle-file-row bundle-stripped-row">[\s\S]*?<\/div>/g) ?? [];
    expect(ownerRows).toHaveLength(ownerWithStripped.strippedEntries.length);
    for (const item of ownerWithStripped.strippedEntries) {
      const row = ownerRows.find((r) => r.includes(item.path));
      expect(row).toContain("Stripped for blindness");
      expect(row).toContain(item.reason);
    }
  });

  test("owner-full shows full entries and blind-cut note without fabricating stripped entries or banner", () => {
    const html = renderBundleInspector(makeManifest(), { locale: "en", scopeMode: "bundle" });
    expect(html).not.toContain('data-testid="stripped-for-blindness"');
    expect(html).not.toContain("bundle-stripped-row");
    expect(html).toContain('data-role-note="owner-full"');
    expect(html).toContain(dictionaries.en.bundleOwnerCutNote);
    expect(dictionaries.en.bundleOwnerCutNote).toMatch(/diff/i);
    expect(dictionaries.en.bundleOwnerCutNote).toMatch(/patch/i);
    expect(dictionaries.en.bundleOwnerCutNote).toContain("QC");
    expect(html).toContain("changes/pack.diff");
    expect(html).toContain('data-role-card="owner-full" data-active="true"');
    expect(html).toContain('data-role-card="blind-verifier" data-active="false"');
    expectReadOnlyMarkup(html);
  });

  test("provides loading, error, and unavailable states in bundle scope", () => {
    const loading = renderBundleInspector(null, { locale: "en", scopeMode: "bundle", loading: true });
    expect(loading).toContain('data-bundle-state="loading"');
    const error = renderBundleInspector(null, {
      locale: "en",
      scopeMode: "bundle",
      error: "view.not-found",
    });
    expect(error).toContain('data-bundle-state="error"');
    expect(error).toContain("view.not-found");
    expect(error).toContain("data-retry-bundle");
    const unavailable = renderBundleInspector(null, { locale: "zh", scopeMode: "bundle" });
    expect(unavailable).toContain('data-bundle-state="unavailable"');
    expect(unavailable).toContain("data-retry-bundle");
    for (const html of [loading, error, unavailable]) expectReadOnlyMarkup(html);
  });
});

describe("bundle CLI copy snippets and XSS escaping", () => {
  test("renders read-only verify and serve CLI snippets via data-copy-cmd with shell-safe args", () => {
    const html = renderBundleInspector(makeManifest(), {
      locale: "en",
      scopeMode: "bundle",
      bundlePath: "dist/my bundle.mstar-bundle",
    });
    const verifyCmd = buildBundleVerifyCommand("dist/my bundle.mstar-bundle");
    const serveCmd = buildBundleServeCommand("dist/my bundle.mstar-bundle");
    expect(verifyCmd).toBe("mstar artifact verify 'dist/my bundle.mstar-bundle'");
    expect(serveCmd).toBe("mstar view serve --bundle 'dist/my bundle.mstar-bundle'");
    expect(html).toContain(`data-copy-cmd="${verifyCmd}"`);
    expect(html).toContain(`data-copy-cmd="${serveCmd}"`);

    const manifest = makeManifest();
    const defaultHtml = renderBundleInspector(manifest, { locale: "en", scopeMode: "bundle" });
    expect(defaultHtml).toContain(esc(buildBundleVerifyCommand("<bundle-path>")));
    expect(defaultHtml).toContain(esc(buildBundleServeCommand("<bundle-path>")));
    expect(defaultHtml).toContain('data-copy-cmd="mstar artifact verify ');
    expect(defaultHtml).toContain('data-bundle-cli-placeholder="1"');
    expect(defaultHtml).toContain(esc(dictionaries.en.bundlePathPlaceholderNote));
    expect(defaultHtml).not.toContain(`${manifest.bundleId}.mstar-bundle`);
    expect(buildBundleServeCommand("plain.mstar-bundle")).toBe("mstar view serve --bundle plain.mstar-bundle");
    expect(buildBundleVerifyCommand("a'b")).toBe("mstar artifact verify 'a'\\''b'");
  });

  test("app default inspector options keep display bundleName separate and use the honest CLI placeholder", () => {
    const boot = parsePacketsResponse(200, true, {
      packets: [],
      readOnly: true,
      scope: { mode: "bundle", bundleName: "packs/my candidate.mstar-bundle" },
      capabilities: { collaboration: false, issues: false, milestones: false },
    });
    if (boot.kind !== "api") throw new Error("expected api boot outcome");
    const appState = { scope: boot.scope, bundleLoading: false, bundleLoadError: null };
    const manifest = makeManifest();
    const html = renderBundleInspector(manifest, bundleInspectorOptionsFromState(appState, "en"));
    expect(html).toContain(esc(buildBundleVerifyCommand("<bundle-path>")));
    expect(html).toContain(esc(buildBundleServeCommand("<bundle-path>")));
    expect(html).toContain('data-bundle-cli-placeholder="1"');
    expect(html).toContain(esc(dictionaries.en.bundlePathPlaceholderNote));
    expect(html).not.toContain(`${manifest.bundleId}.mstar-bundle`);

    const fallbackBoot = parsePacketsResponse(200, true, {
      packets: [],
      scope: { mode: "bundle" },
      capabilities: { collaboration: false, issues: false, milestones: false },
    });
    if (fallbackBoot.kind !== "api") throw new Error("expected api boot outcome");
    const fallbackHtml = renderBundleInspector(
      manifest,
      bundleInspectorOptionsFromState({ scope: fallbackBoot.scope }, "zh"),
    );
    expect(fallbackHtml).toContain(esc(buildBundleVerifyCommand("<bundle-path>")));
    expect(fallbackHtml).toContain(esc(dictionaries.zh.bundlePathPlaceholderNote));
    expect(fallbackHtml).not.toContain(`${manifest.bundleId}.mstar-bundle`);
  });

  test("escapes hostile server manifest strings in text and data-copy-cmd attributes", () => {
    const hostile = makeManifest({
      bundleId: 'b"><script>alert(1)</script>',
      sourceRepo: '<img src=x onerror="alert(1)">',
      sourceRef: 'ref" onmouseover="alert(2)',
      sections: {
        anchor: ['<script>alert("a")</script>'],
        evidence: [],
        decisions: [],
        tamperLock: [],
      },
      entries: [
        { path: 'evil<script>x</script>.diff', section: "anchor", size: 10, sha256: "s" },
      ],
      strippedEntries: [
        { path: "strip<script>1</script>", section: "evidence", reason: 'why"<script>bad</script>' },
      ],
    });
    const html = renderBundleInspector(hostile, { locale: "en", scopeMode: "bundle" });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain('onmouseover="alert');
    expect(html).not.toContain('onerror="alert');
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&quot;");
    expectReadOnlyMarkup(html);
  });
});

describe("loadBundleManifest and scope gating", () => {
  test("loadBundleManifest fetches /api/bundle and normalizes success, refusal, and network failures", async () => {
    const seen: Array<{ url: string; method?: string }> = [];
    let responder: () => Response = () =>
      new Response(JSON.stringify(makeManifest()), { status: 200 });
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(input), method: init?.method });
      return responder();
    }) as typeof fetch;

    const ok = await loadBundleManifest();
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.manifest.bundleId).toBe(makeManifest().bundleId);
    expect(seen).toEqual([{ url: "/api/bundle", method: undefined }]);

    responder = () =>
      new Response(JSON.stringify({ refusal: { code: "view.not-found" } }), { status: 404 });
    const missing = await loadBundleManifest();
    expect(missing).toEqual({ ok: false, status: 404, error: "view.not-found" });

    globalThis.fetch = (async () => {
      throw new Error("offline socket closed");
    }) as unknown as typeof fetch;
    const failed = await loadBundleManifest();
    expect(failed).toEqual({ ok: false, status: 0, error: "offline socket closed" });
  });

  test("non-bundle or locked scope makes zero /api/bundle requests and renders no inspector", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response(JSON.stringify(makeManifest()), { status: 200 });
    }) as unknown as typeof fetch;

    const scenarios: Array<{ state: BundleLoaderState; pathname: string }> = [
      { state: loaderState("all"), pathname: "/" },
      { state: loaderState("target"), pathname: "/" },
      { state: loaderState("bundle", { lockedScope: true }), pathname: "/" },
      { state: loaderState("bundle", { scopeLocked: true }), pathname: "/" },
      { state: loaderState("bundle"), pathname: "/p/evidence/a.md" },
    ];
    for (const { state, pathname } of scenarios) {
      const loaded = await ensureBundleManifest({ state, pathname });
      expect(loaded).toBe(false);
      expect(state.bundleManifest).toBeNull();
      expect(
        renderBundleInspector(makeManifest(), {
          locale: "en",
          scopeMode: state.scope.mode,
          locked: state.lockedScope || state.scopeLocked || pathname.startsWith("/p/"),
        }),
      ).toBe("");
    }
    expect(urls).toEqual([]);
    expect(shouldLoadBundleManifest({ scopeMode: "all" })).toBe(false);

    const bundleState = loaderState("bundle");
    const updates: boolean[] = [];
    const first = await ensureBundleManifest({
      state: bundleState,
      pathname: "/",
      onUpdate: () => updates.push(bundleState.bundleLoading),
    });
    const second = await ensureBundleManifest({ state: bundleState, pathname: "/" });
    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(urls).toEqual(["/api/bundle"]);
    expect(updates).toEqual([true, false]);
    expect(bundleState.bundleLoaded).toBe(true);
    expect(bundleState.bundleManifest?.bundleId).toBe(makeManifest().bundleId);
    expect(urls.some((u) => u.startsWith("/api/issues") || u.startsWith("/api/milestones"))).toBe(false);
  });

  test("boot sequencing applies ?scope=locked before bundle manifest load in bundle mode", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response(JSON.stringify(makeManifest()), { status: 200 });
    }) as unknown as typeof fetch;

    // see packages/cli/web-view/app.ts
    const lockedBoot = loaderState("all");
    applyBootScopeLock(lockedBoot, "/", "?scope=locked");
    lockedBoot.scope = { mode: "bundle" };
    const updates: string[] = [];
    const loaded = await ensureBundleManifest({
      state: lockedBoot,
      pathname: "/",
      onUpdate: () => updates.push("update"),
    });
    expect(lockedBoot.scopeLocked).toBe(true);
    expect(loaded).toBe(false);
    expect(urls.filter((u) => u.startsWith("/api/bundle"))).toEqual([]);
    expect(updates).toEqual([]);
    expect(lockedBoot.bundleLoading).toBe(false);
    expect(lockedBoot.bundleManifest).toBeNull();
    expect(
      isBundlePaneVisible({
        scopeMode: lockedBoot.scope.mode,
        navTab: "review",
        lockedScope: lockedBoot.lockedScope,
        scopeLocked: lockedBoot.scopeLocked,
        pathname: "/",
      }),
    ).toBe(false);
    expect(
      renderBundleInspector(makeManifest(), {
        locale: "en",
        scopeMode: lockedBoot.scope.mode,
        locked: lockedBoot.lockedScope === true || lockedBoot.scopeLocked === true,
      }),
    ).toBe("");

    const openBoot = loaderState("all");
    applyBootScopeLock(openBoot, "/", "");
    openBoot.scope = { mode: "bundle" };
    expect(await ensureBundleManifest({ state: openBoot, pathname: "/" })).toBe(true);
    expect(urls).toEqual(["/api/bundle"]);
    expect(
      isBundlePaneVisible({
        scopeMode: openBoot.scope.mode,
        navTab: "review",
        lockedScope: openBoot.lockedScope,
        scopeLocked: openBoot.scopeLocked,
        pathname: "/",
      }),
    ).toBe(true);
  });

  test("bundle pane is primary by default and yields to an explicitly selected sidebar file", () => {
    const base = { scopeMode: "bundle", navTab: "review", pathname: "/" };
    expect(isBundlePaneVisible(base)).toBe(true);
    expect(isBundlePaneVisible({ ...base, bundleFileSelected: true })).toBe(false);
    expect(isBundlePaneVisible({ ...base, bundleFileSelected: false })).toBe(true);
    expect(isBundlePaneVisible({ ...base, navTab: "issues" })).toBe(false);
    expect(isBundlePaneVisible({ ...base, pathname: "/p/notes/x" })).toBe(false);
    expect(isBundlePaneVisible({ ...base, scopeMode: "all" })).toBe(false);
  });

  test("failed manifest load records bundleLoadError and allows explicit retry", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ refusal: { code: "view.not-found" } }), { status: 404 });
    }) as unknown as typeof fetch;
    const state = loaderState("bundle");
    expect(await ensureBundleManifest({ state, pathname: "/" })).toBe(false);
    expect(state.bundleLoadError).toBe("view.not-found");
    expect(state.bundleManifest).toBeNull();
    expect(await ensureBundleManifest({ state, pathname: "/" })).toBe(false);
    expect(calls).toBe(1);
    await ensureBundleManifest({ state, pathname: "/", force: true });
    expect(calls).toBe(2);
  });
});

describe("bundle locale keys and CSS token contrast", () => {
  test("bundle locale keys exist and are non-empty in both zh and en with blindness marker", () => {
    const keys = [
      "bundleTitle",
      "bundleSub",
      "bundleReadonlyNote",
      "bundleLoading",
      "bundleUnavailableTitle",
      "bundleUnavailableBody",
      "bundleCurrentRole",
      "bundleRoleOwnerLabel",
      "bundleRoleBlindLabel",
      "bundleRoleOwnerDesc",
      "bundleRoleBlindDesc",
      "strippedBanner",
      "strippedBannerDetail",
      "bundleSectionsTitle",
      "bundleSectionEmpty",
      "bundleEntriesTitle",
      "bundleStrippedTitle",
      "bundleNoStripped",
      "bundleOwnerCutNote",
      "bundleCliTitle",
      "bundleCliSub",
    ] as const;
    for (const key of keys) {
      expect(dictionaries.zh[key]?.trim().length).toBeGreaterThan(0);
      expect(dictionaries.en[key]?.trim().length).toBeGreaterThan(0);
    }
    expect(dictionaries.zh.strippedBanner).toContain("Stripped for blindness");
    expect(dictionaries.en.strippedBanner).toContain("Stripped for blindness");
    expect(dictionaries.zh.bundleTitle).not.toBe(dictionaries.en.bundleTitle);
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

  test("bundle inspector CSS uses normal flow without bounded inner scroll caps", () => {
    const css = readFileSync(path.join(webViewDir, "styles.css"), "utf8");
    const start = css.indexOf("/* Bundle inspector:");
    const end = css.indexOf("/* Embed chrome:", start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const block = css.slice(start, end);
    expect(block).not.toContain("max-height: 52%");

    const paneRule = /\.bundle-pane\s*\{([^}]*)\}/.exec(block)?.[1] ?? "";
    expect(paneRule).toMatch(/max-height:\s*none/);
    expect(paneRule).toMatch(/overflow:\s*visible/);
    expect(paneRule).toMatch(/flex:\s*0 0 auto/);
    expect(paneRule).not.toMatch(/overflow-y:\s*auto/);

    const stageRule = /\.stage\[data-bundle-primary="1"\]\s*\{([^}]*)\}/.exec(block)?.[1] ?? "";
    expect(stageRule).toMatch(/overflow-y:\s*auto/);

    const blindHtml = renderBundleInspector(makeBlindManifest(), { locale: "en", scopeMode: "bundle" });
    expect(blindHtml).toContain("Stripped for blindness");
    expect(blindHtml).toContain(dictionaries.en.bundleSectionsTitle);
    expect(blindHtml).toContain(dictionaries.en.bundleEntriesTitle);
    expect(blindHtml).toContain(dictionaries.en.bundleStrippedTitle);
    expect(blindHtml).not.toContain("overflow-y: auto");
    expect(blindHtml).not.toContain("max-height");
  });

  test("bundle CSS uses only --ms tokens and keeps >= 4.5 text contrast in light and dark themes", () => {
    const css = readFileSync(path.join(webViewDir, "styles.css"), "utf8");
    const start = css.indexOf("/* Bundle inspector:");
    const end = css.indexOf("/* Embed chrome:", start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const block = css.slice(start, end);
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(block).toContain("var(--ms-");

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
    const badgeRule = /\.bundle-role-badge\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    const badgeFg = /color:\s*var\((--ms-[a-z0-9-]+)\)/.exec(badgeRule)?.[1];
    const badgeBg = /background:\s*var\((--ms-[a-z0-9-]+)\)/.exec(badgeRule)?.[1];
    expect(badgeFg).toBeDefined();
    expect(badgeBg).toBeDefined();
    expect(renderBundleInspector(makeManifest(), { locale: "en", scopeMode: "bundle" })).toContain(
      '<span class="pill bundle-role-badge">',
    );

    for (const selector of [":root", '[data-ms-theme="dark"]']) {
      const vars = { ...parseVars(tokensCss, selector), ...parseVars(css.replace(/\/\*[\s\S]*?\*\//g, ""), selector) };
      for (const fg of ["--ms-text-primary", "--ms-text-secondary"]) {
        for (const bg of ["--ms-bg-surface", "--ms-bg-canvas", "--ms-bg-selected"]) {
          expect(contrastRatio(vars[fg]!, vars[bg]!)).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(contrastRatio(vars[badgeFg!]!, vars[badgeBg!]!)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("bundle-mode boot shows #pane-markdown for /?file= and preserves #pane-bundle without a file query", async () => {
    const built = await Bun.build({
      entrypoints: [path.join(webViewDir, "app.ts")],
      target: "browser",
      minify: false,
      define: { "process.env.NODE_ENV": '"production"' },
    });
    expect(built.success).toBe(true);
    const appScript = await built.outputs[0]!.text();
    const indexHtml = readFileSync(path.join(webViewDir, "index.html"), "utf8");
    const elementIds = [...indexHtml.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]!);

    async function bootAt(search: string) {
      const elements = new Map<string, Record<string, unknown>>();
      const makeEl = (id: string, tag = "div") => {
        const classes = new Set<string>();
        const attrs = new Map<string, string>();
        const el: Record<string, unknown> = {
          id,
          tagName: tag.toUpperCase(),
          hidden: tag === "section" && id.startsWith("pane-"),
          innerHTML: "",
          textContent: "",
          value: "",
          scrollTop: 0,
          clientWidth: 1140,
          clientHeight: 900,
          dataset: {} as Record<string, string>,
          style: { setProperty: () => {} },
          children: [] as unknown[],
          parentElement: null as Record<string, unknown> | null,
          classList: {
            add: (...names: string[]) => names.forEach((n) => classes.add(n)),
            remove: (...names: string[]) => names.forEach((n) => classes.delete(n)),
            toggle: (name: string, force?: boolean) => {
              const next = force ?? !classes.has(name);
              if (next) classes.add(name);
              else classes.delete(name);
              return next;
            },
            contains: (name: string) => classes.has(name),
          },
          setAttribute: (k: string, v: string) => { attrs.set(k, v); },
          getAttribute: (k: string) => attrs.get(k) ?? null,
          addEventListener: () => {},
          removeEventListener: () => {},
          appendChild: (child: Record<string, unknown>) => {
            child.parentElement = el;
            (el.children as unknown[]).push(child);
            return child;
          },
          insertBefore: (child: Record<string, unknown>) => {
            child.parentElement = el;
            (el.children as unknown[]).push(child);
            return child;
          },
          querySelector: () => null,
          querySelectorAll: () => [],
          closest: () => null,
          focus: () => {},
          select: () => {},
          scrollIntoView: () => {},
        };
        return el;
      };
      for (const id of elementIds) {
        elements.set(id, makeEl(id, id.startsWith("pane-") ? "section" : "div"));
      }
      elements.get("pane-bundle")!.hidden = true;
      elements.get("pane-markdown")!.hidden = true;
      const doc = {
        documentElement: makeEl("html", "html"),
        activeElement: null,
        title: "",
        getElementById: (id: string) => elements.get(id) ?? null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: (tag: string) => makeEl("", tag),
        addEventListener: () => {},
      };
      const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
      const loc = {
        pathname: "/",
        search,
        hash: "",
        origin: "http://127.0.0.1:1234",
        protocol: "http:",
        href: `http://127.0.0.1:1234/${search}`,
      };
      const fetchStub = async (rawUrl: string) => {
        const u = String(rawUrl);
        if (u.startsWith("/api/packets")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              packets: [
                {
                  bundleId: "notes:2026-12-30/demo",
                  root: "notes",
                  relPath: "2026-12-30/demo",
                  title: "Demo Bundle",
                  pendingCount: 0,
                  files: [
                    { relPath: "2026-12-30/demo/goal-contract.md", kind: "markdown" },
                    { relPath: "2026-12-30/demo/notes-extra.md", kind: "markdown" },
                  ],
                },
              ],
              readOnly: true,
              scope: { mode: "bundle", bundleName: "demo.mstar" },
              capabilities: { collaboration: false, issues: false, milestones: false },
            }),
          };
        }
        if (u.startsWith("/api/decisions")) {
          return { ok: true, status: 200, json: async () => ({ pending: [], allDecisions: [], records: [], readOnly: true }) };
        }
        if (u.startsWith("/api/bundle")) {
          return { ok: true, status: 200, json: async () => makeManifest() };
        }
        if (u.startsWith("/api/document")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              document: {
                html: "<h1>Goal Contract Body</h1>",
                frontmatter: {},
                toc: [{ depth: 1, id: "goal-contract-body", text: "Goal Contract Body" }],
              },
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      };
      const win: Record<string, unknown> = {
        location: loc,
        document: doc,
        localStorage: storage,
        sessionStorage: storage,
        navigator: { language: "en" },
        innerWidth: 1440,
        history: { replaceState: () => {} },
        matchMedia: (q: string) => ({ matches: q.includes("min-width: 1200px") }),
        addEventListener: () => {},
        requestAnimationFrame: (cb: () => void) => cb(),
        fetch: fetchStub,
        URL,
        URLSearchParams,
        AbortController,
        AbortSignal,
        setTimeout,
        clearTimeout,
        console,
        EventSource: undefined,
      };
      win.window = win;
      vm.runInNewContext(appScript, win);
      const deadline = Date.now() + 2000;
      const settled = () =>
        search
          ? elements.get("pane-markdown")!.hidden === false &&
            String(elements.get("doc-main")!.innerHTML).includes("Goal Contract Body")
          : elements.get("pane-bundle")!.hidden === false &&
            String(elements.get("pane-bundle")!.innerHTML).includes("bundle-inspector");
      while (!settled() && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      return {
        paneBundleHidden: elements.get("pane-bundle")!.hidden,
        paneMarkdownHidden: elements.get("pane-markdown")!.hidden,
        docMainHtml: String(elements.get("doc-main")!.innerHTML),
        bundleHtml: String(elements.get("pane-bundle")!.innerHTML),
      };
    }

    const withFile = await bootAt("?file=goal-contract.md");
    expect(withFile.paneMarkdownHidden).toBe(false);
    expect(withFile.paneBundleHidden).toBe(true);
    expect(withFile.docMainHtml).toContain("Goal Contract Body");

    const withoutFile = await bootAt("");
    expect(withoutFile.paneBundleHidden).toBe(false);
    expect(withoutFile.paneMarkdownHidden).toBe(true);
    expect(withoutFile.bundleHtml).toContain("bundle-inspector");
  });
});
