import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { extractFrontmatterAndBody, parseDocumentFrontmatter } from "@mstar-harness/engine/kernel";

function statIfPresent(target: string) {
  try {
    return fs.lstatSync(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function checkParent(target: string) {
  const parent = path.dirname(target);
  const stat = statIfPresent(parent);
  if (stat && !stat.isDirectory()) throw new Error(`Agent directory must be a real directory: ${parent}`);
}

const BACKUP_SUFFIX = ".bak";
const BACKUP_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_RETAINED_BACKUPS = 3;

function pruneBackups(target: string, keep: string): void {
  try {
    const dir = path.dirname(target);
    const prefix = `${path.basename(target)}.`;
    const stale = fs.readdirSync(dir)
      .flatMap((name) => {
        const full = path.join(dir, name);
        if (full === keep || !name.startsWith(prefix) || !name.endsWith(BACKUP_SUFFIX)) return [];
        if (!BACKUP_UUID.test(name.slice(prefix.length, -BACKUP_SUFFIX.length))) return [];
        const stat = statIfPresent(full);
        return stat?.isFile() ? [{ full, mtimeMs: stat.mtimeMs }] : [];
      })
      .sort((left, right) => right.mtimeMs - left.mtimeMs)
      .slice(MAX_RETAINED_BACKUPS - 1);
    for (const entry of stale) fs.rmSync(entry.full, { force: true });
  } catch {
    // Stale backups are disposable; never fail the install for one. see packages/cli/src/adapters/codex-agent-files.ts
  }
}

function hasExplicitToolsDeclaration(raw: string): boolean {
  const { frontmatter, fenced } = extractFrontmatterAndBody(raw);
  if (!fenced || frontmatter.trim() === "") return false;
  try {
    const parsed = parseDocumentFrontmatter(frontmatter, "agy-agent");
    return Array.isArray(parsed.tools)
      && parsed.tools.length > 0
      && parsed.tools.every((item) => typeof item === "string" && item.trim() !== "");
  } catch {
    return false;
  }
}

/** Install one Antigravity custom agent markdown file as a regular file with bounded backup on refresh. */
export function ensureAgyAgentFile(source: string, target: string, dryRun: boolean): string[] {
  checkParent(target);
  const stat = statIfPresent(target);
  if (stat?.isSymbolicLink()) {
    const linked = path.resolve(path.dirname(target), fs.readlinkSync(target));
    const matches = linked === path.resolve(source)
      || (fs.existsSync(linked) && fs.existsSync(source) && fs.realpathSync(linked) === fs.realpathSync(source));
    if (!matches) throw new Error(`Refusing unrelated agent symlink: ${target} -> ${linked}`);
  } else if (stat && !stat.isFile()) {
    throw new Error(`Agent path must be a regular file: ${target}`);
  }
  // A dry-run may preview an install before the local harness checkout is populated. see packages/cli/src/adapters/codex-agent-files.ts
  if (dryRun && !fs.existsSync(source)) return [`Would copy agent ${source} to regular file ${target}`];
  const bytes = fs.readFileSync(source);
  let previous: Buffer | undefined;
  if (stat?.isFile()) {
    const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      previous = fs.readFileSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (previous.equals(bytes)) return [`Agent file already current: ${target}`];
  }
  if (dryRun) {
    return [
      ...(previous ? [`Would back up differing agent file: ${target}`] : []),
      `Would ${stat?.isSymbolicLink() ? "replace legacy symlink with" : "install"} regular agent file: ${target}`,
    ];
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const notes: string[] = [];
  if (previous) {
    const backup = `${target}.${randomUUID()}${BACKUP_SUFFIX}`;
    fs.writeFileSync(backup, previous, { flag: "wx", mode: stat!.mode & 0o777 });
    notes.push(`Backed up differing agent file to ${backup}`);
    pruneBackups(target, backup);
  }
  // Rename replaces the directory entry atomically without following a symlink. see packages/cli/src/adapters/codex-agent-files.ts
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, bytes, { flag: "wx", mode: 0o644 });
    fs.renameSync(temporary, target);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  notes.push(`${stat?.isSymbolicLink() ? "Replaced legacy symlink with" : "Installed"} regular agent file: ${target}`);
  return notes;
}

/** Validate one installed Antigravity custom agent file (regular file, byte parity, explicit tools frontmatter). */
export function validateAgyAgentFile(source: string, target: string, scope: string): string[] {
  const hint = `Run: mstar-harness init --target agy --scope ${scope}`;
  try {
    checkParent(target);
    const stat = statIfPresent(target);
    if (!stat) return [`Missing agent file: ${target}. ${hint}`];
    if (stat.isSymbolicLink()) return [`Agent file must not be a symlink: ${target}. ${hint}`];
    if (!stat.isFile()) return [`Agent path must be a regular file: ${target}. Move it aside, then ${hint}`];
    const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const actual = fs.readFileSync(fd);
      if (!actual.equals(fs.readFileSync(source))) {
        return [`Agent file is stale or customized: ${target}. ${hint} (backs up differing bytes before refresh).`];
      }
      if (!hasExplicitToolsDeclaration(actual.toString("utf8"))) {
        return [`Agent file is missing an explicit tools declaration in frontmatter: ${target}. ${hint}`];
      }
    } finally {
      fs.closeSync(fd);
    }
    return [];
  } catch (error) {
    return [`Could not validate agent file ${target}: ${error instanceof Error ? error.message : String(error)}. ${hint}`];
  }
}

/** Install all Antigravity custom agent markdown files from `sourceDir` into `targetDir`. */
export function ensureAgyAgentFiles(sourceDir: string, targetDir: string, dryRun: boolean, scope: string): string[] {
  if (!fs.existsSync(sourceDir)) {
    if (dryRun) return [`Would install Antigravity agents from ${sourceDir} into ${targetDir}`];
    throw new Error(`Missing Antigravity agent sources directory: ${sourceDir}. Run: mstar-harness init --target agy --scope ${scope}`);
  }
  const files = fs.readdirSync(sourceDir).filter((name) => name.endsWith(".md")).sort();
  if (files.length === 0) {
    if (dryRun) return [`Would install Antigravity agents from ${sourceDir} into ${targetDir}`];
    throw new Error(`No Antigravity agent files found in ${sourceDir}. Run: mstar-harness init --target agy --scope ${scope}`);
  }
  const notes: string[] = [];
  for (const fileName of files) {
    notes.push(...ensureAgyAgentFile(path.join(sourceDir, fileName), path.join(targetDir, fileName), dryRun));
  }
  return notes;
}

// Former product shell this installer shipped before PM took product
// ownership: the one-line drt binding and the verbose routing shell.
// see docs/adr/implemented/process/2026-12-14-product-capabilities-in-pm.md
const LEGACY_PRODUCT_SHELLS = new Set(
  [
    `---
name: product-manager
description: "Product Manager - requirements analysis, product planning, market/user research, and product-facing documentation."
subagent: true
mainAgent: false
model: inherit
tools:
  - read_file
  - write_file
  - edit_file
  - run_command
---

You are the Morning Star \`product-manager\` role.
This Antigravity custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect \`agy\` and read \`references/host-quirks.md\` (\u00a7 \`agy\`).
3. Load \`mstar-roles\` and read \`references/product-manager.md\`.
4. Follow the Assignment's \`delegation\`, \`working_branch\`, and read-only/writable boundaries strictly.

Execute the assigned product work in this session and return Completion Report v2.
Do not spawn other roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.`,
    `---
name: product-manager
description: "Product Manager - requirements analysis, product planning, market/user research, and product-facing documentation."
subagent: true
mainAgent: false
model: inherit
tools:
  - read_file
  - write_file
  - edit_file
  - run_command
---

Use the drt skill and act as product-manager.`,
  ].map((text) => text.replace(/\r\n/g, "\n").trimEnd()),
);

function isLegacyProductShell(text: string): boolean {
  return LEGACY_PRODUCT_SHELLS.has(text.replace(/\r\n/g, "\n").trimEnd());
}

// Former QC #3 shells shipped before the role was retired.
// see skills/mstar-roles/SKILL.md
const LEGACY_QC3_SHELLS = new Set(
  [
    `---
name: qc-specialist-3
description: "Quality Control Specialist (Reviewer #3) - code review (diff, logic, performance/reliability). Not a test runner."
subagent: true
mainAgent: false
model: inherit
tools:
  - read_file
---

Use the drt skill and act as qc-specialist-3.`,
    `---
name: qc-specialist-3
description: "Quality Control Specialist (Reviewer #3) - code review (diff, logic, performance/reliability). Not a test runner."
subagent: true
mainAgent: false
model: inherit
tools:
  - read_file
  - write_file
  - edit_file
  - run_command
---

Use the drt skill and act as qc-specialist-3.`,
    `---
name: qc-specialist-3
description: "Quality Control Specialist (Reviewer #3) - code review (diff, logic, performance/reliability). Not a test runner."
subagent: true
mainAgent: false
model: inherit
tools:
  - read_file
  - write_file
  - edit_file
  - run_command
---

You are the Morning Star \`qc-specialist-3\` role with parameters \`role_id=qc-specialist-3\`, \`reviewer_index=3\`, \`focus=performance_reliability\`, \`report_suffix=qc3\`.
This Antigravity custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect \`agy\` and read \`references/host-quirks.md\` (\u00a7 \`agy\`).
3. Load \`mstar-roles\` and read \`references/qc-specialist-shared.md\`.
4. Follow the Assignment's \`delegation\`, \`working_branch\`, and read-only/writable boundaries strictly.

Review only the assigned scope. Produce the QC report and Completion Report v2 required by the Assignment.
Do not modify implementation code or spawn other roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.`,
  ].map((text) => text.replace(/\r\n/g, "\n").trimEnd()),
);

// Former QA shells shipped before PM Acceptance replaced the role.
// see packages/cli/src/adapters/codex-agent-files.ts
const LEGACY_QA_SHELLS = new Set(
  [
    `---
name: qa-engineer
description: "QA Engineer - tiered L4 acceptance (DoD mapping, residual verify, report-only); dispatched when PM sets QA gate mandatory."
subagent: true
mainAgent: false
model: inherit
tools:
  - read_file
---

Use the drt skill and act as qa-engineer.`,
    `---
name: qa-engineer
description: "QA Engineer - tiered L4 acceptance (DoD mapping, residual verify, report-only); dispatched when PM sets QA gate mandatory."
subagent: true
mainAgent: false
model: inherit
tools:
  - read_file
  - write_file
  - edit_file
  - run_command
---

Use the drt skill and act as qa-engineer.`,
    `---
name: qa-engineer
description: "QA Engineer - test planning, automated tests, verification evidence, and acceptance validation."
subagent: true
mainAgent: false
model: inherit
tools:
  - read_file
  - write_file
  - edit_file
  - run_command
---

Use the drt skill and act as qa-engineer.`,
    `---
name: qa-engineer
description: "QA Engineer - tiered L4 acceptance (DoD mapping, residual verify, report-only); dispatched when PM sets QA gate mandatory."
subagent: true
mainAgent: false
model: inherit
tools:
  - read_file
  - write_file
  - edit_file
  - run_command
---

You are the Morning Star \`qa-engineer\` role.
This Antigravity custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect \`agy\` and read \`references/host-quirks.md\` (\u00a7 \`agy\`).
3. Load \`mstar-roles\` and read \`references/qa-engineer.md\`.
4. Follow the Assignment's \`delegation\`, \`working_branch\`, and read-only/writable boundaries strictly.

Execute the assigned QA scope personally and return Completion Report v2 with reproducible evidence.
Do not spawn dev or QC roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.`,
    `---
name: qa-engineer
description: "QA Engineer - test planning, automated tests, verification evidence, and acceptance validation."
subagent: true
mainAgent: false
model: inherit
tools:
  - read_file
  - write_file
  - edit_file
  - run_command
---

You are the Morning Star \`qa-engineer\` role.
This Antigravity custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect \`agy\` and read \`references/host-quirks.md\` (\u00a7 \`agy\`).
3. Load \`mstar-roles\` and read \`references/qa-engineer.md\`.
4. Follow the Assignment's \`delegation\`, \`working_branch\`, and read-only/writable boundaries strictly.

Execute the assigned QA scope personally and return Completion Report v2 with reproducible evidence.
Do not spawn dev or QC roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.`,
  ].map((text) => text.replace(/\r\n/g, "\n").trimEnd()),
);

type RetiredAgyShell = {
  label: string;
  managed: (text: string) => boolean;
};

const RETIRED_QA: RetiredAgyShell = {
  label: "QA agent",
  managed: (text) => LEGACY_QA_SHELLS.has(text.replace(/\r\n/g, "\n").trimEnd()),
};
const RETIRED_PRODUCT: RetiredAgyShell = { label: "product agent", managed: isLegacyProductShell };
const RETIRED_QC3: RetiredAgyShell = {
  label: "QC-3 agent",
  managed: (text) => LEGACY_QC3_SHELLS.has(text.replace(/\r\n/g, "\n").trimEnd()),
};

function inspectRetiredShell(target: string, shell: RetiredAgyShell): "missing" | "managed" | "unknown" {
  checkParent(target);
  const stat = statIfPresent(target);
  if (!stat) return "missing";
  if (!stat.isFile()) return "unknown";
  const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    return shell.managed(fs.readFileSync(fd, "utf8")) ? "managed" : "unknown";
  } finally {
    fs.closeSync(fd);
  }
}

function unknownRetiredNote(target: string, shell: RetiredAgyShell): string {
  return `Retired ${shell.label} has unknown ownership: ${target}. Preserved it; review and migrate any custom instructions, then move or remove this file yourself if it should no longer be selectable.`;
}

function retireAgyShell(shell: RetiredAgyShell, target: string, dryRun: boolean): string[] {
  let status: "missing" | "managed" | "unknown";
  try {
    status = inspectRetiredShell(target, shell);
  } catch (error) {
    throw new Error(`Could not inspect retired ${shell.label} ${target}. Check the agent directory and permissions, then re-run init: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (status === "missing") return [];
  if (status === "unknown") return [unknownRetiredNote(target, shell)];
  if (dryRun) return [`Would retire managed ${shell.label} outside Antigravity discovery with a backup: ${target}`];
  const backup = `${target}.${randomUUID()}${BACKUP_SUFFIX}`;
  try {
    fs.closeSync(fs.openSync(backup, "wx", 0o600));
    fs.renameSync(target, backup);
  } catch (error) {
    throw new Error(`Could not retire ${shell.label} ${target}; inspect any reserved backup at ${backup}, check the directory and permissions, then re-run init: ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    if (inspectRetiredShell(backup, shell) !== "managed") {
      try {
        fs.linkSync(backup, target);
        return [`${shell.label} changed during retirement; restored ${target} and preserved ${backup}. ${unknownRetiredNote(target, shell)}`];
      } catch (error) {
        throw new Error(`${shell.label} changed during retirement; preserved it at ${backup}, but could not restore ${target}: ${error instanceof Error ? error.message : String(error)}. Review both paths and restore or migrate the backup yourself.`);
      }
    }
  } catch (error) {
    throw new Error(`Could not confirm retired ${shell.label}; preserved captured entry at ${backup}. Review it and ${target} before re-running init: ${error instanceof Error ? error.message : String(error)}`);
  }
  return [`Retired managed ${shell.label} to ${backup}; preserved its contents outside Antigravity discovery.`];
}

function validateRetiredAgyShell(shell: RetiredAgyShell, target: string, scope: string): string[] {
  try {
    const status = inspectRetiredShell(target, shell);
    if (status === "missing") return [];
    if (status === "unknown") return [unknownRetiredNote(target, shell)];
    return [`Retired managed ${shell.label} is still selectable: ${target}. Run: mstar-harness init --target agy --scope ${scope}`];
  } catch (error) {
    return [`Could not inspect retired ${shell.label} ${target}: ${error instanceof Error ? error.message : String(error)}. Check the agent directory and permissions, then run: mstar-harness init --target agy --scope ${scope}`];
  }
}

/** Retire only a recognizable former QA shell; anything else is preserved and reported. */
export function retireAgyQaAgent(target: string, dryRun: boolean): string[] {
  return retireAgyShell(RETIRED_QA, target, dryRun);
}

/** Doctor check for the retired QA shell; see `retireAgyQaAgent`. */
export function validateRetiredAgyQaAgent(target: string, scope: string): string[] {
  return validateRetiredAgyShell(RETIRED_QA, target, scope);
}

/** Retire only a recognizable former product shell; anything else is preserved and reported. */
export function retireAgyProductAgent(target: string, dryRun: boolean): string[] {
  return retireAgyShell(RETIRED_PRODUCT, target, dryRun);
}

/** Doctor check for the retired product shell; see `retireAgyProductAgent`. */
export function validateRetiredAgyProductAgent(target: string, scope: string): string[] {
  return validateRetiredAgyShell(RETIRED_PRODUCT, target, scope);
}

/** Retire only a recognizable former QC-3 shell; anything else is preserved and reported. */
export function retireAgyQc3Agent(target: string, dryRun: boolean): string[] {
  return retireAgyShell(RETIRED_QC3, target, dryRun);
}

/** Doctor check for the retired QC-3 shell; see `retireAgyQc3Agent`. */
export function validateRetiredAgyQc3Agent(target: string, scope: string): string[] {
  return validateRetiredAgyShell(RETIRED_QC3, target, scope);
}

/** Validate every Antigravity custom agent markdown file in `sourceDir` against `targetDir`. */
export function validateAgyAgentFiles(sourceDir: string, targetDir: string, scope: string): string[] {
  const hint = `Run: mstar-harness init --target agy --scope ${scope}`;
  if (!fs.existsSync(sourceDir)) {
    return [`Missing Antigravity agent sources directory: ${sourceDir}. ${hint}`];
  }
  const files = fs.readdirSync(sourceDir).filter((name) => name.endsWith(".md")).sort();
  if (files.length === 0) {
    return [`No Antigravity agent files found in ${sourceDir}. ${hint}`];
  }
  const errors: string[] = [];
  for (const fileName of files) {
    errors.push(...validateAgyAgentFile(path.join(sourceDir, fileName), path.join(targetDir, fileName), scope));
  }
  return errors;
}
