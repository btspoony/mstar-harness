import { describe, expect, test } from "bun:test";
import {
  SCORECARD_CONFIDENCE_CAPS,
  VERIFICATION_SCORECARD_VERSION,
} from "../../engine/src/domains/run/verification-scorecard";
import type { ViewEvidenceSummary } from "../../engine/src/domains/view/types";
import { dictionaries } from "./locale";
import { renderEvidenceCompareHtml, renderEvidenceScorecardHtml } from "./stage-evidence";
import type { AppState, PacketItem } from "./types";

function makeAppState(overrides: Partial<AppState> = {}): AppState {
  return {
    locale: "en",
    theme: "light",
    packets: [],
    decisions: [],
    docs: new Map(),
    loadingDoc: false,
    loadError: null,
    refusal: null,
    activePacketId: "",
    activeFileRel: "",
    stageView: "markdown",
    splitMode: "single",
    splitDocRel: null,
    activeProtoSlot: "p2",
    slotP1Rel: null,
    slotP2Rel: null,
    protoWidth: "fit",
    oneToOne: false,
    pinModeArmed: false,
    root: "all",
    pendingOnly: false,
    search: "",
    sidebarVisibleCount: 10,
    sidebarOpen: true,
    zenMode: false,
    processGroupsOpen: new Set(),
    dockMode: "wide",
    compactTop: false,
    dockOpen: true,
    sheetOpen: false,
    openPopover: null,
    focusedDecisionId: null,
    lastSpotlightId: null,
    editing: new Set(),
    selectedOption: new Map(),
    selectedIntent: new Map(),
    draftNote: new Map(),
    receipts: [],
    pins: [],
    pinAnchors: new Map(),
    pinDraft: null,
    apiMode: false,
    readOnly: false,
    evidMode: "sbs",
    evidLeftSlot: null,
    activeCheckpoint: null,
    evidAttempts: new Map(),
    curtainPct: 50,
    evidScenario: null,
    evidScenarioQuery: "",
    evidScenarioCategory: "all",
    sseDirty: false,
    sseConnected: true,
    sseDisconnectedOnce: false,
    sseLastEventAt: null,
    autoRefresh: false,
    records: [],
    serverPending: new Set(),
    submitting: new Set(),
    adhocDoc: null,
    scope: { mode: "all" },
    route: null,
    scopeLocked: false,
    copyLinkActive: false,
    copyOrcheActive: false,
    toastMessage: null,
    ...overrides,
  };
}

const signals = (verdict: string, surface = "visual") => ({
  surface,
  verdict,
  packet_truncated: false,
  shell_less: false,
  visual_captures_paired: true,
  design_metrics_hard_failures: 0,
  design_metrics_advisories: 0,
  has_prototype: false,
});

const claimRow = (
  id: string,
  goalItem: string,
  dimension: string,
  goalResult: string,
  prototypeResult: string,
  severity: string,
  evidenceTier: string,
  pointer: string | null,
) => ({
  id,
  goal_item: goalItem,
  dimension,
  goal_result: goalResult,
  prototype_result: prototypeResult,
  severity,
  evidence_tier: evidenceTier,
  pointer,
});

