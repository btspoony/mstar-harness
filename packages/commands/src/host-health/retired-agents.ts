import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agyAgentsRoot } from "./agy.js";
import type { DoctorScope } from "./doctor-targets.js";

export type RetiredShell = {
  label: string;
  managed: (text: string) => boolean;
};

function statIfPresent(target: string) {
  try {
    return fs.lstatSync(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function checkParent(target: string): void {
  const parent = path.dirname(target);
  const stat = statIfPresent(parent);
  if (stat && !stat.isDirectory()) throw new Error(`Agent directory must be a real directory: ${parent}`);
}

function legacyAgyQcRoutingBody(roleId: string, reviewerIndex: number, focus: string, reportSuffix: string): string {
  return `You are the Morning Star \`${roleId}\` role with parameters \`role_id=${roleId}\`, \`reviewer_index=${reviewerIndex}\`, \`focus=${focus}\`, \`report_suffix=${reportSuffix}\`.
This Antigravity custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect \`agy\` and read \`references/host-quirks.md\` (\u00a7 \`agy\`).
3. Load \`mstar-roles\` and read \`references/qc-specialist-shared.md\`.
4. Follow the Assignment's \`delegation\`, \`working_branch\`, and read-only/writable boundaries strictly.

Review only the assigned scope. Produce the QC report and Completion Report v2 required by the Assignment.
Do not modify implementation code or spawn other roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.`;
}

function legacyAgyQualityShell(name: string, description: string, tools: readonly string[], body: string): string {
  return `---
name: ${name}
description: "${description}"
subagent: true
mainAgent: false
model: inherit
tools:
${tools.map((tool) => `  - ${tool}`).join("\n")}
---

${body}`;
}

const LEGACY_CODEX_QA_SHELL = /^name = "qa-engineer"\r?\ndescription = "Morning Star QA Engineer: (?:tiered L4 acceptance \(DoD mapping, residual verify, report-only\); dispatched when PM sets QA gate mandatory\.|test planning, automated tests, verification evidence, and acceptance validation\.)"\r?\ndeveloper_instructions = """\r?\nYou are the Morning Star `qa-engineer` role\.\r?\nThis Codex custom agent file is a thin routing shell, not the full role prompt\.\r?\n\r?\nMandatory first steps:\r?\n1\. Load `mstar-harness-core`\.\r?\n2\. Load `mstar-host`; detect Codex and read `references\/codex\.md`\.\r?\n3\. Load `mstar-roles` and read `references\/qa-engineer\.md`\.\r?\n\r?\nExecute the assigned QA scope personally and return Completion Report v2 with reproducible evidence\.\r?\nDo not spawn dev or QC roles unless the Assignment explicitly says `Delegation: allowed \(\.\.\.\)`\.\r?\n"""\r?\n?$/;

const LEGACY_CODEX_PRODUCT_SHELLS = new Set(
  [
    `name = "product-manager"
description = "Morning Star Product Manager: requirements, product planning, user research, and product-facing documents."
developer_instructions = "Use the drt skill and act as product-manager."`,
    `name = "product-manager"
description = "Morning Star Product Manager: requirements, product planning, user research, and product-facing documents."
developer_instructions = """
You are the Morning Star \`product-manager\` role.
This Codex custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect Codex and read \`references/codex.md\`.
3. Load \`mstar-roles\` and read \`references/product-manager.md\`.

Execute the assigned product work in this session and return Completion Report v2.
Do not spawn other roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.
"""`,
    `name = "product-manager"
description = "Morning Star Product Manager: requirements, product planning, user research, and product-facing documents."
developer_instructions = """
You are the Morning Star \`product-manager\` role.
This Codex custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect Codex and read \`references/host-quirks.md\` (\u00a7 \`codex\`).
3. Load \`mstar-roles\` and read \`references/product-manager.md\`.

Execute the assigned product work in this session and return Completion Report v2.
Do not spawn other roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.
"""`,
  ].map((text) => text.replace(/\r\n/g, "\n").trimEnd()),
);

const LEGACY_CODEX_QC3_SHELLS = new Set(
  [
    `name = "qc-specialist-3"
description = "Morning Star QC Reviewer 3: performance, reliability, and structured review reporting."
developer_instructions = "Use the drt skill and act as qc-specialist-3."`,
    `name = "qc-specialist-3"
description = "Morning Star QC Reviewer 3: performance, reliability, and structured review reporting."
developer_instructions = """
You are the Morning Star \`qc-specialist-3\` role with parameters \`role_id=qc-specialist-3\`, \`reviewer_index=3\`, \`focus=performance_reliability\`, \`report_suffix=qc3\`.
This Codex custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect Codex and read \`references/host-quirks.md\` (\u00a7 \`codex\`).
3. Load \`mstar-roles\` and read \`references/qc-specialist-shared.md\`.

Review only the assigned scope. Produce the QC report and Completion Report v2 required by the Assignment.
Do not modify implementation code or spawn other roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.
"""`,
    `name = "qc-specialist-3"
description = "Morning Star QC Reviewer 3: performance, reliability, and structured review reporting."
developer_instructions = """
You are the Morning Star \`qc-specialist-3\` role with parameters \`role_id=qc-specialist-3\`, \`reviewer_index=3\`, \`focus=performance_reliability\`, \`report_suffix=qc3\`.
This Codex custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect Codex and read \`references/codex.md\`.
3. Load \`mstar-roles\` and read \`references/qc-specialist-shared.md\`.

Review only the assigned scope. Produce the QC report and Completion Report v2 required by the Assignment.
Do not modify implementation code or spawn other roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.
"""`,
  ].map((text) => text.replace(/\r\n/g, "\n").trimEnd()),
);

const LEGACY_CODEX_QC_SHELLS = new Set(
  [
    `name = "qc-specialist"
description = "Morning Star QC Reviewer 1: architecture, contracts, maintainability risk, and structured review reporting."
developer_instructions = "Use the drt skill and act as qc-specialist."`,
    `name = "qc-specialist"
description = "Morning Star QC Reviewer 1: architecture coherence, maintainability risk, and structured review reporting."
developer_instructions = """
You are the Morning Star \`qc-specialist\` role with parameters \`role_id=qc-specialist\`, \`reviewer_index=1\`, \`focus=architecture_maintainability\`, \`report_suffix=qc1\`.
This Codex custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect Codex and read \`references/codex.md\`.
3. Load \`mstar-roles\` and read \`references/qc-specialist-shared.md\`.

Review only the assigned scope. Produce the QC report and Completion Report v2 required by the Assignment.
Do not modify implementation code or spawn other roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.
"""`,
    `name = "qc-specialist"
description = "Morning Star QC Reviewer 1: architecture coherence, maintainability risk, and structured review reporting."
developer_instructions = """
You are the Morning Star \`qc-specialist\` role with parameters \`role_id=qc-specialist\`, \`reviewer_index=1\`, \`focus=architecture_maintainability\`, \`report_suffix=qc1\`.
This Codex custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect Codex and read \`references/host-quirks.md\` (\u00a7 \`codex\`).
3. Load \`mstar-roles\` and read \`references/qc-specialist-shared.md\`.

Review only the assigned scope. Produce the QC report and Completion Report v2 required by the Assignment.
Do not modify implementation code or spawn other roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.
"""`,
    `name = "qc-specialist-2"
description = "Morning Star QC Reviewer 2: security, correctness, concurrency, reliability risk, and structured review reporting."
developer_instructions = "Use the drt skill and act as qc-specialist-2."`,
    `name = "qc-specialist-2"
description = "Morning Star QC Reviewer 2: security, correctness, and structured review reporting."
developer_instructions = """
You are the Morning Star \`qc-specialist-2\` role with parameters \`role_id=qc-specialist-2\`, \`reviewer_index=2\`, \`focus=security_correctness\`, \`report_suffix=qc2\`.
This Codex custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect Codex and read \`references/codex.md\`.
3. Load \`mstar-roles\` and read \`references/qc-specialist-shared.md\`.

Review only the assigned scope. Produce the QC report and Completion Report v2 required by the Assignment.
Do not modify implementation code or spawn other roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.
"""`,
    `name = "qc-specialist-2"
description = "Morning Star QC Reviewer 2: security, correctness, and structured review reporting."
developer_instructions = """
You are the Morning Star \`qc-specialist-2\` role with parameters \`role_id=qc-specialist-2\`, \`reviewer_index=2\`, \`focus=security_correctness\`, \`report_suffix=qc2\`.
This Codex custom agent file is a thin routing shell, not the full role prompt.

Mandatory first steps:
1. Load \`mstar-harness-core\`.
2. Load \`mstar-host\`; detect Codex and read \`references/host-quirks.md\` (\u00a7 \`codex\`).
3. Load \`mstar-roles\` and read \`references/qc-specialist-shared.md\`.

Review only the assigned scope. Produce the QC report and Completion Report v2 required by the Assignment.
Do not modify implementation code or spawn other roles unless the Assignment explicitly says \`Delegation: allowed (...)\`.
"""`,
  ].map((text) => text.replace(/\r\n/g, "\n").trimEnd()),
);

const LEGACY_AGY_PRODUCT_SHELLS = new Set(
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

const LEGACY_AGY_QC3_SHELLS = new Set(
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


const LEGACY_AGY_QC_SHELLS = new Set(
  [
    legacyAgyQualityShell("qc-specialist", "Quality Control Specialist (Reviewer #1) - code review (diff, logic, maintainability). Not a test runner.", ["read_file", "write_file", "edit_file", "run_command"], legacyAgyQcRoutingBody("qc-specialist", 1, "architecture_maintainability", "qc1")),
    legacyAgyQualityShell("qc-specialist", "Quality Control Specialist (Reviewer #1) - code review (diff, logic, maintainability). Not a test runner.", ["read_file", "write_file", "edit_file", "run_command"], "Use the drt skill and act as qc-specialist."),
    legacyAgyQualityShell("qc-specialist", "Quality Control Specialist (Reviewer #1) - code review (diff, logic, maintainability). Not a test runner.", ["read_file"], "Use the drt skill and act as qc-specialist."),
    legacyAgyQualityShell("qc-specialist", "Quality Control Specialist (Reviewer #1) - code review (architecture, contracts, maintainability). Not a test runner.", ["read_file"], "Use the drt skill and act as qc-specialist."),
    legacyAgyQualityShell("qc-specialist-2", "Quality Control Specialist (Reviewer #2) - code review (diff, logic, security/correctness). Not a test runner.", ["read_file", "write_file", "edit_file", "run_command"], legacyAgyQcRoutingBody("qc-specialist-2", 2, "security_correctness", "qc2")),
    legacyAgyQualityShell("qc-specialist-2", "Quality Control Specialist (Reviewer #2) - code review (diff, logic, security/correctness). Not a test runner.", ["read_file", "write_file", "edit_file", "run_command"], "Use the drt skill and act as qc-specialist-2."),
    legacyAgyQualityShell("qc-specialist-2", "Quality Control Specialist (Reviewer #2) - code review (diff, logic, security/correctness). Not a test runner.", ["read_file"], "Use the drt skill and act as qc-specialist-2."),
    legacyAgyQualityShell("qc-specialist-2", "Quality Control Specialist (Reviewer #2) - code review (security, correctness, concurrency, reliability). Not a test runner.", ["read_file"], "Use the drt skill and act as qc-specialist-2."),
  ].map((text) => text.replace(/\r\n/g, "\n").trimEnd()),
);

const LEGACY_AGY_QA_SHELLS = new Set(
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

export const CODEX_RETIRED_QA: RetiredShell = {
  label: "QA agent",
  managed: (text) => LEGACY_CODEX_QA_SHELL.test(text),
};
export const CODEX_RETIRED_PRODUCT: RetiredShell = {
  label: "product agent",
  managed: (text) => LEGACY_CODEX_PRODUCT_SHELLS.has(text.replace(/\r\n/g, "\n").trimEnd()),
};
export const CODEX_RETIRED_QC3: RetiredShell = {
  label: "QC-3 agent",
  managed: (text) => LEGACY_CODEX_QC3_SHELLS.has(text.replace(/\r\n/g, "\n").trimEnd()),
};
export const CODEX_RETIRED_QC: RetiredShell = {
  label: "QC agent",
  managed: (text) => LEGACY_CODEX_QC_SHELLS.has(text.replace(/\r\n/g, "\n").trimEnd()),
};

export const AGY_RETIRED_QA: RetiredShell = {
  label: "QA agent",
  managed: (text) => LEGACY_AGY_QA_SHELLS.has(text.replace(/\r\n/g, "\n").trimEnd()),
};
export const AGY_RETIRED_PRODUCT: RetiredShell = {
  label: "product agent",
  managed: (text) => LEGACY_AGY_PRODUCT_SHELLS.has(text.replace(/\r\n/g, "\n").trimEnd()),
};
export const AGY_RETIRED_QC3: RetiredShell = {
  label: "QC-3 agent",
  managed: (text) => LEGACY_AGY_QC3_SHELLS.has(text.replace(/\r\n/g, "\n").trimEnd()),
};
export const AGY_RETIRED_QC: RetiredShell = {
  label: "QC agent",
  managed: (text) => LEGACY_AGY_QC_SHELLS.has(text.replace(/\r\n/g, "\n").trimEnd()),
};

/** Classify a retired agent shell path without following symlinks. */
export function inspectRetiredShell(target: string, shell: RetiredShell): "missing" | "managed" | "unknown" {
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

/** Diagnostic message when a retired agent path exists with unrecognized contents. */
export function unknownRetiredShellNote(target: string, shell: RetiredShell): string {
  return `Retired ${shell.label} has unknown ownership: ${target}. Preserved it; review and migrate any custom instructions, then move or remove this file yourself if it should no longer be selectable.`;
}

function validateRetiredShell(hostTarget: "codex" | "agy", shell: RetiredShell, target: string, scope: string): string[] {
  try {
    const status = inspectRetiredShell(target, shell);
    if (status === "missing") return [];
    if (status === "unknown") return [unknownRetiredShellNote(target, shell)];
    return [`Retired managed ${shell.label} is still selectable: ${target}. Run: mstar-harness init --target ${hostTarget} --scope ${scope}`];
  } catch (error) {
    return [`Could not inspect retired ${shell.label} ${target}: ${error instanceof Error ? error.message : String(error)}. Check the agent directory and permissions, then run: mstar-harness init --target ${hostTarget} --scope ${scope}`];
  }
}

/** Doctor check for the retired Codex QA shell. */
export function validateRetiredCodexQaAgent(target: string, scope: string): string[] {
  return validateRetiredShell("codex", CODEX_RETIRED_QA, target, scope);
}

/** Doctor check for the retired Codex product shell. */
export function validateRetiredCodexProductAgent(target: string, scope: string): string[] {
  return validateRetiredShell("codex", CODEX_RETIRED_PRODUCT, target, scope);
}

/** Doctor check for the retired Codex QC-3 shell. */
export function validateRetiredCodexQc3Agent(target: string, scope: string): string[] {
  return validateRetiredShell("codex", CODEX_RETIRED_QC3, target, scope);
}

/** Doctor check for the retired Codex QC shells. */
export function validateRetiredCodexQcAgent(target: string, scope: string): string[] {
  return validateRetiredShell("codex", CODEX_RETIRED_QC, target, scope);
}

/** Doctor check for the retired Antigravity QA shell. */
export function validateRetiredAgyQaAgent(target: string, scope: string): string[] {
  return validateRetiredShell("agy", AGY_RETIRED_QA, target, scope);
}

/** Doctor check for the retired Antigravity product shell. */
export function validateRetiredAgyProductAgent(target: string, scope: string): string[] {
  return validateRetiredShell("agy", AGY_RETIRED_PRODUCT, target, scope);
}

/** Doctor check for the retired Antigravity QC-3 shell. */
export function validateRetiredAgyQc3Agent(target: string, scope: string): string[] {
  return validateRetiredShell("agy", AGY_RETIRED_QC3, target, scope);
}

/** Doctor check for the retired Antigravity QC shells. */
export function validateRetiredAgyQcAgent(target: string, scope: string): string[] {
  return validateRetiredShell("agy", AGY_RETIRED_QC, target, scope);
}

/**
 * Collect retired-agent findings shared by CLI and MCP `doctor` runs.
 * see docs/adr/implemented/process/2026-12-14-product-capabilities-in-pm.md
 */
export function collectRetiredAgentFindings(
  target: string,
  scope: DoctorScope,
  projectRoot: string,
  home: string = os.homedir(),
): string[] {
  if (target === "codex") {
    const agentsDir = scope === "global"
      ? path.join(home, ".codex", "agents")
      : path.join(projectRoot, ".codex", "agents");
    return [
      ...validateRetiredCodexQaAgent(path.join(agentsDir, "qa-engineer.toml"), scope),
      ...validateRetiredCodexProductAgent(path.join(agentsDir, "product-manager.toml"), scope),
      ...validateRetiredCodexQc3Agent(path.join(agentsDir, "qc-specialist-3.toml"), scope),
      ...validateRetiredCodexQcAgent(path.join(agentsDir, "qc-specialist.toml"), scope),
      ...validateRetiredCodexQcAgent(path.join(agentsDir, "qc-specialist-2.toml"), scope),
    ];
  }
  if (target === "agy") {
    const agentsDir = scope === "global"
      ? agyAgentsRoot(home)
      : path.join(projectRoot, ".agents", "agents");
    return [
      ...validateRetiredAgyQaAgent(path.join(agentsDir, "qa-engineer.md"), scope),
      ...validateRetiredAgyProductAgent(path.join(agentsDir, "product-manager.md"), scope),
      ...validateRetiredAgyQc3Agent(path.join(agentsDir, "qc-specialist-3.md"), scope),
      ...validateRetiredAgyQcAgent(path.join(agentsDir, "qc-specialist.md"), scope),
      ...validateRetiredAgyQcAgent(path.join(agentsDir, "qc-specialist-2.md"), scope),
    ];
  }
  return [];
}
