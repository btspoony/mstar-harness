#!/usr/bin/env bun
// see docs/specs/tooling/tool-admission.md
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import ts from "typescript5";

export const REFUSAL_CODES = {
  recordShape: "tool-admission.record-shape",
  missingJustification: "tool-admission.missing-justification",
  duplicatePrimaryInterface: "tool-admission.duplicate-primary-interface",
  undocumentedProtected: "tool-admission.undocumented-protected",
  unknownTool: "tool-admission.unknown-tool",
  missingRecord: "tool-admission.missing-record",
  duplicateRecord: "tool-admission.duplicate-record",
  duplicateRegistration: "tool-admission.duplicate-registration",
  unscannableRegistration: "tool-admission.unscannable-registration",
  retirementMissing: "tool-admission.retirement-missing",
} as const;

export type Specialization = "boundary" | "protocol" | "measured-gain" | "pending-retirement";

export type ToolRetirement = Readonly<{ followUp: string; target: string }>;

export type ToolAdmissionRecord = Readonly<{
  id: string;
  primaryInterface: string;
  complements: string;
  specialization: Specialization;
  justification: string;
  protectedControls: readonly string[];
  routingIntents: readonly string[];
  distinction?: string;
  retirement?: ToolRetirement;
  owner: string;
  evidence: readonly string[];
}>;

export type AdmissionFinding = Readonly<{ code: string; subject: string; message: string }>;

const SPECIALIZATIONS: readonly string[] = ["boundary", "protocol", "measured-gain", "pending-retirement"];

export type PathExists = (repoRelativePath: string) => boolean;

export function createPathExists(root: string): PathExists {
  const base = resolve(root);
  let realBase: string;
  try {
    realBase = realpathSync(base);
  } catch {
    return () => false;
  }
  return (repoRelativePath) => {
    if (isAbsolute(repoRelativePath)) return false;
    const target = resolve(base, repoRelativePath);
    const inside = relative(base, target);
    if (inside === "" || inside === ".." || inside.startsWith(`..${sep}`)) return false;
    try {
      if (!statSync(target).isFile()) return false;
      const resolved = relative(realBase, realpathSync(target));
      return resolved !== "" && resolved !== ".." && !resolved.startsWith(`..${sep}`);
    } catch {
      return false;
    }
  };
}