const evidenceA: ViewEvidenceSummary = {
  verdict: "on-track",
  verificationSurface: "visual",
  verificationCadence: "async-sidecar",
  baseSha: "4e8a91c",
  baseStatus: "captured",
  checkpoints: ["CP7"],
  latestCheckpoint: "CP7",
  openMemoCount: 0,
  latestAttempt: {
    attempt_id: "attempt-a7-77",
    cp: "CP7",
    cp_sha: "a7c0ffee",
    verdict: "on-track",
    recorded_at: "2027-01-01T10:00:00Z",
  },
  scorecard: {
    attempt_id: "attempt-a7-77",
    cp: "CP7",
    cp_sha: "a7c0ffee",
    verdict: "on-track",
    recorded_at: "2027-01-01T10:00:00Z",
    score_version: VERIFICATION_SCORECARD_VERSION,
    calibration_status: "beta",
    health_pct: 96,
    limiting_dimension: "requirement_fidelity",
    dimensions: {
      goal_attainment: { status: "scored", score: 100, weight: 30 },
      requirement_fidelity: { status: "scored", score: 96, weight: 20 },
      prototype_fidelity: { status: "na", score: null, weight: 20 },
      behavior_coverage: { status: "scored", score: 98, weight: 20 },
      scope_discipline: { status: "scored", score: 100, weight: 10 },
    },
    confidence: {
      pct: 95,
      tier: "high",
      weighted_pct: 95,
      factors: [
        { name: "coverage", weight: 30, raw_pct: 100, weighted_points: 3000 },
        { name: "evidence_tier", weight: 30, raw_pct: 100, weighted_points: 3000 },
        { name: "packet_integrity", weight: 20, raw_pct: 100, weighted_points: 2000 },
        { name: "surface_parity", weight: 20, raw_pct: 75, weighted_points: 1500 },
      ],
    },
    caps: [],
    coverage: { owed: 12, reached: 12, compared: 12, pct: 100 },
    diagnostics: {
      claim_count: 3,
      missing_material_count: 0,
      blocker_mismatch_count: 0,
      has_abstained_dimension: false,
      weighted_mean_pct: 99,
      min_active_scored_dim: 96,
      sufficiency_ceiling: 100,
    },
    input: {
      claims: [
        claimRow(
          "C-001",
          "Evidence card exposes health and confidence as separate values",
          "goal_attainment",
          "match",
          "na",
          "blocker",
          "observed-runtime",
          "evidence/scorecard-readback.md#health-confidence",
        ),
        claimRow(
          "C-002",
          "Five dimensions keep their T1 weights and explicit na state",
          "requirement_fidelity",
          "match",
          "na",
          "major",
          "durable-readback",
          "evidence/dimension-map.json#weights",
        ),
        claimRow(
          "C-003",
          "The anti-dilution health rule preserves the weakest scored dimension",
          "behavior_coverage",
          "match",
          "na",
          "major",
          "observed-runtime",
          "evidence/anti-dilution-replay.md#cp4",
        ),
      ],
      coverage: { owed: 12, reached: 12, compared: 12 },
      signals: signals("on-track"),
      over_design_findings: [],
    },
    delta: { health_delta: 12, confidence_delta: 8 },
  },
};

const evidenceB: ViewEvidenceSummary = {
  verdict: "impl-drift",
  verificationSurface: "behavioral",
  verificationCadence: "async-sidecar",
  baseSha: "4e8a91c",
  baseStatus: "captured",
  checkpoints: ["CP2"],
  latestCheckpoint: "CP2",
  openMemoCount: 1,
  latestAttempt: {
    attempt_id: "attempt-b-88",
    cp: "CP2",
    cp_sha: "sha-b-222",
    verdict: "impl-drift",
    recorded_at: "2027-01-01T11:00:00Z",
  },
  scorecard: {
    attempt_id: "attempt-b-88",
    cp: "CP2",
    cp_sha: "sha-b-222",
    verdict: "impl-drift",
    recorded_at: "2027-01-01T11:00:00Z",
    score_version: VERIFICATION_SCORECARD_VERSION,
    calibration_status: "beta",
    health_pct: 0,
    limiting_dimension: "goal_attainment",
    dimensions: {
      goal_attainment: { status: "scored", score: 0, weight: 30 },
      requirement_fidelity: { status: "scored", score: 100, weight: 20 },
      prototype_fidelity: { status: "scored", score: 100, weight: 20 },
      behavior_coverage: { status: "scored", score: 100, weight: 20 },
      scope_discipline: { status: "scored", score: 100, weight: 10 },
    },
    confidence: {
      pct: 98,
      tier: "high",
      weighted_pct: 98,
      factors: [
        { name: "coverage", weight: 30, raw_pct: 100, weighted_points: 3000 },
        { name: "evidence_tier", weight: 30, raw_pct: 100, weighted_points: 3000 },
        { name: "packet_integrity", weight: 20, raw_pct: 100, weighted_points: 2000 },
        { name: "surface_parity", weight: 20, raw_pct: 90, weighted_points: 1800 },
      ],
    },
    caps: [],
    coverage: { owed: 12, reached: 12, compared: 12, pct: 100 },
    diagnostics: {
      claim_count: 5,
      missing_material_count: 0,
      blocker_mismatch_count: 1,
      has_abstained_dimension: false,
      weighted_mean_pct: 70,
      min_active_scored_dim: 0,
      sufficiency_ceiling: 100,
    },
    input: {
      claims: [
        claimRow(
          "C-101",
          "The read path must return the recorded verdict without rewriting it",
          "goal_attainment",
          "mismatch",
          "match",
          "blocker",
          "observed-runtime",
          "evidence/cp4-runtime.log#verdict-rewrite",
        ),
      ],
      coverage: { owed: 12, reached: 12, compared: 12 },
      signals: signals("impl-drift", "behavioral"),
      over_design_findings: [],
    },
    delta: { health_delta: -18, confidence_delta: 4 },
  },
};

