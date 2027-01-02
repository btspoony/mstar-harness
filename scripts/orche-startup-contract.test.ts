/**
 * see skills/orche/SKILL.md § References — the `orche` pack's host-page selection:
 * a unit selects exactly one host page, and the shipped pages are exactly the ones
 * the card routes to. This is shipped-asset evidence, not model routing or live-host behavior.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test } from "bun:test";

const ROOT = resolve(import.meta.dir, "..");
const CARD_REL = "skills/orche/SKILL.md";
const REF_DIR_REL = "skills/orche/references";
const readDoc = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

type Row = { condition: string; page: string };

/** Rows of the card's `## References` table — the host signal an agent keys on.
 *  see skills/orche/SKILL.md */
function referenceRows(card: string): Row[] {
  const rows: Row[] = [];
  for (const line of card.split("\n")) {
    if (!line.startsWith("|") || !line.includes("references/")) continue;
    const cells = line.split("|").map((cell) => cell.trim());
    rows.push({ condition: cells[1] ?? "", page: cells[2] ?? "" });
  }
  return rows;
}

const rows = referenceRows(readFileSync(join(ROOT, CARD_REL), "utf8"));
const shipped = readdirSync(join(ROOT, REF_DIR_REL))
  .filter((name) => name.endsWith(".md"))
  .sort();

describe("orche pack selection", () => {
  test("every routed page ships and every shipped page is routed", () => {
    expect(rows.length).toBeGreaterThan(0);
    const routed = rows
      .map((row) => {
        expect(row.page).toMatch(/^`references\/[a-z0-9-]+\.md`$/);
        return row.page.replaceAll("`", "").replace("references/", "");
      })
      .sort();
    expect(routed).toEqual(shipped);
  });

  test("every host signal routes to the single channel contract and is claimed once", () => {
    const hostRows = rows.filter((row) => row.condition.includes("`host-"));
    expect(hostRows).toHaveLength(1);
    const found = hostRows[0]!.condition.match(/`host-[a-z0-9-]+`/g) ?? [];
    expect(found.sort()).toEqual(["`host-herdr`", "`host-herdr-core`", "`host-orca`", "`host-rex`", "`host-tern`", "`host-tmux`"].sort());
    expect(hostRows[0]!.page).toBe("`references/channel.md`");
  });

  test("non-host rows route only the report, wish-handoff, dispatch, anchor and carriers closure tokens", () => {
    const nonHost = rows.filter((row) => !row.condition.includes("`host-"));
    expect(nonHost.map((row) => row.page).sort()).toEqual([
      "`references/anchor-prepare.md`",
      "`references/carriers.md`",
      "`references/dispatch.md`",
      "`references/report.md`",
      "`references/wish-handoff.md`",
    ]);
    expect(nonHost.find((row) => row.page === "`references/report.md`")?.condition).toContain("`report`");
    expect(nonHost.find((row) => row.page === "`references/wish-handoff.md`")?.condition).toContain("`wish`");
    expect(nonHost.find((row) => row.page === "`references/dispatch.md`")?.condition).toContain("`dispatch`");
    expect(nonHost.find((row) => row.page === "`references/anchor-prepare.md`")?.condition).toContain("`anchor`");
    expect(nonHost.find((row) => row.page === "`references/carriers.md`")?.condition).toContain("`carriers`");
  });
});