function uniqueIntents(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const out: string[] = [];
  for (const item of value) {
    const text = nonEmptyString(item);
    if (text === undefined || !/^[a-z0-9][a-z0-9-]*$/.test(text) || out.includes(text)) return undefined;
    out.push(text);
  }
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finding(code: string, subject: string, message: string): AdmissionFinding {
  return { code, subject, message };
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function nonEmptyStrings(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const out: string[] = [];
  for (const item of value) {
    const text = nonEmptyString(item);
    if (text === undefined) return undefined;
    out.push(text);
  }
  return out;
}

function uniqueControls(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value) {
    const text = nonEmptyString(item);
    if (text === undefined || out.includes(text)) return undefined;
    out.push(text);
  }
  return out;
}

type Slot = Readonly<{ record: ToolAdmissionRecord; subject: string }>;

function readRecord(
  entry: Record<string, unknown>,
  subject: string,
  findings: AdmissionFinding[],
  pathExists: PathExists,
): ToolAdmissionRecord | undefined {
  let complete = true;

  const id = nonEmptyString(entry.id);
  if (id === undefined) {
    findings.push(finding(REFUSAL_CODES.recordShape, subject, "`id` must be the exact registered tool name"));
    complete = false;
  }

  const primaryInterface = nonEmptyString(entry.primaryInterface);
  if (primaryInterface === undefined || !/^[a-z0-9._-]+$/.test(primaryInterface)) {
    findings.push(
      finding(
        REFUSAL_CODES.recordShape,
        subject,
        "`primaryInterface` must be a stable lowercase identifier matching [a-z0-9._-]+",
      ),
    );
    complete = false;
  }

  const complements = nonEmptyString(entry.complements);
  if (complements === undefined) {
    findings.push(finding(REFUSAL_CODES.recordShape, subject, "`complements` must name the general primitive this tool extends"));
    complete = false;
  }

  const specialization = nonEmptyString(entry.specialization);
  if (specialization === undefined || !SPECIALIZATIONS.includes(specialization)) {
    findings.push(
      finding(
        REFUSAL_CODES.recordShape,
        subject,
        "`specialization` must be `boundary`, `protocol`, `measured-gain` or `pending-retirement`",
      ),
    );
    complete = false;
  }

  const justification = nonEmptyString(entry.justification);
  if (justification === undefined) {
    findings.push(
      finding(REFUSAL_CODES.missingJustification, subject, "an admitted tool must justify its specialization"),
    );
    complete = false;
  }

  let retirement: ToolRetirement | undefined;
  if (specialization === "pending-retirement") {
    const raw = isRecord(entry.retirement) ? entry.retirement : undefined;
    const followUp = nonEmptyString(raw?.followUp);
    const target = nonEmptyString(raw?.target);
    if (followUp === undefined || target === undefined) {
      findings.push(
        finding(
          REFUSAL_CODES.retirementMissing,
          subject,
          "a pending-retirement tool must record `retirement.followUp` (issue id) and `retirement.target` (replacement route)",
        ),
      );
      complete = false;
    } else {
      retirement = { followUp, target };
    }
  }

  const protectedControls = uniqueControls(entry.protectedControls);
  if (protectedControls === undefined) {
    findings.push(
      finding(REFUSAL_CODES.recordShape, subject, "`protectedControls` must be a unique, non-blank string array"),
    );
    complete = false;
  } else if (
    (specialization === "boundary" || specialization === "protocol")
    && protectedControls.length === 0
  ) {
    findings.push(
      finding(
        REFUSAL_CODES.undocumentedProtected,
        subject,
        "a boundary or protocol tool must document at least one protected control",
      ),
    );
    complete = false;
  }

  const owner = nonEmptyString(entry.owner);
  if (owner === undefined) {
    findings.push(finding(REFUSAL_CODES.recordShape, subject, "`owner` must be the registering module path"));
    complete = false;
  } else if (!pathExists(owner)) {
    findings.push(
      finding(
        REFUSAL_CODES.recordShape,
        subject,
        `\`owner\` must name a regular file inside this repository: ${owner}`,
      ),
    );
    complete = false;
  }

  const evidence = nonEmptyStrings(entry.evidence);
  if (evidence === undefined || new Set(evidence).size !== evidence.length) {
    findings.push(
      finding(REFUSAL_CODES.recordShape, subject, "`evidence` must be a non-empty, duplicate-free path array"),
    );
    complete = false;
  } else {
    const missing = evidence.filter((path) => !pathExists(path));
    if (missing.length > 0) {
      findings.push(
        finding(REFUSAL_CODES.recordShape, subject, `\`evidence\` must name regular files inside this repository: ${missing.join(", ")}`),
      );
      complete = false;
    }
  }

  const routingIntents = uniqueIntents(entry.routingIntents);
  if (routingIntents === undefined) {
    findings.push(
      finding(
        REFUSAL_CODES.recordShape,
        subject,
        "`routingIntents` must be a non-empty, duplicate-free list of lowercase intent ids",
      ),
    );
    complete = false;
  }

  const distinction = entry.distinction === undefined ? undefined : nonEmptyString(entry.distinction);
  if (entry.distinction !== undefined && distinction === undefined) {
    findings.push(finding(REFUSAL_CODES.recordShape, subject, "`distinction` must be a non-blank string when present"));
    complete = false;
  }

  if (!complete) return undefined;
  return {
    id: id as string,
    primaryInterface: primaryInterface as string,
    complements: complements as string,
    specialization: specialization as Specialization,
    justification: justification as string,
    protectedControls: protectedControls as string[],
    routingIntents: routingIntents as string[],
    ...(distinction === undefined ? {} : { distinction }),
    ...(retirement === undefined ? {} : { retirement }),
    owner: owner as string,
    evidence: evidence as string[],
  };
}

export function validateAdmission(
  records: unknown,
  canonicalIds: readonly string[],
  pathExists: PathExists,
): AdmissionFinding[] {
  if (!Array.isArray(records)) {
    return [finding(REFUSAL_CODES.recordShape, "records", "the inventory must carry a `records` array")];
  }

  const findings: AdmissionFinding[] = [];
  const slots: Slot[] = [];
  const inventoryIds: Array<Readonly<{ id: string; subject: string }>> = [];
  records.forEach((entry, index) => {
    const subject = `records[${index}]`;
    if (!isRecord(entry)) {
      findings.push(finding(REFUSAL_CODES.recordShape, subject, "each record must be an object"));
      return;
    }
    const id = nonEmptyString(entry.id);
    if (id !== undefined) inventoryIds.push({ id, subject });
    const record = readRecord(entry, subject, findings, pathExists);
    if (record !== undefined) slots.push({ record, subject });
  });

  const recordedAt = new Map<string, string>();
  for (const { id, subject } of inventoryIds) {
    const earlier = recordedAt.get(id);
    if (earlier !== undefined) {
      findings.push(finding(REFUSAL_CODES.duplicateRecord, subject, `\`${id}\` is already recorded at ${earlier}`));
    } else {
      recordedAt.set(id, subject);
    }
  }

  const byInterface = new Map<string, Slot[]>();
  for (const slot of slots) {
    const group = byInterface.get(slot.record.primaryInterface) ?? [];
    group.push(slot);
    byInterface.set(slot.record.primaryInterface, group);
  }
  for (const [primaryInterface, group] of byInterface) {
    if (group.length < 2) continue;
    const distinctions = new Map<string, string>();
    for (const { record, subject } of group) {
      if (record.distinction === undefined) {
        findings.push(
          finding(
            REFUSAL_CODES.duplicatePrimaryInterface,
            subject,
            `\`${primaryInterface}\` is claimed by ${group.length} tools; state a \`distinction\``,
          ),
        );
        continue;
      }
      const earlier = distinctions.get(record.distinction);
      if (earlier !== undefined) {
        findings.push(
          finding(
            REFUSAL_CODES.duplicatePrimaryInterface,
            subject,
            `\`${primaryInterface}\` distinction repeats the one at ${earlier}`,
          ),
        );
      } else {
        distinctions.set(record.distinction, subject);
      }
    }
  }

  const canonical = new Set(canonicalIds);
  for (const { record, subject } of slots) {
    if (!canonical.has(record.id)) {
      findings.push(
        finding(
          REFUSAL_CODES.unknownTool,
          subject,
          `\`${record.id}\` is not registered under packages/omp/src or packages/dsh/src`,
        ),
      );
    }
  }

  const recorded = new Set(inventoryIds.map((entry) => entry.id));
  for (const id of canonical) {
    if (!recorded.has(id)) {
      findings.push(finding(REFUSAL_CODES.missingRecord, id, "a registered specialized tool has no admission record"));
    }
  }

  return findings;
}

type RegistrationKind = "registerTool" | "defineTool";
type ScannedCall = Readonly<{ call: ts.CallExpression; kind: RegistrationKind }>;

/** An element access counts as a registration only on the host `pi` object; see docs/specs/tooling/tool-admission.md. */
function isRegistrationElementAccess(callee: ts.ElementAccessExpression): boolean {
  const object = callee.expression;
  return ts.isIdentifier(object) && object.text === "pi";
}

function scanToolCalls(file: string, text: string): ScannedCall[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const calls: ScannedCall[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const calleeName = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : undefined;
      if (calleeName === "registerTool" || calleeName === "defineTool") {
        calls.push({ call: node, kind: calleeName });
      } else if (ts.isElementAccessExpression(callee) && isRegistrationElementAccess(callee)) {
        calls.push({ call: node, kind: "registerTool" });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return calls;
}

/** An element-access callee is readable only through the inline `registerTool` key; see docs/specs/tooling/tool-admission.md. */
function isReadableRegisterToolCallee(callee: ts.Expression): boolean {
  return ts.isElementAccessExpression(callee)
    && ts.isStringLiteral(callee.argumentExpression)
    && callee.argumentExpression.text === "registerTool";
}

export function scanToolRegistrations(
  sources: readonly Readonly<{ file: string; text: string }>[],
): { ids: string[]; findings: AdmissionFinding[] } {
  const ids: string[] = [];
  const findings: AdmissionFinding[] = [];
  const registered = new Map<string, Readonly<{ file: string; kind: RegistrationKind }>>();

  const record = (id: string, file: string, kind: RegistrationKind): void => {
    const earlier = registered.get(id);
    if (earlier !== undefined) {
      // Same-module defineTool descriptors are fallback variants of one tool; see docs/specs/tooling/tool-admission.md.
      if (kind === "defineTool" && earlier.kind === "defineTool" && earlier.file === file) return;
      ids.push(id);
      findings.push(
        finding(REFUSAL_CODES.duplicateRegistration, file, `\`${id}\` is registered again; the first is in ${earlier.file}`),
      );
      return;
    }
    ids.push(id);
    registered.set(id, { file, kind });
  };

  for (const { file, text } of sources) {
    for (const { call, kind } of scanToolCalls(file, text)) {
      if (kind === "registerTool" && ts.isElementAccessExpression(call.expression) && !isReadableRegisterToolCallee(call.expression)) {
        findings.push(
          finding(
            REFUSAL_CODES.unscannableRegistration,
            file,
            "cannot read the tool name: an element-access callee must use the inline string key `registerTool`; call `pi.registerTool(...)`",
          ),
        );
        continue;
      }
      const argument = call.arguments[0];
      if (argument === undefined || !ts.isObjectLiteralExpression(argument)) {
        findings.push(
          finding(
            REFUSAL_CODES.unscannableRegistration,
            file,
            "cannot read the tool name: the first argument is not an object literal",
          ),
        );
        continue;
      }
      const first = argument.properties[0];
      const firstIsName = first !== undefined
        && ts.isPropertyAssignment(first)
        && (ts.isIdentifier(first.name) || ts.isStringLiteral(first.name))
        && first.name.text === "name";
      if (!firstIsName) {
        findings.push(
          finding(
            REFUSAL_CODES.unscannableRegistration,
            file,
            "cannot read the tool name: `name` must be the first property of the descriptor",
          ),
        );
        continue;
      }
      const value = first.initializer;
      if (!ts.isStringLiteral(value)) {
        findings.push(
          finding(
            REFUSAL_CODES.unscannableRegistration,
            file,
            "cannot read the tool name: `name` must be an inline string literal at the registration site; inline the stable tool id",
          ),
        );
        continue;
      }
      record(value.text, file, kind);
    }
  }
  return { ids, findings };
}

function collectTsFiles(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) collectTsFiles(full, out);
    else if (entry.endsWith(".ts")) out.push(full);
  }
}

export function discoverToolRegistrations(
  srcRoot: string | readonly string[],
  displayRoot: string = process.cwd(),
): { ids: string[]; findings: AdmissionFinding[] } {
  const files: string[] = [];
  const roots = typeof srcRoot === "string" ? [srcRoot] : srcRoot;
  for (const root of roots) collectTsFiles(root, files);
  return scanToolRegistrations(
    files.map((file) => ({ file: relative(displayRoot, file), text: readFileSync(file, "utf8") })),
  );
}

export function readAdmissionManifest(file: string): { records: unknown[]; findings: AdmissionFinding[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { records: [], findings: [finding(REFUSAL_CODES.recordShape, file, `unreadable manifest: ${message}`)] };
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.records)) {
    return {
      records: [],
      findings: [finding(REFUSAL_CODES.recordShape, file, "the manifest must be an object with a `records` array")],
    };
  }
  return { records: parsed.records, findings: [] };
}