const evidenceC: ViewEvidenceSummary = {
  verdict: "evidence-missing",
  verificationSurface: "visual",
  verificationCadence: "async-sidecar",
  baseSha: "4e8a91c",
  baseStatus: "captured",
  checkpoints: ["CP3"],
  latestCheckpoint: "CP3",
  openMemoCount: 0,
  latestAttempt: {
    attempt_id: "attempt-c-99",
    cp: "CP3",
    cp_sha: "sha-c-333",
    verdict: "evidence-missing",
    recorded_at: "2027-01-01T12:00:00Z",
  },
  scorecard: {
    attempt_id: "attempt-c-99",
    cp: "CP3",
    cp_sha: "sha-c-333",
    verdict: "evidence-missing",
    recorded_at: "2027-01-01T12:00:00Z",
    score_version: VERIFICATION_SCORECARD_VERSION,
    calibration_status: "beta",
    health_pct: 60,
    limiting_dimension: "goal_attainment",
    dimensions: {
      goal_attainment: { status: "scored", score: 100, weight: 30 },
      requirement_fidelity: { status: "abstained", score: null, weight: 20 },
      prototype_fidelity: { status: "na", score: null, weight: 20 },
      behavior_coverage: { status: "scored", score: 100, weight: 20 },
      scope_discipline: { status: "scored", score: 100, weight: 10 },
    },
    confidence: {
      pct: 59,
      tier: "low",
      weighted_pct: 78,
      factors: [
        { name: "coverage", weight: 30, raw_pct: 66, weighted_points: 1980 },
        { name: "evidence_tier", weight: 30, raw_pct: 90, weighted_points: 2700 },
        { name: "packet_integrity", weight: 20, raw_pct: 100, weighted_points: 2000 },
        { name: "surface_parity", weight: 20, raw_pct: 100, weighted_points: 2000 },
      ],
    },
    caps: [
      {
        code: "missing_claims",
        ceiling: SCORECARD_CONFIDENCE_CAPS.missing_claims,
        detail: "1 material claim(s) missing",
      },
      {
        code: "abstained_dimension",
        ceiling: SCORECARD_CONFIDENCE_CAPS.abstained_dimension,
        detail: "one or more dimensions are abstained",
      },
    ],
    coverage: { owed: 12, reached: 9, compared: 8, pct: 66 },
    diagnostics: {
      claim_count: 4,
      missing_material_count: 1,
      blocker_mismatch_count: 0,
      has_abstained_dimension: true,
      weighted_mean_pct: 100,
      min_active_scored_dim: 100,
      sufficiency_ceiling: 60,
    },
    input: {
      claims: [
        claimRow(
          "C-201",
          "Every required dimension has a durable evidence pointer",
          "goal_attainment",
          "match",
          "na",
          "blocker",
          "observed-runtime",
          "evidence/requirements-index.md",
        ),
        claimRow(
          "C-202",
          "Requirement fidelity is backed by the acceptance record",
          "requirement_fidelity",
          "missing",
          "na",
          "major",
          "missing",
          null,
        ),
        claimRow(
          "C-203",
          "Behavior checks exercise the failed and passing paths",
          "behavior_coverage",
          "match",
          "na",
          "major",
          "observed-runtime",
          "evidence/behavior-replay.md",
        ),
        claimRow(
          "C-204",
          "The evidence packet stays within the declared scope",
          "scope_discipline",
          "match",
          "na",
          "minor",
          "durable-readback",
          "evidence/packet-index.json",
        ),
      ],
      coverage: { owed: 12, reached: 9, compared: 8 },
      signals: signals("evidence-missing"),
      over_design_findings: [],
    },
    delta: { health_delta: -6, confidence_delta: -21 },
  },
};

const evidenceD: ViewEvidenceSummary = {
  verdict: "on-track",
  verificationSurface: "visual",
  verificationCadence: "async-sidecar",
  baseSha: "9b17c4a2",
  baseStatus: "captured",
  checkpoints: ["CP1"],
  latestCheckpoint: "CP1",
  openMemoCount: 0,
  latestAttempt: {
    attempt_id: "attempt-legacy-12",
    cp: "CP1",
    cp_sha: "9b17c4a20",
    verdict: "on-track",
    recorded_at: "2026-12-01T00:00:00Z",
  },
  scorecard: null,
};