describe("Layer 0 thin-entry contract", () => {
  const orcheCard = readDoc(CARD_REL);
  const mgrCard = readDoc("skills/mgr/SKILL.md");

  test("orche is a thin entry: no Closure line, no standalone marker, no delivery core cold load, bytes <= 3376", () => {
    expect(statSync(join(ROOT, CARD_REL)).size).toBeLessThanOrEqual(3376);
    expect(orcheCard).not.toContain("Closure:");
    expect(orcheCard).not.toMatch(/standalone task pack/i);
    expect(orcheCard).not.toContain("mstar-harness-core");
    expect(orcheCard).not.toMatch(/\bskill=orche\b/);
  });

  test("orche Entry and Load Order declare the unified Layer 0 thin-entry closure", () => {
    expect(orcheCard).toMatch(/## Entry[\s\S]*?- Mode: `orchestration`; View: `none`/);
    expect(orcheCard).toMatch(/- Boot: cold start loads only `skills\/orche\/SKILL\.md`/);
    expect(orcheCard).not.toMatch(/- Boot:[^\n]*mstar-harness-core/);
    expect(orcheCard).toMatch(
      /## Load Order[\s\S]*On demand: `references\/\{channel,carriers,report,wish-handoff,dispatch,anchor-prepare\}\.md`/,
    );
    expect(orcheCard).toMatch(/`mstar-dispatch-gates`/);
    expect(orcheCard).toMatch(/`mstar-collaboration`/);
    expect(orcheCard).toMatch(/`mstar-prepare`/);
    expect(orcheCard).toMatch(/`mstar-delivery` only for PR sign-off verification/);
  });

  test("mgr cold start loads only its entry card; dispatch gates and workload refs on demand", () => {
    expect(statSync(join(ROOT, "skills/mgr/SKILL.md")).size).toBeLessThanOrEqual(4351);
    expect(mgrCard).not.toContain("mstar-harness-core");
    expect(mgrCard).toMatch(/- Boot: cold start loads only `skills\/mgr\/SKILL\.md`/);
    expect(mgrCard).not.toMatch(/- Boot:[^\n]*mstar-dispatch-gates/);
    expect(mgrCard).toMatch(/## Load Order[\s\S]*Load on demand:[^\n]*`mstar-dispatch-gates`/);
  });
});

// see skills/orche/references/anchor-prepare.md, skills/mstar-prepare/SKILL.md,
// skills/mgr/SKILL.md, skills/mstar-dispatch-gates/SKILL.md
describe("orche anchor-prepare and bounded prototyper contract", () => {
  const orcheCard = readDoc("skills/orche/SKILL.md");
  const anchorPrepare = readDoc("skills/orche/references/anchor-prepare.md");
  const wishHandoff = readDoc("skills/orche/references/wish-handoff.md");
  const dispatch = readDoc("skills/orche/references/dispatch.md");
  const mgrSkill = readDoc("skills/mgr/SKILL.md");
  const dispatchGates = readDoc("skills/mstar-dispatch-gates/SKILL.md");
  const prepareSkill = readDoc("skills/mstar-prepare/SKILL.md");

  test("mstar-prepare declares Layer 3 lifecycle independence and splits upstream anchor from plan lock", () => {
    expect(prepareSkill).toContain("Lifecycle-independent (Layer 3 pure domain method)");
    expect(prepareSkill).toMatch(/Upstream Anchor Framing/i);
    expect(prepareSkill).toMatch(/Downstream Plan-Lock Binding/i);
    expect(prepareSkill).toContain("{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}");
  });

  test("mstar-prepare and mstar-verification cover standalone Direct Contract triggers", () => {
    const prepareDescription = /^description:\s*"([^"]+)"/m.exec(prepareSkill)?.[1] ?? "";
    const verificationSkill = readDoc("skills/mstar-verification/SKILL.md");
    expect(prepareDescription).not.toMatch(/Excludes direct units/i);
    expect(prepareDescription).toMatch(/non-trivial feature, change or fix/i);
    expect(prepareDescription).toMatch(/standalone core Direct Contract/i);
    expect(prepareSkill).toMatch(/Later comments refine scope but never silently drop/i);
    expect(verificationSkill).toMatch(/after implementing a non-trivial change, before commit or PR/i);
    expect(verificationSkill).toMatch(/Model locking never skips the verifier/i);
  });

  test("anchor-prepare defines adaptive 3-stage flow, heuristic trigger, dual orchestration and revision loop", () => {
    expect(orcheCard).toContain("references/anchor-prepare.md");
    expect(orcheCard).toMatch(/wish -> \[anchor\/prototype\] -> handoff/);
    expect(anchorPrepare).toMatch(/wish -> \[anchor\/prototype\] -> handoff/);
    expect(anchorPrepare).toMatch(/prototyper/i);
    expect(anchorPrepare).toMatch(/mstar roles direct --request-kind prototype --mode writable/);
    expect(anchorPrepare).toMatch(/\{NOTES_DIR\}\/YYYY-MM-DD\/<slug>\/prototypes\//);
    expect(anchorPrepare).toMatch(/Pure docs, narrow fixes, or internal refactors/i);
    expect(anchorPrepare).toMatch(/blind `verifier` pre-check/i);
    expect(anchorPrepare).toMatch(/p1 -> p2 -> confirmed pN/);
    expect(anchorPrepare).toMatch(/r1->r2/);
  });

  test("wish-handoff and dispatch forward confirmed Anchor Bundle pointers", () => {
    for (const doc of [wishHandoff, dispatch]) {
      expect(doc).toContain("anchor_dir");
      expect(doc).toContain("goal_contract_path");
      expect(doc).toContain("prototype_path");
    }
    expect(wishHandoff).toContain("references/anchor-prepare.md");
    expect(dispatch).toContain("references/anchor-prepare.md");
  });

  test("Layer 0 dispatch-gates and mgr preserve zero product/store writes while enabling bounded prototype orchestration", () => {
    const orcheRow = dispatchGates
      .split("\n")
      .find((line) => line.startsWith("| `orche` |"));
    const mgrRow = dispatchGates
      .split("\n")
      .find((line) => line.startsWith("| `mgr` |"));
    expect(orcheRow).toBeDefined();
    expect(mgrRow).toBeDefined();
    const orcheCells = (orcheRow ?? "").split("|").map((cell) => cell.trim());
    expect(orcheCells[2]).toMatch(/bounded `drt` `prototyper`/i);
    expect(orcheCells[2]).toMatch(/gitignored `\{NOTES_DIR\}\/YYYY-MM-DD\/<slug>\/prototypes\/`/);
    expect(orcheCells.slice(3, 7)).toEqual([
      "no",
      "no",
      "yes (repo-scoped only: owner instruction/confirmed steering/portfolio triage)",
      "no",
    ]);
    expect(mgrRow).toMatch(/multi-screen prototype \+ blind `verifier` pre-check/i);
    expect(mgrSkill).toMatch(/Multi-screen prototype pre-check/i);
    expect(mgrSkill).toMatch(/gitignored `\{NOTES_DIR\}\/YYYY-MM-DD\/<slug>\/prototypes\/`/);
  });
});

/** Section body starting at `## <heading>` and ending before the next `## ` heading.
 *  see skills/mstar-delivery/references/pr-delivery.md */
function markdownSection(doc: string, heading: string): string {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const startMatch = new RegExp(`^${escaped}\\b[^\\n]*$`, "m").exec(doc);
  expect(startMatch, `missing section heading ${heading}`).not.toBeNull();
  const start = startMatch!.index;
  const headingLineEnd = doc.indexOf("\n", start);
  if (headingLineEnd === -1) return doc.slice(start);
  const rest = doc.slice(headingLineEnd + 1);
  const nextHeading = /^## /m.exec(rest);
  return nextHeading === null
    ? doc.slice(start)
    : doc.slice(start, headingLineEnd + 1 + nextHeading.index);
}

// see skills/orche/SKILL.md, skills/orche/references/wish-handoff.md, skills/mstar-dispatch-gates/SKILL.md,
// skills/mstar-harness-core/references/entry-contract.md, skills/mstar-delivery/references/pr-delivery.md, AGENTS.md
describe("orche opt-in Owner-delegated PR Merge Sign-Off contract", () => {
  const orcheCard = readDoc("skills/orche/SKILL.md");
  const wishHandoff = readDoc("skills/orche/references/wish-handoff.md");
  const dispatchGates = readDoc("skills/mstar-dispatch-gates/SKILL.md");
  const entryContract = readDoc("skills/mstar-harness-core/references/entry-contract.md");
  const prDelivery = readDoc("skills/mstar-delivery/references/pr-delivery.md");
  const agentsMd = readDoc("AGENTS.md");

  test("orche defaults to no PR merge sign-off and requires explicit opt-in Owner delegation at startup", () => {
    expect(orcheCard).toMatch(/\bdenied by default\b/i);
    expect(orcheCard).toMatch(/\bask\b[^\n]*Owner[^\n]*delegate[^\n]*PR Merge/i);
    expect(orcheCard).toMatch(/\bnever\b[^\n]*silent\b/i);
    expect(orcheCard).toMatch(/\bexact PR\b[^\n]*\bhead SHA\b/i);
    expect(orcheCard).toMatch(/\bmstar pr merge-gate\b/);
    expect(orcheCard).toMatch(/\bNever\b[^\n]*plan\/execution rows[^\n]*Done/i);
    expect(orcheCard).toMatch(/\bNever\b[^\n]*Done, or merge\b/i);

    expect(wishHandoff).toMatch(/\bdefault\b[^\n]*denies[^\n]*PR merge sign-off/i);
    expect(wishHandoff).toMatch(/\bask\b[^\n]*Owner[^\n]*delegate[^\n]*PR Merge/i);
    expect(wishHandoff).toContain("pr_merge_signoff_delegated: owner-opted-in");
    expect(wishHandoff).toMatch(/\bexact PR\b[^\n]*\bhead SHA\b/i);
    expect(wishHandoff).toMatch(/\bmstar pr merge-gate\b/);
    expect(wishHandoff).toMatch(/\bno\b[^\n]*run-ledger writes[^\n]*Done[^\n]*`git merge`\/`gh pr merge`/i);
  });

  test("dispatch-gates, entry-contract, pr-delivery and AGENTS.md align on opt-in delegation and deterministic gates", () => {
    const orcheRow = dispatchGates
      .split("\n")
      .find((line) => line.startsWith("| `orche` |"));
    expect(orcheRow).toBeDefined();
    const cells = (orcheRow ?? "").split("|").map((cell) => cell.trim());
    expect(cells.slice(3, 7)).toEqual([
      "no",
      "no",
      "yes (repo-scoped only: owner instruction/confirmed steering/portfolio triage)",
      "no",
    ]);
    expect(cells[7]).toMatch(/Done no; merge execution no/i);
    expect(cells[7]).toMatch(/denied by default/i);
    expect(cells[7]).toMatch(/opt-in Owner delegation/i);
    expect(cells[7]).toMatch(/exact PR \+ head SHA/i);
    expect(cells[7]).toMatch(/all merge gates passing/i);

    expect(entryContract).toMatch(/opt-in Owner-delegated PR Merge Sign-Off/i);
    expect(entryContract).toMatch(/\bnever\b[^\n]*run rows[^\n]*merges[^\n]*Done/i);

    const mergeAuthSection = markdownSection(prDelivery, "## Merge authorization");
    const headRecSection = markdownSection(prDelivery, "## Head reconciliation before merge");
    expect(mergeAuthSection).not.toContain("## Head reconciliation before merge");
    expect(headRecSection).not.toContain("## Who performs the merge");
    expect(mergeAuthSection).toMatch(/opt-in[^\n]*`orche` PR Merge Sign-Off/i);
    expect(mergeAuthSection).toMatch(/PR[^\n]*head SHA/i);
    expect(headRecSection).toMatch(/opt-in[^\n]*`orche` PR Merge Sign-Off/i);
    expect(headRecSection).toMatch(/head SHA/i);

    const prMergeSection = markdownSection(agentsMd, "## Pull request review and merge");
    expect(prMergeSection).toMatch(/opt-in Owner-delegated PR Merge Sign-Off/i);
    expect(prMergeSection).toMatch(/\bdenied by default\b/i);
    expect(prMergeSection).toMatch(/\bexact PR\b[^\n]*\bhead SHA\b/i);
    expect(prMergeSection).toMatch(/\bnever bypasses\b[^\n]*`mstar pr merge-gate`/i);
  });

  test("bot-bar and unresolved-thread waivers remain strictly human-Owner-only and are never delegated to orche", () => {
    expect(orcheCard).toMatch(/human-Owner[^\n]*waivers/i);
    expect(orcheCard).toMatch(/`orche`\s+never waives[^\n]*threads[^\n]*bot/i);

    expect(wishHandoff).toMatch(/human-Owner[^\n]*waivers/i);
    expect(wishHandoff).toMatch(/`orche`\s+never waives[^\n]*threads[^\n]*bot/i);

    const unresolvedGateSection = markdownSection(prDelivery, "## Unresolved conversation gate");
    expect(unresolvedGateSection).not.toContain("## Head reconciliation before merge");
    expect(unresolvedGateSection).toMatch(/\u4eba\u7c7b owner \u672c\u4eba[^\n]*waive/i);
    expect(unresolvedGateSection).toMatch(/`orche`[^\n]*\u4e0d\u5f97[^\n]*waive[^\n]*thread/i);
  });

  test("retired unconditional wording is removed across all six contract documents", () => {
    for (const [rel, text] of [
      ["skills/orche/SKILL.md", orcheCard],
      ["skills/orche/references/wish-handoff.md", wishHandoff],
      ["skills/mstar-dispatch-gates/SKILL.md", dispatchGates],
      ["skills/mstar-harness-core/references/entry-contract.md", entryContract],
      ["skills/mstar-delivery/references/pr-delivery.md", prDelivery],
      ["AGENTS.md", agentsMd],
    ] as const) {
      expect(text, rel).not.toMatch(/orche never approves merges/i);
      expect(text, rel).not.toMatch(/approves no implementation, Done or merge/i);
    }
  });
});

describe("pm and mgr native subagent precedence contract", () => {
  const capabilityProtocol = readDoc("skills/mstar-host/references/capability-protocol.md");
  const hostSkill = readDoc("skills/mstar-host/SKILL.md");
  const channel = readDoc("skills/orche/references/channel.md");
  const wishHandoff = readDoc("skills/orche/references/wish-handoff.md");
  const asyncSidecar = readDoc("skills/mstar-verification/references/shared/async-sidecar.md");
  const mgrSkill = readDoc("skills/mgr/SKILL.md");
  const asyncShadow = readDoc("skills/mgr/references/async-shadow-verification.md");

  test("capability-protocol extends native subagent precedence to mgr alongside pm and pm-iteration", () => {
    const precedenceLine = capabilityProtocol
      .split("\n")
      .find((line) => line.includes("Native subagent precedence:"));
    expect(precedenceLine).toBeDefined();
    expect(precedenceLine).toContain("`pm`/`pm-iteration`/`mgr`");
    expect(precedenceLine).toMatch(/bounded `drt` leaf seats/i);
    expect(precedenceLine).toContain("before_subagent_spawn");
  });

  test("mstar-host omp detection row advertises the task_agent_batch signal", () => {
    const ompRow = hostSkill
      .split("\n")
      .find((line) => line.startsWith("|") && line.includes("`omp`"));
    expect(ompRow).toBeDefined();
    expect(ompRow).toContain("task_agent_batch");
  });

  test("channel restricts default external launch to orchestrator and keeps native subagents for drt seats", () => {
    expect(channel).toMatch(/`mgr` and `pm` open this for `send`\/`observe`/);
    expect(channel).toMatch(/native subagents for ordinary `drt` leaf seats/i);
    expect(channel).not.toMatch(/\*\*Launch\*\*\s*\(`orche`\/`mgr`\)/);
    expect(channel).toMatch(/\*\*Launch\*\*\s*\(`orche` default\)/);
    expect(channel).toMatch(/`mgr`\/`pm` start external sessions here only without native subagents/i);
  });

  test("wish-handoff includes native subagent guidance in both pm and mgr launch prompt templates", () => {
    const templateSection = markdownSection(wishHandoff, "### Launch Prompt Template");
    const pmLine = templateSection.split("\n").find((line) => line.startsWith("complete pm Boot chain"));
    const mgrLine = templateSection.split("\n").find((line) => line.startsWith("complete mgr Boot chain"));
    expect(pmLine).toBeDefined();
    expect(mgrLine).toBeDefined();
    expect(pmLine).toMatch(/native host subagents/i);
    expect(pmLine).toMatch(/<channel> for <orche-id>\/<mgr> reporting/i);
    expect(mgrLine).toMatch(/native host subagents/i);
    expect(mgrLine).toMatch(/<channel> for <orche-id>\/pm reporting\/steering/i);
  });

  test("async-sidecar dispatches Collector and Verifier natively and tracks worktrees outside manifest.json", () => {
    expect(asyncSidecar).not.toMatch(/over `?orche\/references\/channel\.md`?/i);
    const mgrBullet = asyncSidecar.split("\n").find((line) => line.startsWith("- **`mgr`"));
    expect(mgrBullet).toBeDefined();
    expect(mgrBullet).toMatch(/dispatches Collector and fresh read-only Verifier as native host subagents/i);
    expect(mgrBullet).toMatch(/`orche\/references\/channel\.md` for Steering Memos to PM/i);
    expect(asyncSidecar).toMatch(/in `mgr`'s dispatch ledger/);
    expect(asyncSidecar).not.toMatch(/dispatch ledger\s*\/\s*`digest\.md`/);
    expect(asyncSidecar).toMatch(/`mstar verify` owns `manifest\.json` and regenerates `digest\.md`; never hand-edit either/i);
  });

  test("mgr skill and async-shadow-verification enforce native precedence, valid direct flags, and ledger tracking", () => {
    expect(mgrSkill).toMatch(/native subagents per `mstar-host`/i);
    expect(mgrSkill).toMatch(/`mstar-host` \(native subagents for `drt`\)/i);
    expect(mgrSkill).toMatch(/external fallback when native subagents are unavailable/i);

    expect(asyncShadow).toMatch(/only for `orche`\/`pm` send\/read\/patrol and external-session fallback/i);
    expect(asyncShadow).toMatch(/Prefer native host subagents \(`mstar-host`/i);
    expect(asyncShadow).not.toMatch(/--request-kind\s+evidence-collection/);
    expect(asyncShadow).toContain("--role ops-engineer --trigger evidence-collection");
    expect(asyncShadow).toContain("--request-kind goal-verification");
    expect(asyncShadow).toMatch(/path\/SHA\/status in dispatch ledger \(never hand-edit `manifest\.json` or regenerated `digest\.md`\)/i);
    expect(asyncShadow).not.toMatch(/dispatch ledger\s*\/\s*`digest\.md`/);
  });
});

describe("default-on Owner workbench presentation contract", () => {
  const anchorPrepare = readDoc("skills/orche/references/anchor-prepare.md");
  const orcheCard = readDoc("skills/orche/SKILL.md");
  const prepareSkill = readDoc("skills/mstar-prepare/SKILL.md");
  const useCliSkill = readDoc("skills/mstar-use-cli/SKILL.md");
  const taskIndex = readDoc("skills/mstar-use-cli/references/task-family-index.md");
  const phaseOne = readDoc("skills/mstar-iteration/references/phase-1-prepare.md");
  const sixDocs = [
    ["skills/orche/references/anchor-prepare.md", anchorPrepare],
    ["skills/orche/SKILL.md", orcheCard],
    ["skills/mstar-prepare/SKILL.md", prepareSkill],
    ["skills/mstar-use-cli/SKILL.md", useCliSkill],
    ["skills/mstar-use-cli/references/task-family-index.md", taskIndex],
    ["skills/mstar-iteration/references/phase-1-prepare.md", phaseOne],
  ] as const;

  test("anchor-prepare replaces Optional Owner preview with proactive default-on launch, fallback, stop hygiene and receipt read", () => {
    expect(anchorPrepare).not.toMatch(/Optional Owner preview/i);
    for (const token of [
      "mstar-harness view serve --target <selector>",
      "--bind tailscale",
      "100.64.0.0/10",
      "127.0.0.1",
      "mstar-harness view decisions",
      "prototype-drift",
      "on-track",
      "impl-drift",
      "goal-or-assumption-break",
      "evidence-missing",
    ]) {
      expect(anchorPrepare).toContain(token);
    }
    for (const pattern of [
      /\bproactively\b/i,
      /Owner-facing session/i,
      /short-lived subagent/i,
      /reuse an active listener/i,
      /--lang <zh\|en>/,
      /tokenized workbench URL/i,
      /raw path/i,
      /stop the listener/i,
      /confirmation or close/i,
      /CLI or port binding is unavailable/i,
    ]) {
      expect(anchorPrepare).toMatch(pattern);
    }
  });

  test("orche card carries an always-loaded Owner preview decision rule", () => {
    const decisions = markdownSection(orcheCard, "## Decision Rules");
    expect(decisions).toMatch(/\*\*Owner preview\b/);
    expect(decisions).toContain("mstar-harness view serve --target <selector>");
    expect(decisions).toMatch(/proactively/i);
    expect(decisions).toMatch(/Owner-facing session/i);
    expect(decisions).toContain("references/anchor-prepare.md");
  });

  test("mstar-prepare Feedback leads with proactive view serve and notes/evidence-only decisions", () => {
    const feedback = prepareSkill.split("\n").find((line) => line.startsWith("- **Feedback.**")) ?? "";
    expect(feedback).toContain("mstar-harness view serve --target <selector>");
    expect(feedback).toMatch(/proactive/i);
    expect(feedback).toMatch(/default Owner preview\/decision surface/i);
    expect(feedback).toMatch(/never ask first/i);
    expect(feedback).toMatch(/raw path[^\n]*fallback only/i);
    expect(feedback).toContain("--bind tailscale");
    expect(feedback).toMatch(/--lang <zh\|en>/);
    expect(feedback).toMatch(/`notes`\/`evidence`/);
    expect(feedback).toMatch(/never `iterations`|not `iterations`/i);
    expect(feedback).toContain("mstar-harness view decisions");
  });

  test("mstar-use-cli Review workbench declares view serve the proactive Owner preview/decision surface", () => {
    const line = useCliSkill.split("\n").find((l) => l.startsWith("- **Review workbench (`view`).**")) ?? "";
    expect(line).toContain("mstar-harness view serve --target <selector>");
    expect(line).toMatch(/proactively/i);
    expect(line).toMatch(/default Owner preview\/decision surface/i);
    expect(line).toMatch(/Owner-facing session/i);
    expect(line).toMatch(/never[^\n]*raw prototype URL[^\n]*asking first/i);
    expect(line).toContain("--bind tailscale");
    expect(line).toContain("--lang <zh|en>");
    expect(line).toMatch(/`notes`\/`evidence`/);
    expect(line).toMatch(/no `iterations`|not `iterations`/i);
    expect(line).toMatch(/tokenized workbench URL/i);
    expect(line).toMatch(/stop the listener/i);
  });

  test("task-family index routes mstar view serve and view decisions to the unified workbench", () => {
    const lines = taskIndex.split("\n");
    expect(lines.findIndex((line) => line.includes("`mstar dashboard`"))).toBe(-1);
    const viewRow = lines.find((line) => line.includes("`mstar view serve`") && line.includes("`mstar view decisions`"));
    expect(viewRow).toBeDefined();
  });

  test("phase-1 §1.2.5 launches view serve for retained prototypes with restricted-CLI fallback", () => {
    const section = markdownSection(phaseOne, "### 1.2.5 Prototype checkpoint — before formal authoring");
    expect(section).toContain("mstar-harness view serve --target <iteration-id>");
    expect(section).toMatch(/Owner-facing|Owner 面向/i);
    expect(section).toMatch(/proactive|主动/i);
    expect(section).toMatch(/raw\/Plan-mode|Plan-mode/);
    expect(section).toMatch(/CLI|port binding|端口绑定/i);
  });

  test("every Owner workbench skill surface routes to view serve", () => {
    for (const [rel, doc] of sixDocs) {
      expect(doc, rel).toContain("view serve");
    }
  });

  test("the six docs collectively encode Owner-session, bind, language, URL and stop hygiene", () => {
    const corpus = sixDocs.map(([, doc]) => doc).join("\n");
    expect(corpus).toMatch(/Owner-facing session/i);
    expect(corpus).toMatch(/short-lived subagent/i);
    expect(corpus).toMatch(/reuse an active listener/i);
    expect(corpus).toContain("--bind tailscale");
    expect(corpus).toContain("100.64.0.0/10");
    expect(corpus).toContain("127.0.0.1");
    expect(corpus).toMatch(/--lang <zh\|en>/);
    expect(corpus).toMatch(/tokenized workbench URL/i);
    expect(corpus).toMatch(/raw path/i);
    expect(corpus).toMatch(/stop the listener/i);
    expect(corpus).toMatch(/confirmation or close/i);
  });

  test("the four Owner-preview surfaces reuse a listener only when reachable with the requested bundle and settings", () => {
    const settings = ["target", "bind", "lang", "read-only", "trust-proxy"];
    const englishSurfaces = [
      ["skills/orche/references/anchor-prepare.md", anchorPrepare],
      ["skills/mstar-prepare/SKILL.md", prepareSkill],
      ["skills/mstar-use-cli/SKILL.md", useCliSkill],
    ] as const;
    for (const [rel, doc] of englishSurfaces) {
      const line = doc.split("\n").find((l) => /reuse an active listener/i.test(l)) ?? "";
      expect(line, rel).toMatch(/reuse an active listener only (?:if|when) reachable (?:in )?(?:this|the current) session/i);
      expect(line, rel).toMatch(/target\/config(?:uration)? includes the requested bundle/i);
      for (const setting of settings) {
        expect(line, rel).toContain(setting);
      }
      expect(line, rel).toMatch(/else start (?:a new listener|one)/i);
    }
    const phasePreview = phaseOne.split("\n").find((line) => line.includes("mstar-harness view serve --target <iteration-id>")) ?? "";
    expect(phasePreview).toMatch(/仅当[^\n]*session[^\n]*可达且[^\n]*target\/配置[^\n]*(?:包含|含)所请求 bundle/);
    expect(phasePreview).toMatch(/所需设置[^\n]*时复用[^\n]*否则(?:另启|启动新监听)/);
    for (const setting of settings) {
      expect(phasePreview).toContain(setting);
    }
  });
});

describe("two-lane language contract and process_lang handoff", () => {
  const conventions = readDoc("skills/mstar-conventions/SKILL.md");
  const pathResolution = readDoc("skills/mstar-conventions/references/path-resolution.md");
  const pmRole = readDoc("skills/pm/SKILL.md");
  const wishHandoff = readDoc("skills/orche/references/wish-handoff.md");
  const anchorPrepare = readDoc("skills/orche/references/anchor-prepare.md");
  const alignedDocs = [
    "skills/mstar-roles/references/_shared/leaf-executor-core.md",
    "skills/mstar-roles/references/verifier.md",
    "skills/mstar-roles/references/prototyper.md",
    "skills/mstar-roles/references/code-reviewer.md",
    "skills/mstar-prepare/SKILL.md",
    "skills/mstar-verification/SKILL.md",
  ];

  test("mstar-conventions and path-resolution define tracked vs process lanes and precedence", () => {
    for (const [rel, doc] of [
      ["skills/mstar-conventions/SKILL.md", conventions],
      ["skills/mstar-conventions/references/path-resolution.md", pathResolution],
    ] as const) {
      expect(doc, rel).toContain("[language]");
      expect(doc, rel).toContain("MSTAR_PROCESS_LANG");
      expect(doc, rel).toContain("{HARNESS_DIR}/config.ini");
      expect(doc, rel).toContain("~/.mstar/config.ini");
      expect(doc, rel).toContain("--lang");
      expect(doc, rel).toContain("auto");
      expect(doc, rel).toContain("ASCII");
    }
    expect(conventions).toContain("Tracked lane");
    expect(conventions).toContain("Process lane");
    expect(pathResolution).toContain("tracked=en");
    expect(pathResolution).toContain("process=auto");
    expect(pathResolution).not.toMatch(/仅读 `\[config\]` 段/);
  });

  test("pm replaces retired default-English rule with the two-lane contract", () => {
    expect(pmRole).not.toContain("code/reports/commits default to English");
    expect(pmRole).toContain("two-lane language contract");
    expect(pmRole).toContain("mstar-conventions");
    expect(pmRole).toContain("MSTAR_PROCESS_LANG");
  });

  test("wish-handoff and anchor-prepare carry process_lang and aligned roles point to mstar-conventions", () => {
    expect(wishHandoff).toContain("process_lang <zh|en|auto>");
    expect(anchorPrepare).toContain("process_lang");
    expect(anchorPrepare).toContain("`process_lang` (`zh|en|auto`)");
    for (const rel of alignedDocs) {
      const doc = readDoc(rel);
      expect(doc, rel).toContain("mstar-conventions");
      expect(doc, rel).toContain("ASCII");
    }
  });
});

describe("native team/swarm host capability and agy guardrails", () => {
  test("capability-protocol defines six slots with Slot 6 native team/swarm contract and SSOT guardrails", () => {
    const protocol = readDoc("skills/mstar-host/references/capability-protocol.md");
    expect(protocol).toContain("## Six Runtime Capability Protocol slots");
    expect(protocol).toContain("Native Team / Swarm Coordination");
    for (const field of ["activation", "visibility", "recursion_control", "workspace_ownership"]) {
      expect(protocol).toContain(field);
    }
    expect(protocol).toMatch(/no silent auto-start[^\n]*quota|never silently[^\n]*swarm/i);
    expect(protocol).toMatch(/blind `verifier`[^\n]*off public boards|blind `verifier`[^\n]*isolated/i);
    expect(protocol).toMatch(/primary checkout[^\n]*(?:sole )?control[- ]root SSOT/i);
    const recursionLine = protocol.split("\n").find((line) => line.includes("`recursion_control`:")) ?? "";
    expect(recursionLine).toContain("`mstar-dispatch-gates`");
    expect(recursionLine).toContain("`DISPATCH_MATRIX`");
    expect(recursionLine).toContain("`antiRecursionPrecheck`");
    expect(recursionLine).toMatch(/Morning Star leaf seats[^\n]*zero delegation on every host/i);
    expect(recursionLine).toMatch(/only authorized non-leaf\/`mgr` read-only swarm workers[^\n]*read-only helpers/i);
    expect(recursionLine).toMatch(/clean up orphans/i);
    expect(recursionLine).toMatch(/leaf seats and writable workers MUST NOT spawn helpers/i);
  });

  test("mstar-host detection row for agy covers swarm/workflow signals and exposes slot 6", () => {
    const hostSkill = readDoc("skills/mstar-host/SKILL.md");
    const agyRow = hostSkill
      .split("\n")
      .find((line) => line.startsWith("|") && line.includes("`agy`"));
    expect(agyRow).toBeDefined();
    for (const signal of ["swarm", "post_message", "read_board", "swarm_wait", "run_workflow"]) {
      expect(agyRow).toContain(signal);
    }
    expect(hostSkill).toContain("6. **Native Team / Swarm Coordination:**");
  });

  test("agy host quirks distinguish dispatch primitives, enforce user-swarm-only, and cover worktree and quota traps", () => {
    const agy = readDoc("skills/mstar-host/references/hosts/agy.md");
    expect(agy).toContain("invoke_subagent");
    expect(agy).toContain("/swarm");
    expect(agy).toContain("run_workflow");
    expect(agy).toContain("user-swarm-only");
    expect(agy).toMatch(/never silently[^\n]*`?swarm`?/i);
    const recursionLine = agy.split("\n").find((line) => line.includes("`recursion_control`:")) ?? "";
    expect(recursionLine).toContain("`mstar-dispatch-gates`");
    expect(recursionLine).toMatch(/Morning Star leaf seats[^\n]*writable leaves MUST NOT call `swarm\{action:"add"\}`/i);
    expect(recursionLine).toMatch(/read-only helpers[^\n]*only for authorized non-leaf\/`mgr` read-only swarm workers/i);
    expect(recursionLine).toMatch(/never writable leaves/i);
    expect(recursionLine).toMatch(/clean up orphans/i);
    expect(agy).toMatch(/blind `verifier`[^\n]*isolated[^\n]*invoke_subagent|blind `verifier`[^\n]*invoke_subagent/i);
    expect(agy).toMatch(/`share`\/`branch`[^\n]*writable/i);
    expect(agy).toMatch(/land\/merge before `?kill`?|land or merge before `?kill`?/i);
    expect(agy).toMatch(/waiting[^\n]*quota/i);
    expect(agy).toContain("swarm_pane");
    expect(agy).toContain("swarm_monitor");
    expect(agy).toMatch(/non-SSOT/i);
    expect(agy).toMatch(/`share`[^\n]*named branch[^\n]*(?:not detached HEAD|never detached HEAD)/i);
  });

  test("dsh and kimi host quirks reference Slot 6", () => {
    for (const rel of ["skills/mstar-host/references/hosts/dsh.md", "skills/mstar-host/references/hosts/kimi.md"]) {
      const doc = readDoc(rel);
      expect(doc, rel).toMatch(/Native Team \/ Swarm|slot 6/i);
    }
  });

  test("orche channel distinguishes mux carriers from slot 6 and maps dsh Agent Teams", () => {
    const channel = readDoc("skills/orche/references/channel.md");
    expect(channel).toContain("In-session Team/Swarm");
    expect(channel).toMatch(/mux[^\n]*slot 6|slot 6[^\n]*mux/i);
    expect(channel).toMatch(/no shim|without shim|never shim/i);
    const hostMapping = markdownSection(channel, "## Host mapping");
    expect(hostMapping).toMatch(/dsh[^\n]*Agent Teams/i);
  });

  test("branch-worktree docs treat sibling worktrees as default, main as control-root SSOT, and clean up only after landing", () => {
    const docs = [
      "skills/mstar-branch-worktree/SKILL.md",
      "skills/mstar-branch-worktree/references/worktree-isolation-layers.md",
      "skills/mstar-branch-worktree/references/worktree-cleanup.md",
    ];
    for (const rel of docs) {
      const doc = readDoc(rel);
      expect(doc, rel).toMatch(/recommended default|default(?: location)?/i);
      expect(doc, rel).toMatch(/host-managed/i);
      expect(doc, rel).toMatch(/(?:main|primary checkout)[^\n]*(?:sole )?control[- ]root SSOT/i);
      expect(doc, rel).toMatch(/delete[sd]? only after landing|only after (?:it )?land|after landing/i);
    }
  });
});
