#!/usr/bin/env bun
// see docs/specs/tooling/tool-admission.md
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, posix, relative, resolve, sep } from "node:path";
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
} as const;

export type Specialization = "boundary" | "protocol" | "measured-gain";

export type ToolAdmissionRecord = Readonly<{
  id: string;
  primaryInterface: string;
  complements: string;
  specialization: Specialization;
  justification: string;
  protectedControls: readonly string[];
  routingIntents: readonly string[];
  distinction?: string;
  owner: string;
  evidence: readonly string[];
}>;

export type AdmissionFinding = Readonly<{ code: string; subject: string; message: string }>;

const SPECIALIZATIONS: readonly string[] = ["boundary", "protocol", "measured-gain"];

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
      finding(REFUSAL_CODES.recordShape, subject, "`specialization` must be `boundary`, `protocol` or `measured-gain`"),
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
  records.forEach((entry, index) => {
    const subject = `records[${index}]`;
    if (!isRecord(entry)) {
      findings.push(finding(REFUSAL_CODES.recordShape, subject, "each record must be an object"));
      return;
    }
    const record = readRecord(entry, subject, findings, pathExists);
    if (record !== undefined) slots.push({ record, subject });
  });

  const recordedAt = new Map<string, string>();
  for (const { record, subject } of slots) {
    const earlier = recordedAt.get(record.id);
    if (earlier !== undefined) {
      findings.push(finding(REFUSAL_CODES.duplicateRecord, subject, `\`${record.id}\` is already recorded at ${earlier}`));
    } else {
      recordedAt.set(record.id, subject);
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
        finding(REFUSAL_CODES.unknownTool, subject, `\`${record.id}\` is not registered under packages/omp/src`),
      );
    }
  }

  const recorded = new Set(slots.map((slot) => slot.record.id));
  for (const id of canonical) {
    if (!recorded.has(id)) {
      findings.push(finding(REFUSAL_CODES.missingRecord, id, "a registered specialized tool has no admission record"));
    }
  }

  return findings;
}

type FileScan = Readonly<{
  constants: ReadonlyMap<string, string>;
  mutable: ReadonlySet<string>;
  ambiguous: ReadonlySet<string>;
  imports: ReadonlyMap<string, Readonly<{ imported: string; file: string }>>;
  calls: readonly ts.CallExpression[];
}>;

function literalValue(node: ts.Node): string | undefined {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : undefined;
}

function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  const names: string[] = [];
  for (const element of name.elements) {
    if (!ts.isOmittedExpression(element)) names.push(...bindingNames(element.name));
  }
  return names;
}

// see docs/specs/tooling/tool-admission.md (a destructuring target parses as an array/object literal, not an identifier)
function assignTargetNames(target: ts.Expression): string[] {
  if (ts.isIdentifier(target)) return [target.text];
  if (ts.isParenthesizedExpression(target)) return assignTargetNames(target.expression);
  if (ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    return assignTargetNames(target.left);
  }
  if (ts.isArrayLiteralExpression(target)) {
    const names: string[] = [];
    for (const element of target.elements) {
      if (ts.isOmittedExpression(element)) continue;
      names.push(...assignTargetNames(ts.isSpreadElement(element) ? element.expression : element));
    }
    return names;
  }
  if (ts.isObjectLiteralExpression(target)) {
    const names: string[] = [];
    for (const property of target.properties) {
      if (ts.isShorthandPropertyAssignment(property)) names.push(property.name.text);
      else if (ts.isPropertyAssignment(property)) names.push(...assignTargetNames(property.initializer));
      else if (ts.isSpreadAssignment(property)) names.push(...assignTargetNames(property.expression));
    }
    return names;
  }
  return [];
}