const packetA: PacketItem = {
  root: "evidence",
  bundleId: "evidence:ev-scorecard",
  title: "Verification Scorecard",
  relPath: "ev-scorecard",
  pendingCount: 0,
  approvedCount: 0,
  changesRequestedCount: 0,
  evidence: evidenceA,
  files: [
    { relPath: "ev-scorecard/digest.md", kind: "markdown" },
    { relPath: "ev-scorecard/prototype/proto-001/captures/desktop-en.png", kind: "image" },
    { relPath: "ev-scorecard/cp-7/att-001/captures/desktop-en.png", kind: "image" },
  ],
};

const packetD: PacketItem = {
  root: "evidence",
  bundleId: "evidence:ev-legacy",
  title: "Legacy Evidence",
  relPath: "ev-legacy",
  pendingCount: 0,
  approvedCount: 0,
  changesRequestedCount: 0,
  evidence: evidenceD,
  files: [{ relPath: "ev-legacy/digest.md", kind: "markdown" }],
};

const cardA = renderEvidenceScorecardHtml(evidenceA, "en");
const cardB = renderEvidenceScorecardHtml(evidenceB, "en");
const cardC = renderEvidenceScorecardHtml(evidenceC, "en");
const cardD = renderEvidenceScorecardHtml(evidenceD, "en");

function statusBlocks(html: string): Array<{ tone: string; text: string }> {
  const blocks: Array<{ tone: string; text: string }> = [];
  const openRe = /<span[^>]*class="[^"]*\bstatus\b[^"]*"[^>]*>/g;
  let match: RegExpExecArray | null;
  while ((match = openRe.exec(html)) !== null) {
    const openEnd = match.index + match[0].length;
    let depth = 1;
    let end = html.length;
    let textEnd = html.length;
    const tagRe = /<\/?span\b[^>]*>/g;
    let tag: RegExpExecArray | null;
    while ((tag = tagRe.exec(html)) !== null) {
      if (tag.index < openEnd) continue;
      if (tag[0].startsWith("</")) depth -= 1;
      else depth += 1;
      if (depth === 0) {
        end = tag.index + tag[0].length;
        textEnd = tag.index;
        break;
      }
    }
    const tone = /\btone-(success|warning|danger|neutral|purple)\b/.exec(match[0])?.[1] ?? "neutral";
    const text = html
      .slice(openEnd, textEnd)
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    blocks.push({ tone, text });
    openRe.lastIndex = end;
  }
  return blocks;
}

function hasStatus(html: string, label: string, tone: string): boolean {
  return statusBlocks(html).some((block) => block.text.includes(label) && block.tone === tone);
}

function summaryOf(html: string): string {
  const match = /class="[^"]*\b(?:scorecard-summary|score-summary)\b[^"]*"/.exec(html);
  if (!match) throw new Error("missing scorecard summary");
  const start = html.lastIndexOf("<", match.index);
  const rest = html.slice(start);
  const ends = ["data-dimension=", "scorecard-disclosure", "Override Invariant", "scorecard-absence"]
    .map((marker) => rest.indexOf(marker))
    .filter((index) => index > 0);
  const end = ends.length > 0 ? Math.min(...ends) : rest.length;
  return rest.slice(0, end);
}

function dimensionRow(html: string, key: string): string {
  const marker = `data-dimension="${key}"`;
  const start = html.indexOf(marker);
  if (start < 0) throw new Error(`missing dimension row ${key}`);
  const tagStart = html.lastIndexOf("<", start);
  const rest = html.slice(start + marker.length);
  const candidates = [rest.indexOf('data-dimension="'), rest.indexOf("</section>")].filter(
    (index) => index >= 0,
  );
  const end = candidates.length > 0 ? Math.min(...candidates) : rest.length;
  return html.slice(tagStart, start + marker.length + end);
}

function toneNear(html: string, needle: RegExp): string {
  const match = needle.exec(html);
  if (!match || match.index === undefined) throw new Error(`missing ${needle}`);
  const before = html.slice(Math.max(0, match.index - 420), match.index);
  const tones = [...before.matchAll(/\b(?:is|tone)-(success|warning|danger|neutral|purple)\b/g)];
  if (tones.length === 0) throw new Error(`missing tone before ${needle}`);
  return tones[tones.length - 1]![1]!;
}

