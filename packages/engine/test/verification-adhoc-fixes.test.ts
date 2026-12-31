import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  VerificationError,
  bootstrapVerification,
  buildVerificationPacket,
  doctorVerification,
  initVerification,
  inspectVerification,
  recordVerification,
  resolveSteeringMemo,
  scanRunOpenSteeringMemos,
} from "../src/domains/run/verification.js";

const TEMP_DIRS: string[] = [];
let savedProcessLang: string | undefined;

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `mstar-verify-${label}-`));
  TEMP_DIRS.push(dir);
  return dir;
}

beforeEach(() => {
  savedProcessLang = process.env.MSTAR_PROCESS_LANG;
  process.env.MSTAR_PROCESS_LANG = "en";
});

afterEach(() => {
  if (savedProcessLang === undefined) delete process.env.MSTAR_PROCESS_LANG;
  else process.env.MSTAR_PROCESS_LANG = savedProcessLang;
  while (TEMP_DIRS.length > 0) rmSync(TEMP_DIRS.pop()!, { recursive: true, force: true });
});

function writeText(filePath: string, content: string): string {
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

function readManifestFile(manifestPath: string): Record<string, unknown> {
  return JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
}

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    stdio: "ignore",
  });
}

describe("ad-hoc verification fixes (I-001582)", () => {
  test("ad-hoc prototype updates sync prototype_revision across manifest and digest on init, packet, and record paths", () => {
    const harness = makeTempDir("adhoc-proto-sync");
    const protoA = writeText(join(harness, "proto", "a.html"), "<main>A</main>\n");
    const protoB = writeText(join(harness, "proto", "b.html"), "<main>B</main>\n");

    const initWf = "wf-adhoc-init-sync";
    const first = initVerification({ harnessRoot: harness, runId: initWf, prototypeFile: protoA, prototypeRevision: "p1", cwd: harness });
    expect(readManifestFile(first.manifest_path).prototype_revision).toBe("p1");
    expect(readFileSync(first.digest_path, "utf8")).toContain("- prototype_revision: p1");

    const updated = initVerification({ harnessRoot: harness, runId: initWf, prototypeRevision: "p3", cwd: harness });
    expect(updated.manifest.prototype_revision).toBe("p3");
    expect(readManifestFile(updated.manifest_path)).toMatchObject({ prototype_revision: "p3", prototype_file: protoA });
    expect(readFileSync(updated.digest_path, "utf8")).toContain("- prototype_revision: p3");

    const fileUpdated = initVerification({ harnessRoot: harness, runId: initWf, prototypeFile: protoB, prototypeRevision: "p3", cwd: harness });
    expect(readManifestFile(fileUpdated.manifest_path)).toMatchObject({ prototype_revision: "p3", prototype_file: protoB });
    expect(readFileSync(fileUpdated.digest_path, "utf8")).toContain("- prototype_revision: p3");

    const fileOnly = initVerification({ harnessRoot: harness, runId: initWf, prototypeFile: protoA, cwd: harness });
    expect(readManifestFile(fileOnly.manifest_path)).toMatchObject({ prototype_revision: "p3", prototype_file: protoA });
    expect(readFileSync(fileOnly.digest_path, "utf8")).toContain("- prototype_revision: p3");

    const packetWf = "wf-adhoc-packet-sync";
    initVerification({ harnessRoot: harness, runId: packetWf, prototypeFile: protoA, prototypeRevision: "p1", cwd: harness });
    const packet = buildVerificationPacket({ harnessRoot: harness, runId: packetWf, cp: "CP1", observationText: "clean", prototypeRevision: "p3" });
    expect(packet.prototype_revision).toBe("p3");
    const packetStatus = inspectVerification({ harnessRoot: harness, runId: packetWf });
    expect(readManifestFile(packetStatus.manifest_path)).toMatchObject({ prototype_revision: "p3" });
    expect(readFileSync(packetStatus.digest_path, "utf8")).toContain("- prototype_revision: p3");

    const recordWf = "wf-adhoc-record-sync";
    initVerification({ harnessRoot: harness, runId: recordWf, prototypeFile: protoA, prototypeRevision: "p1", cwd: harness });
    recordVerification({ harnessRoot: harness, runId: recordWf, cp: "CP1", cpSha: "sha-r1", verdict: "on-track", prototypeFile: protoB, prototypeRevision: "p3", cwd: harness });
    const recordStatus = inspectVerification({ harnessRoot: harness, runId: recordWf });
    expect(readManifestFile(recordStatus.manifest_path)).toMatchObject({ prototype_revision: "p3", prototype_file: protoB });
    expect(readFileSync(recordStatus.digest_path, "utf8")).toContain("- prototype_revision: p3");
  });

  test("digest bounds multi-line goal_contract while preserving the full contract in manifest.json", () => {
    const harness = makeTempDir("digest-goal-bound");
    const firstLine = "Goal summary line for digest.";
    const tailMarker = "TAIL_SENTINEL_GOAL_CONTRACT";
    const goalContract = `${firstLine}\n${"additional contract detail line\n".repeat(20)}\n${tailMarker}`;
    const init = initVerification({ harnessRoot: harness, runId: "wf-goal-bound", goal: goalContract, cwd: harness });

    expect(readManifestFile(init.manifest_path).goal_contract).toBe(goalContract.trim());
    const digest = readFileSync(init.digest_path, "utf8");
    const goalLine = digest.split("\n").find((line) => line.startsWith("- goal_contract: "));
    expect(goalLine).toBeDefined();
    expect(goalLine!.length).toBeLessThan(220);
    expect(goalLine).toContain(firstLine);
    expect(goalLine).not.toContain(tailMarker);

    const repeated = initVerification({ harnessRoot: harness, runId: "wf-goal-bound", cwd: harness });
    const repeatedLine = readFileSync(repeated.digest_path, "utf8").split("\n").find((line) => line.startsWith("- goal_contract: "));
    expect(repeatedLine).toBe(goalLine);
  });

  test("top-level ad-hoc steering memo recovery commands omit --plan ad-hoc and resolve the memo", () => {
    const harness = makeTempDir("adhoc-memo-hint");
    const runId = "wf-adhoc-memo";
    const drift = recordVerification({
      harnessRoot: harness,
      runId,
      cp: "CP1",
      cpSha: "sha-drift",
      verdict: "impl-drift",
      counterexample: "drift observed",
      cwd: harness,
    });
    const memoContent = readFileSync(drift.memo!.memo_path, "utf8");
    expect(memoContent).not.toContain("--plan ad-hoc");

    const commandLines = memoContent
      .split("\n")
      .filter((line) => line.includes("mstar verify resolve-memo"))
      .map((line) => /`([^`]+)`/.exec(line)?.[1] ?? "")
      .filter((command) => command !== "");
    expect(commandLines.length).toBeGreaterThan(0);
    for (const command of commandLines) {
      expect(command).not.toContain("--plan");
    }

    recordVerification({ harnessRoot: harness, runId, cp: "CP1", cpSha: "sha-fix", verdict: "on-track", summary: "fixed", cwd: harness });
    const firstCommand = commandLines[0]!;
    const tokens = firstCommand
      .split(" ")
      .map((token) => (token === "<run-id>" ? runId : token === "<memo-id>" ? drift.memo!.memo_id : token));
    expect(tokens.slice(0, 3)).toEqual(["mstar", "verify", "resolve-memo"]);
    expect(tokens).not.toContain("--plan");
    const argValue = (flag: string): string | undefined => {
      const idx = tokens.indexOf(flag);
      return idx >= 0 ? tokens[idx + 1] : undefined;
    };
    const resolved = resolveSteeringMemo({
      harnessRoot: harness,
      runId: argValue("--run")!,
      memoId: argValue("--memo")!,
      disposition: argValue("--disposition") as "fixed-and-reverified",
      ...(argValue("--reason") === undefined ? {} : { reason: argValue("--reason")! }),
    });
    expect(resolved.memo).toMatchObject({ memo_id: drift.memo!.memo_id, status: "resolved", disposition: "fixed-and-reverified" });

    const nested = recordVerification({
      harnessRoot: harness,
      runId: "wf-nested-adhoc",
      planId: "custom-adhoc",
      cp: "CP1",
      cpSha: "sha-nested",
      verdict: "impl-drift",
      counterexample: "nested drift",
      cwd: harness,
    });
    expect(readFileSync(nested.memo!.memo_path, "utf8")).toContain("mstar verify resolve-memo --run <run-id> --plan custom-adhoc --memo <memo-id>");
  });

  test("explicit nested --plan ad-hoc steering memo emits --plan ad-hoc and resolves the memo", () => {
    const harness = makeTempDir("nested-adhoc-memo");
    const runId = "wf-nested-adhoc-explicit";
    const planId = "ad-hoc";
    const drift = recordVerification({
      harnessRoot: harness,
      runId,
      planId,
      cp: "CP1",
      cpSha: "sha-n1",
      verdict: "impl-drift",
      counterexample: "nested ad-hoc drift",
      cwd: harness,
    });
    expect(drift.memo!.memo_path).toBe(join(harness, "evidence", runId, planId, "steering", `${drift.memo!.memo_id}.md`));
    const memoContent = readFileSync(drift.memo!.memo_path, "utf8");
    expect(memoContent).toContain("mstar verify resolve-memo --run <run-id> --plan ad-hoc --memo <memo-id>");

    recordVerification({ harnessRoot: harness, runId, planId, cp: "CP1", cpSha: "sha-n2", verdict: "on-track", summary: "fixed", cwd: harness });
    const command = /`([^`]*mstar verify resolve-memo[^`]*)`/.exec(memoContent)?.[1] ?? "";
    const tokens = command
      .split(" ")
      .map((token) => (token === "<run-id>" ? runId : token === "<memo-id>" ? drift.memo!.memo_id : token));
    const argValue = (flag: string): string | undefined => {
      const idx = tokens.indexOf(flag);
      return idx >= 0 ? tokens[idx + 1] : undefined;
    };
    expect(argValue("--plan")).toBe("ad-hoc");
    const resolved = resolveSteeringMemo({
      harnessRoot: harness,
      runId: argValue("--run")!,
      ...(argValue("--plan") === undefined ? {} : { planId: argValue("--plan")! }),
      memoId: argValue("--memo")!,
      disposition: "fixed-and-reverified",
    });
    expect(resolved.memo).toMatchObject({ memo_id: drift.memo!.memo_id, status: "resolved", disposition: "fixed-and-reverified" });
    expect(readFileSync(drift.memo!.memo_path, "utf8")).toContain("status: resolved");
  });

  test("doctorVerification unions SKILL.md covered_paths with features/README.md when coveredPaths is omitted", () => {
    const root = realpathSync(makeTempDir("doctor-covered-paths"));
    const harness = join(root, ".mstar");
    git(root, "init", "-q", "-b", "main");
    writeText(join(root, "src", "app.ts"), "export const v = 1;\n");
    writeText(join(root, "lib", "feature.ts"), "export const feature = 1;\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "initial");
    const boot = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "sample" });
    const skillPath = join(boot.target_dir, "SKILL.md");
    writeText(skillPath, readFileSync(skillPath, "utf8").replace(/sync_commit: ([^\n]+)/, 'sync_commit: $1\ncovered_paths:\n  - "lib/"'));
    writeText(join(root, "src", "app.ts"), "export const v = 2;\n");
    writeText(join(root, "lib", "feature.ts"), "export const feature = 2;\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "update app and feature");
    const drifted = doctorVerification({ harnessRoot: harness, projectDir: root, app: "sample" });
    expect(drifted).toMatchObject({ ok: false });
    expect(drifted.drifted_files).toEqual(expect.arrayContaining(["lib/feature.ts", "src/app.ts"]));
    expect(drifted.checks.find((c) => c.id === "drift")?.ok).toBe(false);
    expect(doctorVerification({ harnessRoot: harness, projectDir: root, app: "sample", coveredPaths: ["docs/"] })).toMatchObject({ ok: true, drifted_files: [] });
  });

  test("doctorVerification surfaces unparseable SKILL.md frontmatter instead of silently narrowing drift scope", () => {
    const root = realpathSync(makeTempDir("doctor-bad-frontmatter"));
    const harness = join(root, ".mstar");
    git(root, "init", "-q", "-b", "main");
    writeText(join(root, "src", "app.ts"), "export const v = 1;\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "initial");
    const boot = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "sample" });
    const skillPath = join(boot.target_dir, "SKILL.md");
    const skillText = readFileSync(skillPath, "utf8");
    writeText(skillPath, skillText.replace(/^---\n/, "---\ncovered_paths: [unclosed\n"));
    const result = doctorVerification({ harnessRoot: harness, projectDir: root, app: "sample" });
    expect(result.ok).toBe(false);
    expect(result.checks.find((c) => c.id === "skill-frontmatter")?.ok).toBe(false);
    expect(result.warnings.some((warning) => warning.includes("frontmatter could not be parsed"))).toBe(true);
  });

  test("plan-backed manifest allows explicit forward prototype advance and refuses backward regression", () => {
    const harness = makeTempDir("plan-proto-guard");
    const planPath = writeText(
      join(harness, "plans", "p-guard.md"),
      "---\nplan_id: p-guard\nverification_surface: api\nverification_cadence: sync-checkpoint\ngoal_contract_revision: r1\nprototype_revision: proto-2\n---\n\n## Goal Contract\n- G1: Guard\n\n## Verification Checkpoints\n- CP1: probe=ok\n",
    );
    initVerification({ harnessRoot: harness, runId: "wf-plan-guard", planId: "p-guard", planFilePath: planPath, cwd: harness });
    const advanced = initVerification({ harnessRoot: harness, runId: "wf-plan-guard", planId: "p-guard", planFilePath: planPath, prototypeRevision: "proto-9", cwd: harness });
    expect(advanced.manifest.prototype_revision).toBe("proto-9");
    let caught: unknown = null;
    try { initVerification({ harnessRoot: harness, runId: "wf-plan-guard", planId: "p-guard", planFilePath: planPath, prototypeRevision: "proto-2", cwd: harness }); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(VerificationError);
    expect((caught as VerificationError).code).toBe("verify.manifest-conflict");
  });

  test("packet build and record refuse prototype revision downgrade on an ad-hoc manifest", () => {
    const harness = makeTempDir("adhoc-proto-downgrade");
    initVerification({ harnessRoot: harness, runId: "wf-downgrade", prototypeRevision: "p1", cwd: harness });
    const p1Packet = buildVerificationPacket({ harnessRoot: harness, runId: "wf-downgrade", cp: "CP1", observationText: "clean p1" });
    initVerification({ harnessRoot: harness, runId: "wf-downgrade", prototypeRevision: "p2", cwd: harness });
    const manifestPath = join(harness, "evidence", "wf-downgrade", "manifest.json");
    expect(readManifestFile(manifestPath).prototype_revision).toBe("p2");
    let buildError: unknown = null;
    try {
      buildVerificationPacket({ harnessRoot: harness, runId: "wf-downgrade", cp: "CP2", observationText: "stale p1", prototypeRevision: "p1" });
    } catch (error) { buildError = error; }
    expect(buildError).toBeInstanceOf(VerificationError);
    expect((buildError as VerificationError).code).toBe("verify.manifest-conflict");
    let recordError: unknown = null;
    try {
      recordVerification({ harnessRoot: harness, runId: "wf-downgrade", cp: "CP1", verdict: "on-track", packetPath: p1Packet.packet_path, cwd: harness });
    } catch (error) { recordError = error; }
    expect(recordError).toBeInstanceOf(VerificationError);
    expect((recordError as VerificationError).code).toBe("verify.packet-contaminated");
    expect(readManifestFile(manifestPath).prototype_revision).toBe("p2");
  });

  test("plan-backed explicit prototype advance can repeat while the plan names the old revision", () => {
    const harness = makeTempDir("plan-proto-repeat");
    const planPath = writeText(
      join(harness, "plans", "p-repeat.md"),
      "---\nplan_id: p-repeat\nverification_surface: api\nverification_cadence: sync-checkpoint\ngoal_contract_revision: r1\nprototype_revision: proto-2\n---\n\n## Goal Contract\n- G1: Repeat\n\n## Verification Checkpoints\n- CP1: probe=ok\n",
    );
    initVerification({ harnessRoot: harness, runId: "wf-repeat", planId: "p-repeat", planFilePath: planPath, cwd: harness });
    const first = initVerification({ harnessRoot: harness, runId: "wf-repeat", planId: "p-repeat", planFilePath: planPath, prototypeRevision: "proto-9", cwd: harness });
    expect(first.manifest.prototype_revision).toBe("proto-9");
    const second = initVerification({ harnessRoot: harness, runId: "wf-repeat", planId: "p-repeat", planFilePath: planPath, prototypeRevision: "proto-9", cwd: harness });
    expect(second.manifest.prototype_revision).toBe("proto-9");
  });

  test("scanRunOpenSteeringMemos includes dot-prefixed plan directories", () => {
    const harness = makeTempDir("dot-plan-memos");
    const memoPath = join(harness, "evidence", "run", ".release", "steering", "memo-001.md");
    writeText(memoPath, "---\nmemo_id: memo-001\nstatus: open\n---\n");
    expect(scanRunOpenSteeringMemos(harness, "run")).toContain("memo-001");
  });

  test("owner-waived memo binds to the revision it was approved at", () => {
    const harness = makeTempDir("waiver-revision");
    const planPath = writeText(
      join(harness, "plans", "p-rev.md"),
      "---\nplan_id: p-rev\nverification_surface: api\nverification_cadence: sync-checkpoint\ngoal_contract_revision: r1+hotfix\nprototype_revision: p1\n---\n\n## Goal Contract\n- G1: Rev\n\n## Verification Checkpoints\n- CP1: probe=ok\n",
    );
    initVerification({ harnessRoot: harness, runId: "run-rev", planId: "p-rev", planFilePath: planPath, cwd: harness });
    const manifestPath = join(harness, "evidence", "run-rev", "p-rev", "manifest.json");
    const manifest = readManifestFile(manifestPath);
    manifest.goal_contract_revision = "r2+hotfix";
    manifest.prototype_revision = "p2";
    manifest.memos = [
      {
        memo_id: "memo-001",
        status: "open",
        cp: "CP1",
        cp_sha: "sha-1",
        attempt_id: "att-001",
        verdict: "impl-drift",
        memo_path: writeText(join(harness, "evidence", "run-rev", "p-rev", "steering", "memo-001.md"), "---\nmemo_id: memo-001\nstatus: open\n---\n"),
        counterexample: null,
        disposition: null,
        recovery_cp_sha: null,
        recovery_attempt_id: null,
        recovery_note: null,
        goal_contract_revision: "r1",
        prototype_revision: "p1",
        created_at: "2026-01-01T00:00:00.000Z",
        resolved_at: null,
      },
    ];
    writeText(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const r2Plan = "---\nplan_id: p-rev\nverification_surface: api\nverification_cadence: sync-checkpoint\ngoal_contract_revision: r2+hotfix\nprototype_revision: p2\n---\n\n## Goal Contract\n- G1: Rev\n\n## Verification Checkpoints\n- CP1: probe=ok\n";
    writeText(planPath, r2Plan);
    const beforeResolve = inspectVerification({ harnessRoot: harness, runId: "run-rev", planId: "p-rev", planFilePath: planPath });
    expect(beforeResolve.gate?.missing_checkpoints ?? []).toContain("CP1");
    const decisionsPath = join(harness, "evidence", "run-rev", "p-rev", "owner-decisions.md");
    writeText(
      decisionsPath,
      "# Owner Decisions\n\n## Owner decision\n\n```yaml\ndecision_id: \"dec-1\"\nreceipt_id: \"OD-001\"\naction: \"owner-waive\"\ndecision_key: \"steering:memo-001\"\ntarget_revision: \"r2+hotfix+p2\"\nbundle_id: \"evidence:run-rev/p-rev\"\ndecided_at: \"2026-01-01T00:00:00.000Z\"\n```\n\n",
    );
    resolveSteeringMemo({
      harnessRoot: harness,
      runId: "run-rev",
      planId: "p-rev",
      memoId: "memo-001",
      disposition: "owner-waived",
      reason: "owner waived at r2/p2",
      ownerWaiverReceipt: "OD-001",
      ownerDecisionFile: decisionsPath,
    });
    const afterResolve = inspectVerification({ harnessRoot: harness, runId: "run-rev", planId: "p-rev", planFilePath: planPath });
    expect(afterResolve.gate?.missing_checkpoints ?? []).not.toContain("CP1");
    const afterManifest = readManifestFile(manifestPath);
    afterManifest.goal_contract_revision = "r3+hotfix";
    afterManifest.prototype_revision = "p3";
    writeText(manifestPath, `${JSON.stringify(afterManifest, null, 2)}\n`);
    writeText(
      planPath,
      "---\nplan_id: p-rev\nverification_surface: api\nverification_cadence: sync-checkpoint\ngoal_contract_revision: r3+hotfix\nprototype_revision: p3\n---\n\n## Goal Contract\n- G1: Rev\n\n## Verification Checkpoints\n- CP1: probe=ok\n",
    );
    const later = inspectVerification({ harnessRoot: harness, runId: "run-rev", planId: "p-rev", planFilePath: planPath });
    expect(later.gate?.missing_checkpoints ?? []).toContain("CP1");
  });

  test("owner-waive receipt approved at an older goal revision is refused after a goal advance", () => {
    const harness = makeTempDir("waiver-goal-revision");
    const planPath = writeText(
      join(harness, "plans", "p-goal.md"),
      "---\nplan_id: p-goal\nverification_surface: api\nverification_cadence: sync-checkpoint\ngoal_contract_revision: r1\nprototype_revision: p1\n---\n\n## Goal Contract\n- G1: Goal\n\n## Verification Checkpoints\n- CP1: probe=ok\n",
    );
    initVerification({ harnessRoot: harness, runId: "run-goal", planId: "p-goal", planFilePath: planPath, cwd: harness });
    const manifestPath = join(harness, "evidence", "run-goal", "p-goal", "manifest.json");
    const manifest = readManifestFile(manifestPath);
    manifest.goal_contract_revision = "r2";
    manifest.memos = [
      {
        memo_id: "memo-001",
        status: "open",
        cp: "CP1",
        cp_sha: "sha-1",
        attempt_id: "att-001",
        verdict: "impl-drift",
        memo_path: writeText(join(harness, "evidence", "run-goal", "p-goal", "steering", "memo-001.md"), "---\nmemo_id: memo-001\nstatus: open\n---\n"),
        counterexample: null,
        disposition: null,
        recovery_cp_sha: null,
        recovery_attempt_id: null,
        recovery_note: null,
        goal_contract_revision: "r1",
        prototype_revision: "p1",
        created_at: "2026-01-01T00:00:00.000Z",
        resolved_at: null,
      },
    ];
    writeText(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    writeText(
      planPath,
      "---\nplan_id: p-goal\nverification_surface: api\nverification_cadence: sync-checkpoint\ngoal_contract_revision: r2\nprototype_revision: p1\n---\n\n## Goal Contract\n- G1: Goal\n\n## Verification Checkpoints\n- CP1: probe=ok\n",
    );
    const decisionsPath = join(harness, "evidence", "run-goal", "p-goal", "owner-decisions.md");
    writeText(
      decisionsPath,
      "# Owner Decisions\n\n## Owner decision\n\n```yaml\ndecision_id: \"dec-1\"\nreceipt_id: \"OD-001\"\naction: \"owner-waive\"\ndecision_key: \"steering:memo-001\"\ntarget_revision: \"r1+p1\"\nbundle_id: \"evidence:run-goal/p-goal\"\ndecided_at: \"2026-01-01T00:00:00.000Z\"\n```\n\n",
    );
    let caught: unknown = null;
    try {
      resolveSteeringMemo({
        harnessRoot: harness,
        runId: "run-goal",
        planId: "p-goal",
        memoId: "memo-001",
        disposition: "owner-waived",
        reason: "stale approval",
        ownerWaiverReceipt: "OD-001",
        ownerDecisionFile: decisionsPath,
      });
    } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(VerificationError);
    expect((caught as VerificationError).code).toBe("verify.recovery-invalid");
  });

  test("owner-waive receipt goal binding applies when the manifest prototype revision is N/A", () => {
    const harness = makeTempDir("waiver-no-proto");
    const planPath = writeText(
      join(harness, "plans", "p-noproto.md"),
      "---\nplan_id: p-noproto\nverification_surface: api\nverification_cadence: sync-checkpoint\ngoal_contract_revision: r2+hotfix\n---\n\n## Goal Contract\n- G1: No proto\n\n## Verification Checkpoints\n- CP1: probe=ok\n",
    );
    initVerification({ harnessRoot: harness, runId: "run-noproto", planId: "p-noproto", planFilePath: planPath, cwd: harness });
    const manifestPath = join(harness, "evidence", "run-noproto", "p-noproto", "manifest.json");
    const manifest = readManifestFile(manifestPath);
    manifest.memos = [
      {
        memo_id: "memo-001",
        status: "open",
        cp: "CP1",
        cp_sha: "sha-1",
        attempt_id: "att-001",
        verdict: "impl-drift",
        memo_path: writeText(join(harness, "evidence", "run-noproto", "p-noproto", "steering", "memo-001.md"), "---\nmemo_id: memo-001\nstatus: open\n---\n"),
        counterexample: null,
        disposition: null,
        recovery_cp_sha: null,
        recovery_attempt_id: null,
        recovery_note: null,
        goal_contract_revision: "r1",
        prototype_revision: "N/A",
        created_at: "2026-01-01T00:00:00.000Z",
        resolved_at: null,
      },
    ];
    writeText(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const decisionsPath = join(harness, "evidence", "run-noproto", "p-noproto", "owner-decisions.md");
    for (const target of ["r1", "r2+hotfix+p9"]) {
      writeText(
        decisionsPath,
        `# Owner Decisions\n\n## Owner decision\n\n\`\`\`yaml\ndecision_id: "dec-1"\nreceipt_id: "OD-001"\naction: "owner-waive"\ndecision_key: "steering:memo-001"\ntarget_revision: "${target}"\nbundle_id: "evidence:run-noproto/p-noproto"\ndecided_at: "2026-01-01T00:00:00.000Z"\n\`\`\`\n\n`,
      );
      let caught: unknown = null;
      try {
        resolveSteeringMemo({
          harnessRoot: harness,
          runId: "run-noproto",
          planId: "p-noproto",
          memoId: "memo-001",
          disposition: "owner-waived",
          reason: "stale goal approval",
          ownerWaiverReceipt: "OD-001",
          ownerDecisionFile: decisionsPath,
        });
      } catch (error) { caught = error; }
      expect(caught).toBeInstanceOf(VerificationError);
      expect((caught as VerificationError).code).toBe("verify.recovery-invalid");
    }
    writeText(
      decisionsPath,
      "# Owner Decisions\n\n## Owner decision\n\n```yaml\ndecision_id: \"dec-1\"\nreceipt_id: \"OD-001\"\naction: \"owner-waive\"\ndecision_key: \"steering:memo-001\"\ntarget_revision: \"r2+hotfix\"\nbundle_id: \"evidence:run-noproto/p-noproto\"\ndecided_at: \"2026-01-01T00:00:00.000Z\"\n```\n\n",
    );
    const resolved = resolveSteeringMemo({
      harnessRoot: harness,
      runId: "run-noproto",
      planId: "p-noproto",
      memoId: "memo-001",
      disposition: "owner-waived",
      reason: "owner approved",
      ownerWaiverReceipt: "OD-001",
      ownerDecisionFile: decisionsPath,
    });
    expect(resolved.memo.status).toBe("resolved");
    expect(resolved.memo.disposition).toBe("owner-waived");
  });
});