function scanFile(file: string, text: string): FileScan {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const constants = new Map<string, string>();
  const mutable = new Set<string>();
  const ambiguous = new Set<string>();
  const imports = new Map<string, Readonly<{ imported: string; file: string }>>();
  const calls: ts.CallExpression[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const registerTool = ts.isIdentifier(callee)
        ? callee.text === "registerTool"
        : ts.isPropertyAccessExpression(callee) && callee.name.text === "registerTool";
      if (registerTool) calls.push(node);
    }
    if (ts.isVariableDeclaration(node)) {
      const immutable = ts.isVariableDeclarationList(node.parent) && (node.parent.flags & ts.NodeFlags.Const) !== 0;
      const value = node.initializer === undefined ? undefined : literalValue(node.initializer);
      if (immutable && value !== undefined && ts.isIdentifier(node.name)) {
        const name = node.name.text;
        const existing = constants.get(name);
        if (existing !== undefined && existing !== value) ambiguous.add(name);
        else constants.set(name, value);
      } else {
        for (const name of bindingNames(node.name)) mutable.add(name);
      }
    }
    if (ts.isParameter(node)) {
      for (const name of bindingNames(node.name)) mutable.add(name);
    }
    if (
      ts.isBinaryExpression(node)
      && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
      && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      for (const name of assignTargetNames(node.left)) mutable.add(name);
    }
    if (
      (ts.isForOfStatement(node) || ts.isForInStatement(node))
      && !ts.isVariableDeclarationList(node.initializer)
    ) {
      for (const name of assignTargetNames(node.initializer)) mutable.add(name);
    }
    if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
      && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
      && ts.isIdentifier(node.operand)
    ) {
      mutable.add(node.operand.text);
    }
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text.startsWith(".")) {
      const bindings = node.importClause?.namedBindings;
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        const target = posix.normalize(posix.join(posix.dirname(file), node.moduleSpecifier.text));
        for (const element of bindings.elements) {
          imports.set(element.name.text, { imported: (element.propertyName ?? element.name).text, file: target });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { constants, mutable, ambiguous, imports, calls };
}

type Resolution = Readonly<{ ok: true; value: string }> | Readonly<{ ok: false; reason: string }>;

function resolveConstant(
  name: string,
  file: string,
  byFile: ReadonlyMap<string, FileScan>,
  seen: ReadonlySet<string> = new Set(),
): Resolution {
  const scan = byFile.get(file);
  if (scan === undefined || seen.has(file)) return { ok: false, reason: `\`${name}\` is not declared in ${file}` };
  const nextSeen = new Set([...seen, file]);
  if (scan.mutable.has(name)) {
    return { ok: false, reason: `\`${name}\` is not an immutable string constant in ${file}` };
  }
  if (scan.ambiguous.has(name)) return { ok: false, reason: `\`${name}\` is declared with different values` };
  const direct = scan.constants.get(name);
  if (direct !== undefined) return { ok: true, value: direct };

  const binding = scan.imports.get(name);
  if (binding === undefined) return { ok: false, reason: `\`${name}\` is not declared in ${file}` };
  const base = binding.file.replace(/\.js$/, "");
  for (const candidate of [binding.file, base, `${base}.ts`, posix.join(base, "index.ts")]) {
    if (!byFile.has(candidate)) continue;
    const resolved = resolveConstant(binding.imported, candidate, byFile, nextSeen);
    if (resolved.ok) return resolved;
  }
  return { ok: false, reason: `cannot resolve \`${name}\` through ${binding.file}` };
}

export function scanToolRegistrations(
  sources: readonly Readonly<{ file: string; text: string }>[],
): { ids: string[]; findings: AdmissionFinding[] } {
  const ids: string[] = [];
  const findings: AdmissionFinding[] = [];
  const byFile = new Map(sources.map(({ file, text }) => [file, scanFile(file, text)] as const));
  const registered = new Map<string, string>();

  const record = (id: string, file: string): void => {
    ids.push(id);
    const earlier = registered.get(id);
    if (earlier === undefined) {
      registered.set(id, file);
      return;
    }
    findings.push(
      finding(REFUSAL_CODES.duplicateRegistration, file, `\`${id}\` is registered again; the first is in ${earlier}`),
    );
  };

  for (const { file } of sources) {
    const scan = byFile.get(file);
    if (scan === undefined) continue;
    for (const call of scan.calls) {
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
      const literal = literalValue(value);
      if (literal !== undefined) {
        record(literal, file);
        continue;
      }
      if (!ts.isIdentifier(value)) {
        findings.push(
          finding(
            REFUSAL_CODES.unscannableRegistration,
            file,
            "cannot read the tool name: `name` must be a string literal or a declared constant",
          ),
        );
        continue;
      }
      const resolution = resolveConstant(value.text, file, byFile);
      if (!resolution.ok) {
        findings.push(
          finding(
            REFUSAL_CODES.unscannableRegistration,
            file,
            `cannot read the tool name \`${value.text}\`: ${resolution.reason}`,
          ),
        );
        continue;
      }
      record(resolution.value, file);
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
  srcRoot: string,
  displayRoot: string = process.cwd(),
): { ids: string[]; findings: AdmissionFinding[] } {
  const files: string[] = [];
  collectTsFiles(srcRoot, files);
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

export function main(): number {
  const root = resolve(import.meta.dir, "..");
  const manifest = readAdmissionManifest(resolve(root, "scripts/tool-admission.manifest.json"));
  const discovered = discoverToolRegistrations(resolve(root, "packages/omp/src"), root);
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
  return 0;
}

if (import.meta.main) process.exit(main());