function healthNeedle(value: number): RegExp {
  return new RegExp(`(?:>|\\s)${value}[\\s\\S]{0,60}?\\/\\s*100`);
}

describe("renderEvidenceScorecardHtml state A (clean on-track)", () => {
  test("renders scored card root, dynamic header meta, summary metrics and delta", () => {
    expect(cardA).toMatch(/<section[^>]*\bscorecard-card\b/);
    expect(cardA).toContain('data-scorecard-state="scored"');
    expect(cardA).toMatch(/<section[^>]*aria-label="[^"]+"/);
    expect(cardA).not.toContain("attempt-v3");
    expect(cardA).not.toContain("e2e6ec1d1");

    expect(cardA).toContain("attempt-a7-77");
    expect(cardA).toContain("CP7");
    expect(cardA).toContain("a7c0ffee");
    expect(hasStatus(cardA, "on-track", "success")).toBe(true);

    const summary = summaryOf(cardA);
    expect(summary).toMatch(/health/i);
    expect(summary).toMatch(/confidence/i);
    expect(summary).toMatch(/limiting/i);
    expect(summary).toMatch(/coverage/i);
    expect(summary).toMatch(healthNeedle(95));
    expect(summary).toMatch(/96[\s\S]{0,60}?\/\s*100/);
    expect(summary).toContain("+12");
    expect(summary).toContain("+8");
    expect(summary).toMatch(/prior scored/i);
    expect(summary).toContain("requirement_fidelity");
    expect(summary).toMatch(/lowest scored[^<]{0,40}96/i);
    expect(summary).toMatch(/100\s*%/);
    expect(summary).toMatch(/owed\s*12[\s\S]{0,60}reached\s*12[\s\S]{0,60}compared\s*12/i);
    expect(hasStatus(summary, "high", "success")).toBe(true);
  });

  test("renders five weighted dimensions with explicit na state and limiting highlight", () => {
    for (const [key, weight] of [
      ["goal_attainment", 30],
      ["requirement_fidelity", 20],
      ["prototype_fidelity", 20],
      ["behavior_coverage", 20],
      ["scope_discipline", 10],
    ] as const) {
      const row = dimensionRow(cardA, key);
      expect(row).toContain(`data-dimension="${key}"`);
      expect(row).toMatch(new RegExp(`weight\\s*${weight}\\b`));
    }

    const limiting = dimensionRow(cardA, "requirement_fidelity");
    expect(limiting).toContain('data-status="scored"');
    expect(limiting).toMatch(/width\s*:\s*96%/);
    expect(limiting).toContain("96");
    expect(limiting).toMatch(/limiting/i);
    expect(limiting).toContain('role="img"');
    expect(limiting).toMatch(/aria-label="[^"]*requirement_fidelity[^"]*"/);
    expect(hasStatus(limiting, "scored", "danger")).toBe(true);

    const na = dimensionRow(cardA, "prototype_fidelity");
    expect(na).toContain('data-status="na"');
    expect(na).toContain("is-na");
    expect(na).not.toContain("scorecard-fill");
    expect(na).not.toMatch(/width\s*:/);
    expect(na).not.toMatch(/>\s*0\s*</);
    expect(na).toMatch(/>\s*na\s*</);
    expect(hasStatus(na, "na", "neutral")).toBe(true);

    const healthy = dimensionRow(cardA, "goal_attainment");
    expect(healthy).toContain('data-status="scored"');
    expect(healthy).toMatch(/width\s*:\s*100%/);
    expect(hasStatus(healthy, "scored", "success")).toBe(true);
  });

  test("renders beta calibration chip, empty caps, claims table and disclosure details", () => {
    expect(cardA).toMatch(/beta\s*\/\s*uncalibrated/i);
    expect(cardA).toMatch(/caps[\s\S]{0,260}\bnone\b/i);

    expect(cardA).toMatch(/Claim Rows/i);
    expect(cardA).toMatch(/Evidence pointers/i);
    expect(cardA).toMatch(/Coverage/i);
    expect(cardA).toMatch(/Diagnostics/i);
    expect((cardA.match(/<details\b/g) ?? []).length).toBeGreaterThanOrEqual(4);

    expect((cardA.match(/<th\b/g) ?? []).length).toBeGreaterThanOrEqual(8);
    for (const column of [
      /claim\s*id/i,
      /goal_item/,
      /dimension/,
      /goal_result/,
      /prototype_result/,
      /severity/,
      /evidence_tier/,
      /pointer/,
    ]) {
      expect(cardA).toMatch(column);
    }
    expect(cardA).toContain("C-001");
    expect(cardA).toContain("C-002");
    expect(cardA).toContain("C-003");
    expect(cardA).toContain("evidence/dimension-map.json#weights");
    expect(cardA).toMatch(/<table class="scorecard-table">\s*<colgroup>/);
    const claimColumns = [...cardA.matchAll(/<col class="([^"]+)">/g)].map((match) => match[1]);
    expect(claimColumns).toEqual([
      "claim-id",
      "claim-goal",
      "claim-dimension",
      "claim-result",
      "claim-result",
      "claim-severity",
      "claim-tier",
      "claim-pointer",
    ]);

    expect(cardA).toContain("score_version");
    expect(cardA).toContain(VERIFICATION_SCORECARD_VERSION);
    expect(cardA).toContain("calibration_status");
    expect(cardA).toMatch(/weighted_mean_pct[\s\S]{0,120}?99/);
    expect(cardA).toMatch(/min_active_scored_dim[\s\S]{0,120}?96/);
    expect(cardA).toMatch(/sufficiency_ceiling[\s\S]{0,120}?100/);
    expect(cardA).toMatch(/blocker_mismatch_count[\s\S]{0,120}?0/);
    expect(cardA).toMatch(/missing_material_count[\s\S]{0,120}?0/);
    expect(cardA).toMatch(/has_abstained_dimension[\s\S]{0,120}?false/);
    expect(cardA).toMatch(/confidence\.weighted_pct[\s\S]{0,120}?95/);
  });

  test("scores each evidence tier with its declared tone in the claim rows", () => {
    const tiers = ["observed-runtime", "durable-readback", "visual-paired", "static-only", "missing"];
    const seed = evidenceA.scorecard!;
    const card = renderEvidenceScorecardHtml(
      {
        ...evidenceA,
        scorecard: {
          ...seed,
          input: {
            ...seed.input,
            claims: tiers.map((evidence_tier, index) => ({
              ...seed.input.claims[0]!,
              id: `C-${index + 1}`,
              evidence_tier,
            })),
          },
        },
      },
      "en",
    );
    expect(hasStatus(card, "observed-runtime", "success")).toBe(true);
    expect(hasStatus(card, "durable-readback", "purple")).toBe(true);
    expect(hasStatus(card, "visual-paired", "success")).toBe(true);
    expect(hasStatus(card, "static-only", "warning")).toBe(true);
    expect(hasStatus(card, "missing", "warning")).toBe(true);
  });
});

