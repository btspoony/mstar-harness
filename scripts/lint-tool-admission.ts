#!/usr/bin/env bun
// see docs/specs/tooling/tool-admission.md
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, posix, relative, resolve, sep } from "node:path";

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

const CALL_SITE = /\bregisterTool\s*\(/g;
const NAME_FIRST = /^\{\s*name\s*:\s*/;
const CONST_STRING = /(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=;\n]+)?=\s*/g;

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

type Masked = Readonly<{ code: string; literals: ReadonlyMap<number, string> }>;

function blank(chars: string[], from: number, to: number): void {
  for (let index = from; index < to; index += 1) chars[index] = " ";
}

const REGEX_KEYWORDS: Record<string, true> = {
  await: true,
  case: true,
  delete: true,
  do: true,
  else: true,
  in: true,
  instanceof: true,
  new: true,
  of: true,
  return: true,
  throw: true,
  typeof: true,
  void: true,
  yield: true,
};

function maskSource(text: string): Masked {
  const chars = text.split("");
  const literals = new Map<number, string>();
  let lastSignificant = "";
  const endValue = (): void => {
    lastSignificant = ")";
  };

  // shortcut: a slash's regex-vs-division role comes from the preceding token, upgrade: parse with a TypeScript parser
  const startsRegex = (at: number): boolean => {
    if (lastSignificant === "") return true;
    if (/[0-9)\]}]/.test(lastSignificant)) return false;
    if (!/[A-Za-z_$]/.test(lastSignificant)) {
      return !((lastSignificant === "+" || lastSignificant === "-") && text[at - 2] === lastSignificant);
    }
    let wordEnd = at - 1;
    while (wordEnd >= 0 && /\s/.test(text[wordEnd] as string)) wordEnd -= 1;
    let wordStart = wordEnd;
    while (wordStart >= 0 && /[\w$]/.test(text[wordStart] as string)) wordStart -= 1;
    return REGEX_KEYWORDS[text.slice(wordStart + 1, wordEnd + 1)] === true;
  };

  const maskString = (quote: string, start: number): number => {
    let cursor = start + 1;
    while (cursor < text.length) {
      if (text[cursor] === "\\") {
        cursor += 2;
        continue;
      }
      if (text[cursor] === quote) break;
      cursor += 1;
    }
    const end = Math.min(cursor, text.length);
    literals.set(start, text.slice(start + 1, end));
    blank(chars, start + 1, end);
    endValue();
    return end + 1;
  };

  const maskRegex = (start: number): number => {
    let cursor = start + 1;
    let inClass = false;
    while (cursor < text.length) {
      const char = text[cursor] as string;
      if (char === "\\") {
        cursor += 2;
        continue;
      }
      if (char === "\n") break;
      if (inClass) {
        if (char === "]") inClass = false;
      } else if (char === "[") {
        inClass = true;
      } else if (char === "/") {
        break;
      }
      cursor += 1;
    }
    const close = Math.min(cursor, text.length);
    blank(chars, start + 1, close);
    let after = text[close] === "/" ? close + 1 : close;
    while (after < text.length && /[a-z]/i.test(text[after] as string)) after += 1;
    endValue();
    return after;
  };

  const maskTemplate = (start: number): number => {
    let cursor = start + 1;
    while (cursor < text.length) {
      const char = text[cursor] as string;
      if (char === "\\") {
        cursor += 2;
        continue;
      }
      if (char === "`") break;
      if (char === "$" && text[cursor + 1] === "{") {
        cursor = maskCode(cursor + 2, true);
        continue;
      }
      chars[cursor] = " ";
      cursor += 1;
    }
    const end = Math.min(cursor, text.length);
    literals.set(start, text.slice(start + 1, end));
    endValue();
    return end + 1;
  };

  const maskCode = (from: number, interpolation: boolean): number => {
    let index = from;
    let depth = 1;
    while (index < text.length) {
      const char = text[index] as string;
      const next = text[index + 1];
      if (char === "/" && next === "/") {
        const end = text.indexOf("\n", index);
        const stop = end === -1 ? text.length : end;
        blank(chars, index, stop);
        index = stop;
        continue;
      }
      if (char === "/" && next === "*") {
        const end = text.indexOf("*/", index + 2);
        const stop = end === -1 ? text.length : end + 2;
        blank(chars, index, stop);
        index = stop;
        continue;
      }
      if (char === '"' || char === "'") {
        index = maskString(char, index);
        continue;
      }
      if (char === "`") {
        index = maskTemplate(index);
        continue;
      }
      if (char === "/" && startsRegex(index)) {
        index = maskRegex(index);
        continue;
      }
      if (interpolation) {
        if (char === "{") depth += 1;
        else if (char === "}") {
          depth -= 1;
          if (depth === 0) return index + 1;
        }
      }
      if (!/\s/.test(char)) lastSignificant = char;
      index += 1;
    }
    return index;
  };

  maskCode(0, false);
  return { code: chars.join(""), literals };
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