export function pendingRetirementNotices(records: unknown): string[] {
  if (!Array.isArray(records)) return [];
  const notices: string[] = [];
  for (const entry of records) {
    if (!isRecord(entry) || entry.specialization !== "pending-retirement" || !isRecord(entry.retirement)) continue;
    const id = nonEmptyString(entry.id);
    const followUp = nonEmptyString(entry.retirement.followUp);
    if (id !== undefined && followUp !== undefined) {
      notices.push(`pending-retirement: ${id} → ${followUp}`);
    }
  }
  return notices;
}

export function main(): number {
  const root = resolve(import.meta.dir, "..");
  const manifest = readAdmissionManifest(resolve(root, "scripts/tool-admission.manifest.json"));
  const discovered = discoverToolRegistrations(
    [resolve(root, "packages/omp/src"), resolve(root, "packages/dsh/src")],
    root,
  );
  const pathExists = createPathExists(root);
  const findings = [
    ...manifest.findings,
    ...discovered.findings,
    ...validateAdmission(manifest.records, discovered.ids, pathExists),
  ];

  if (findings.length > 0) {
    console.error(`lint:tool-admission: ${findings.length} problem(s):`);
    for (const entry of findings) console.error(`  ${entry.code} [${entry.subject}] ${entry.message}`);
    console.error(
      "Fix: update scripts/tool-admission.manifest.json or the registration it describes; "
        + "the contract is docs/specs/tooling/tool-admission.md.",
    );
    return 1;
  }

  console.log(
    `lint:tool-admission: ${manifest.records.length} record(s) validated against `
      + `${discovered.ids.length} canonical registration(s).`,
  );
  for (const notice of pendingRetirementNotices(manifest.records)) console.log(notice);
  return 0;
}

if (import.meta.main) process.exit(main());