describe("renderEvidenceScorecardHtml state B (impl-drift override invariant)", () => {
  test("shows health 0 rather than weighted mean 70 and the Override Invariant alert", () => {
    expect(cardB).toContain('data-scorecard-state="scored"');
    expect(hasStatus(cardB, "impl-drift", "danger")).toBe(true);
    expect(cardB).toContain("attempt-b-88");
    expect(cardB).toContain("CP2");
    expect(cardB).toContain("sha-b-222");
    expect(cardB).not.toContain("attempt-a7-77");

    const summary = summaryOf(cardB);
    expect(summary).toMatch(healthNeedle(0));
    expect(toneNear(summary, healthNeedle(0))).toBe("danger");
    expect(summary).not.toContain("70");
    expect(summary).toContain("goal_attainment");
    expect(summary).toContain("-18");
    expect(summary).toContain("+4");
    expect(hasStatus(summary, "high", "success")).toBe(true);
    expect(cardB).toMatch(/weighted_mean_pct[\s\S]{0,120}?70/);

    expect(cardB).toMatch(/Override Invariant/i);
    expect(cardB).toMatch(/blocker[\s_-]?mismatch/i);
    expect(cardB).not.toMatch(/auto[- ]?(?:pass|approve|merge)/i);

    const zeroRow = dimensionRow(cardB, "goal_attainment");
    expect(zeroRow).toContain('data-status="scored"');
    expect(zeroRow).toMatch(/width\s*:\s*0%/);
    expect(zeroRow).toMatch(/>\s*0\s*</);
    expect(hasStatus(zeroRow, "scored", "danger")).toBe(true);

    const healthyRow = dimensionRow(cardB, "requirement_fidelity");
    expect(healthyRow).toMatch(/width\s*:\s*100%/);
    expect(hasStatus(healthyRow, "scored", "success")).toBe(true);
  });
});