const IMPORT_BINDING = /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s*(?:"|')/g;

type FileScan = Readonly<{
  constants: Map<string, string>;
  ambiguous: Set<string>;
  imports: Map<string, Readonly<{ imported: string; file: string }>>;
  masked: Masked;
}>;

function scanFile(file: string, text: string): FileScan {
  const masked = maskSource(text);
  const constants = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const match of masked.code.matchAll(CONST_STRING)) {
    const valueAt = (match.index ?? 0) + match[0].length;
    const quote = masked.code[valueAt];
    if (quote !== '"' && quote !== "'" && quote !== "`") continue;
    const value = masked.literals.get(valueAt);
    if (value === undefined) continue;
    const name = match[1] as string;
    const existing = constants.get(name);
    if (existing !== undefined && existing !== value) ambiguous.add(name);
    else constants.set(name, value);
  }

  const imports = new Map<string, Readonly<{ imported: string; file: string }>>();
  for (const match of masked.code.matchAll(IMPORT_BINDING)) {
    const specifier = masked.literals.get((match.index ?? 0) + match[0].length - 1);
    if (specifier === undefined || !specifier.startsWith(".")) continue;
    const target = posix.normalize(posix.join(posix.dirname(file), specifier));
    for (const part of (match[1] as string).split(",")) {
      const binding = part.trim();
      if (binding === "") continue;
      const [imported, alias] = binding.split(/\s+as\s+/);
      if (imported === undefined) continue;
      imports.set((alias ?? imported).trim(), { imported: imported.trim(), file: target });
    }
  }
  return { constants, ambiguous, imports, masked };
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
    const code = scan.masked.code;
    for (const match of code.matchAll(CALL_SITE)) {
      const after = (match.index ?? 0) + match[0].length;
      const rest = code.slice(after);
      const argStart = after + rest.length - rest.trimStart().length;
      if (code[argStart] !== "{") {
        findings.push(
          finding(
            REFUSAL_CODES.unscannableRegistration,
            file,
            "cannot read the tool name: the first argument is not an object literal",
          ),
        );
        continue;
      }
      const prefix = NAME_FIRST.exec(code.slice(argStart));
      if (prefix === null) {
        findings.push(
          finding(
            REFUSAL_CODES.unscannableRegistration,
            file,
            "cannot read the tool name: `name` must be the first property of the descriptor",
          ),
        );
        continue;
      }
      const valueAt = argStart + prefix[0].length;
      const quote = code[valueAt];
      if (quote === '"' || quote === "'" || quote === "`") {
        const literal = scan.masked.literals.get(valueAt);
        if (literal === undefined) {
          findings.push(
            finding(REFUSAL_CODES.unscannableRegistration, file, "cannot read the tool name: the `name` literal is unterminated"),
          );
          continue;
        }
        record(literal, file);
        continue;
      }
      const identifier = /^[A-Za-z_$][\w$]*/.exec(code.slice(valueAt));
      if (identifier === null) {
        findings.push(
          finding(
            REFUSAL_CODES.unscannableRegistration,
            file,
            "cannot read the tool name: `name` must be a string literal or a declared constant",
          ),
        );
        continue;
      }
      const reference = identifier[0];
      const resolution = resolveConstant(reference, file, byFile);
      if (!resolution.ok) {
        findings.push(
          finding(
            REFUSAL_CODES.unscannableRegistration,
            file,
            `cannot read the tool name \`${reference}\`: ${resolution.reason}`,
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