describe("renderEvidenceScorecardHtml state C (evidence-missing and abstained)", () => {
  test("shows abstained dimension as a dash without zero fill and keeps caps, ceiling and coverage basis", () => {
    expect(cardC).toContain('data-scorecard-state="scored"');
    expect(hasStatus(cardC, "evidence-missing", "warning")).toBe(true);
    expect(cardC).toContain("attempt-c-99");
    expect(cardC).toContain("CP3");
    expect(cardC).toContain("sha-c-333");

    const summary = summaryOf(cardC);
    expect(summary).toMatch(healthNeedle(60));
    expect(toneNear(summary, healthNeedle(60))).toBe("warning");
    expect(summary).toMatch(/ceiling[\s\S]{0,60}?60/i);
    expect(summary).toMatch(healthNeedle(59));
    expect(hasStatus(summary, "low", "warning")).toBe(true);
    expect(summary).toMatch(/66\s*%/);
    expect(summary).toMatch(/owed\s*12[\s\S]{0,60}reached\s*9[\s\S]{0,60}compared\s*8/i);

    expect(cardC).toMatch(/Override Invariant/i);
    expect(cardC).not.toMatch(/auto[- ]?(?:pass|approve|merge)/i);

    const abstained = dimensionRow(cardC, "requirement_fidelity");
    expect(abstained).toContain('data-status="abstained"');
    expect(abstained).toContain("is-abstained");
    expect(abstained).toContain("\u2014");
    expect(abstained).not.toContain("scorecard-fill");
    expect(abstained).not.toMatch(/width\s*:/);
    expect(abstained).not.toMatch(/>\s*0\s*</);
    expect(hasStatus(abstained, "abstained", "warning")).toBe(true);

    const na = dimensionRow(cardC, "prototype_fidelity");
    expect(na).toContain('data-status="na"');
    expect(na).toContain("is-na");
    expect(na).not.toContain("scorecard-fill");
    expect(na).not.toMatch(/width\s*:/);
    expect(na).not.toMatch(/>\s*0\s*</);
    expect(hasStatus(na, "na", "neutral")).toBe(true);

    expect(cardC).toContain(
      `cap: missing_claims \u00b7 confidence \u00b7 ceiling ${SCORECARD_CONFIDENCE_CAPS.missing_claims}`,
    );
    expect(cardC).toContain(
      `cap: abstained_dimension \u00b7 confidence \u00b7 ceiling ${SCORECARD_CONFIDENCE_CAPS.abstained_dimension}`,
    );
    expect(cardC).toContain('title="1 material claim(s) missing"');
    expect(cardC).toContain('title="one or more dimensions are abstained"');

    expect(cardC).toContain("min(reached, compared) / owed");
    expect(cardC).toMatch(/8\s*\/\s*12[\s\S]{0,40}compared/i);
    expect(cardC).toMatch(/gap/i);
    expect(cardC).toMatch(/sufficiency_ceiling[\s\S]{0,120}?60/);
    expect(cardC).toMatch(/has_abstained_dimension[\s\S]{0,120}?true/);
    expect(cardC).not.toContain("null");
    expect(cardC).not.toContain("undefined");
  });
});

describe("renderEvidenceScorecardHtml state D (legacy absence)", () => {
  test("renders the absence block with latestAttempt meta and no fabricated scores", () => {
    expect(cardD).toContain('data-scorecard-state="absent"');
    expect(cardD).not.toContain('data-scorecard-state="scored"');
    expect(cardD).toMatch(/<section[^>]*\bscorecard-card\b/);
    expect(hasStatus(cardD, "on-track", "success")).toBe(true);

    expect(cardD).toMatch(/no scorecard/i);
    expect(cardD).toMatch(/unscored history/i);
    expect(cardD).toContain("attempt-legacy-12");
    expect(cardD).toContain("CP1");
    expect(cardD).toContain("9b17c4a20");

    expect(cardD).toContain("mstar verify status --run");
    expect(cardD).toContain("mstar verify record --run");
    expect(cardD).toContain("--scorecard-file");

    expect(cardD).not.toContain("data-dimension=");
    expect(cardD).not.toContain("scorecard-fill");
    expect(cardD).not.toContain("scorecard-summary");
    expect(cardD).not.toContain("score-summary");
    expect(cardD).not.toContain("width:");
    expect(cardD).not.toContain("%");
    expect(cardD).not.toMatch(/>\s*0\s*</);
    expect(cardD).not.toContain("scorecard-disclosure");
    expect(cardD).not.toContain("<summary");
  });

  test("renders no delta marker when a scored attempt has no prior scored attempt", () => {
    const card = renderEvidenceScorecardHtml(
      {
        ...evidenceA,
        scorecard: { ...evidenceA.scorecard!, delta: null },
      },
      "en",
    );
    expect(card).not.toContain("+12");
    expect(card).not.toContain("+8");
    expect(card).not.toMatch(/delta-(?:positive|negative)/);
  });
});

describe("renderEvidenceCompareHtml scorecard integration", () => {
  test("appends the scorecard card after the existing evidence bar on every representation path", () => {
    const compareA = renderEvidenceCompareHtml(packetA, makeAppState({ locale: "en" }));
    expect(compareA).toContain('data-scorecard-state="scored"');
    expect(compareA).toContain("scorecard-card");
    expect(compareA).toContain("attempt-a7-77");
    expect(compareA).toContain("a7c0ffee");
    expect(compareA).toContain("4e8a91c");
    expect(compareA).toContain("evid-panel");
    expect(compareA).toContain("ev-card-head");

    const compareD = renderEvidenceCompareHtml(packetD, makeAppState({ locale: "en" }));
    expect(compareD).toContain('data-scorecard-state="absent"');
    expect(compareD).toMatch(/no scorecard/i);
    expect(compareD).toContain("9b17c4a2");
    expect(compareD).toContain("attempt-legacy-12");
    expect(compareD).toContain("ev-card-head");

    const compareZh = renderEvidenceCompareHtml(packetA, makeAppState({ locale: "zh" }));
    expect(compareZh).toContain('data-scorecard-state="scored"');
    expect(compareZh).toMatch(/[\u4e00-\u9fff]/);
    expect(compareZh).toContain("attempt-a7-77");
  });
});

describe("scorecard localization and offline output", () => {
  test("keeps zh and en scorecard dictionary keys in parity", () => {
    const keysFor = (locale: "zh" | "en"): string[] =>
      Object.keys(dictionaries[locale])
        .filter((key) => key.startsWith("scorecard"))
        .sort();
    expect(keysFor("zh").length).toBeGreaterThan(0);
    expect(keysFor("zh")).toEqual(keysFor("en"));
  });

  test("renders localized chrome in zh and en while enum identifiers stay English", () => {
    const zhCard = renderEvidenceScorecardHtml(evidenceA, "zh");
    expect(cardA).toContain("Verification evidence");
    expect(zhCard).toContain("验收证据");
    expect(cardA).not.toMatch(/[\u4e00-\u9fff]/);
    expect(zhCard).toMatch(/[\u4e00-\u9fff]/);
    expect(zhCard).not.toBe(cardA);

    for (const identifier of [
      "on-track",
      "goal_attainment",
      "requirement_fidelity",
      "prototype_fidelity",
      "behavior_coverage",
      "scope_discipline",
      "high",
    ]) {
      expect(cardA).toContain(identifier);
      expect(zhCard).toContain(identifier);
    }
    expect(cardA).toMatch(/>\s*na\s*</);
    expect(zhCard).toMatch(/>\s*na\s*</);

    expect(cardA).toMatch(/health/i);
    expect(cardA).toMatch(/confidence/i);
    expect(cardA).toMatch(/limiting/i);
    expect(cardA).toMatch(/coverage/i);
    expect(cardA).toMatch(/dimensions/i);

    const zhAbsent = renderEvidenceScorecardHtml(evidenceD, "zh");
    expect(zhAbsent).toMatch(/[\u4e00-\u9fff]/);
    expect(zhAbsent).not.toBe(cardD);
    expect(zhAbsent).toContain('data-scorecard-state="absent"');
  });

  test("never emits remote URLs for any state, locale or compare representation", () => {
    for (const evidence of [evidenceA, evidenceB, evidenceC, evidenceD]) {
      for (const locale of ["en", "zh"] as const) {
        expect(renderEvidenceScorecardHtml(evidence, locale)).not.toMatch(/https?:\/\//i);
      }
    }
    for (const packet of [packetA, packetD]) {
      for (const locale of ["en", "zh"] as const) {
        expect(renderEvidenceCompareHtml(packet, makeAppState({ locale }))).not.toMatch(
          /https?:\/\//i,
        );
      }
    }
  });
});
