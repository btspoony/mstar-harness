import {
  type VerificationAsyncConfig,
  type VerificationCadence,
  extractLevel2SectionVisible,
  isPlaceholder,
  redactVerificationSecrets,
} from "./verification-shared.js";

export type BehavioralProbeCheck = {
  downgraded: boolean;
  reason: string | null;
  matched: string | null;
};

const UNIT_RUNNER_START_RE =
  /^(?:(?:npx(?:\s+(?:--yes|-y|--no-install))?|bunx(?:\s+--bun)?|pnpm\s+exec|yarn\s+exec|uv\s+run)\s+)?(bun\s+test|vitest(?:\s+run)?|jest|mocha|pytest|go\s+test|cargo\s+test|npm\s+(?:run\s+)?test(?::unit)?|pnpm\s+(?:run\s+)?test(?::unit)?|yarn\s+(?:run\s+)?test(?::unit)?|node\s+--test)(?![\w:-])/i;

const UNIT_EXPLICIT_REJECT_RE =
  /(?:^|[\s"'=/])src\/|(?:^|[\s"'=/])unit\/|(?:^|\s)--unit\b/i;

const REAL_TEST_SURFACE_RE =
  /(?:^|[\s"'=/])packages\/(?:cli|commands|engine)\/test\/|(?:^|[\s"'=])(?:\.\/)?tests?\/(?!unit\/)/i;

const BUILT_ARTIFACT_TARGET_RE =
  /(?:^|[\s"'=/])(?:dist|build|bin)\/|(?<!\.(?:test|spec))\.(?:mjs|cjs)\b/i;

const LIVE_TOOL_TARGET_RE =
  /\b(?:playwright|cypress|puppeteer)\b|\bcurl\s+|https?:\/\/|\bmstar\s+/i;

const LEADING_ENV_ASSIGN_RE =
  /^[A-Za-z_][A-Za-z0-9_]*=(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s]+)\s+/;

const SHELL_WRAPPER_RE =
  /^(?:\/usr\/bin\/|\/bin\/)?(?:sh|bash|zsh)\s+-[a-zA-Z]*c[a-zA-Z]*\s+([\s\S]+)$/i;

const MAX_PROBE_UNWRAP_DEPTH = 3;

function stripShellComments(command: string): string {
  let out = "";
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let skippingComment = false;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    if (skippingComment) {
      if (ch === "\n") {
        skippingComment = false;
        out += ch;
      }
      continue;
    }
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && !inSingle) {
      out += ch;
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      out += ch;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      out += ch;
      continue;
    }
    if (ch === "#" && !inSingle && !inDouble && (i === 0 || /\s/.test(command[i - 1]!))) {
      skippingComment = true;
      continue;
    }
    out += ch;
  }
  return out;
}

function splitShellSegments(command: string): string[] {
  const segments: string[] = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && !inSingle) {
      current += ch;
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      current += ch;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      current += ch;
      continue;
    }
    if (!inSingle && !inDouble) {
      const next = command[i + 1];
      if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
        const trimmed = current.trim();
        if (trimmed !== "") segments.push(trimmed);
        current = "";
        i += 1;
        continue;
      }
      if (ch === ";" || ch === "|" || ch === "\n") {
        const trimmed = current.trim();
        if (trimmed !== "") segments.push(trimmed);
        current = "";
        continue;
      }
    }
    current += ch;
  }
  const trailing = current.trim();
  if (trailing !== "") segments.push(trailing);
  return segments;
}

function stripEnclosingParens(segment: string): string {
  let cursor = segment.trim();
  while (cursor.length >= 2 && cursor.startsWith("(") && cursor.endsWith(")")) {
    let depth = 0;
    let quote: "'" | '"' | null = null;
    let wrapsWhole = true;
    for (let i = 0; i < cursor.length; i += 1) {
      const ch = cursor[i]!;
      if (quote !== null) {
        if (ch === "\\" && quote === '"' && i + 1 < cursor.length) {
          i += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
        continue;
      }
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        depth -= 1;
        if (depth === 0 && i < cursor.length - 1) {
          wrapsWhole = false;
          break;
        }
      }
    }
    if (!wrapsWhole || depth !== 0) break;
    cursor = cursor.slice(1, -1).trim();
  }
  return cursor;
}

const LEADING_ENV_CMD_RE = /^env(?:\s+(?:-[iu]\s+\S+|-[a-zA-Z]+))*\s+/;
const LEADING_TIMEOUT_CMD_RE =
  /^timeout(?:\s+(?:--[a-z-]+(?:=\S+)?|-[sk]\s+\S+|-[a-zA-Z]+))*\s+\d+(?:\.\d+)?[smhd]?\s+/;
const LEADING_SIMPLE_WRAPPER_RE = /^(?:command(?:\s+-[pvV]+)*|exec(?:\s+(?:-a\s+\S+|-[cl]+))*|nohup)\s+/;

function stripLeadingEnvAssignments(segment: string): string {
  let cursor = stripEnclosingParens(segment);
  for (let i = 0; i < 16; i += 1) {
    const next = stripEnclosingParens(cursor)
      .replace(LEADING_ENV_ASSIGN_RE, "")
      .replace(LEADING_ENV_CMD_RE, "")
      .replace(LEADING_TIMEOUT_CMD_RE, "")
      .replace(LEADING_SIMPLE_WRAPPER_RE, "")
      .trim();
    if (next === cursor) break;
    cursor = next;
  }
  return cursor;
}

function unwrapQuotedShellPayload(rawArg: string): string {
  const trimmed = rawArg.trim();
  if (trimmed.length >= 2 && trimmed[0] === "'") {
    const end = trimmed.indexOf("'", 1);
    if (end !== -1) return trimmed.slice(1, end);
  }
  if (trimmed.length >= 2 && trimmed[0] === '"') {
    let out = "";
    for (let i = 1; i < trimmed.length; i += 1) {
      const ch = trimmed[i]!;
      if (ch === "\\" && i + 1 < trimmed.length) {
        const next = trimmed[i + 1]!;
        if (next === '"' || next === "\\" || next === "$" || next === "`") {
          out += next;
          i += 1;
          continue;
        }
      }
      if (ch === '"') return out;
      out += ch;
    }
  }
  return trimmed;
}

function checkBehavioralSegment(rawSegment: string, depth: number): BehavioralProbeCheck {
  const seg = stripLeadingEnvAssignments(rawSegment);
  if (seg === "") return { downgraded: false, reason: null, matched: null };

  if (depth < MAX_PROBE_UNWRAP_DEPTH) {
    const wrapperMatch = SHELL_WRAPPER_RE.exec(seg);
    if (wrapperMatch !== null) {
      const inner = unwrapQuotedShellPayload(wrapperMatch[1]!);
      return checkBehavioralCommand(inner, depth + 1);
    }
  }

  const runnerMatch = UNIT_RUNNER_START_RE.exec(seg);
  if (runnerMatch === null) return { downgraded: false, reason: null, matched: null };

  const runner = runnerMatch[1]!.toLowerCase().replace(/\s+/g, " ");
  const args = seg.slice(runnerMatch[0].length).trim();

  if (UNIT_EXPLICIT_REJECT_RE.test(args)) {
    return {
      downgraded: true,
      reason: "unit-test runner targets src/ or unit test files without a built artifact, integration, or hermetic E2E surface",
      matched: seg,
    };
  }

  const hasAllowedTarget =
    REAL_TEST_SURFACE_RE.test(args) ||
    BUILT_ARTIFACT_TARGET_RE.test(args) ||
    LIVE_TOOL_TARGET_RE.test(args) ||
    (runner === "cargo test" && /(?:^|\s)--test\s+\S+/i.test(args)) ||
    (runner === "go test" && /(?:^|\s)-tags(?:=|\s+)(?:integration|e2e|contract)\b/i.test(args));

  if (hasAllowedTarget) {
    return { downgraded: false, reason: null, matched: null };
  }

  const tokens = args === "" ? [] : args.split(/\s+/);
  const hasConcreteTarget = tokens.some(
    (token) => !token.startsWith("-") && token !== "--" && token !== "." && token !== "./...",
  );
  if (!hasConcreteTarget) {
    return {
      downgraded: true,
      reason: "bare unit-test runner without a behavioral or built-artifact target",
      matched: seg,
    };
  }

  return {
    downgraded: true,
    reason: "unit-test runner targets src/ or unit test files without a built artifact, integration, or hermetic E2E surface",
    matched: seg,
  };
}

function checkBehavioralCommand(command: string, depth: number): BehavioralProbeCheck {
  const withoutComments = stripShellComments(command).trim();
  if (withoutComments === "" || isPlaceholder(withoutComments) || withoutComments.toLowerCase() === "unspecified") {
    return {
      downgraded: true,
      reason: "probe is empty or placeholder",
      matched: withoutComments || "<empty>",
    };
  }
  const segments = splitShellSegments(withoutComments);
  for (const segment of segments) {
    const check = checkBehavioralSegment(segment, depth);
    if (check.downgraded) return check;
  }
  return { downgraded: false, reason: null, matched: null };
}

/** Flag pure unit-test runners masquerading as behavioral probes without rejecting real built/integration/E2E commands. */
export function detectUnitOnlyBehavioralProbe(command: string): BehavioralProbeCheck {
  const trimmed = typeof command === "string" ? command.trim() : "";
  if (trimmed === "" || isPlaceholder(trimmed) || trimmed.toLowerCase() === "unspecified") {
    return {
      downgraded: true,
      reason: "probe is empty or placeholder",
      matched: trimmed || "<empty>",
    };
  }
  return checkBehavioralCommand(trimmed, 0);
}

const EMBEDDED_UNIT_RUNNER_RE =
  /(?:^|[\s"'`(:=;|&])((?:(?:npx(?:\s+(?:--yes|-y|--no-install))?|bunx(?:\s+--bun)?|pnpm\s+exec|yarn\s+exec|uv\s+run)\s+)?(?:bun\s+test|vitest(?:\s+run)?|jest|mocha|pytest|go\s+test|cargo\s+test|npm\s+(?:run\s+)?test(?::unit)?|pnpm\s+(?:run\s+)?test(?::unit)?|yarn\s+(?:run\s+)?test(?::unit)?|node\s+--test)(?![\w:-])[^;\n|`]*)/gi;

const EMBEDDED_UNIT_FILE_RE = /\.(?:test|spec)\.[a-z0-9]+\b|\btest_[a-z0-9_]+\.py\b/i;

function isWrappedByQuote(value: string, quote: "`" | "'" | '"'): boolean {
  if (value.length < 2 || value[0] !== quote || value[value.length - 1] !== quote) return false;
  for (let i = 1; i < value.length - 1; i += 1) {
    if (quote === '"' && value[i] === "\\") {
      i += 1;
      continue;
    }
    if (value[i] === quote) return false;
  }
  return true;
}

export function stripOuterBackticks(value: string): string {
  let current = value.trim();
  if (isWrappedByQuote(current, "`")) {
    current = current.slice(1, -1).trim();
  }
  if (isWrappedByQuote(current, "'") || isWrappedByQuote(current, '"')) {
    current = current.slice(1, -1).trim();
  }
  return current;
}

export function detectEmbeddedUnitOnlyRunner(text: string): BehavioralProbeCheck {
  const trimmed = stripOuterBackticks(text);
  if (trimmed === "" || isPlaceholder(trimmed)) {
    return { downgraded: false, reason: null, matched: null };
  }

  for (const codeMatch of trimmed.matchAll(/`([^`]+)`/g)) {
    const inner = codeMatch[1]!.trim();
    if (UNIT_RUNNER_START_RE.test(stripLeadingEnvAssignments(inner)) || SHELL_WRAPPER_RE.test(inner)) {
      const check = checkBehavioralCommand(inner, 0);
      if (check.downgraded) return check;
    }
  }

  const directFirst = stripLeadingEnvAssignments(trimmed);
  if (UNIT_RUNNER_START_RE.test(directFirst) || SHELL_WRAPPER_RE.test(directFirst)) {
    const check = checkBehavioralCommand(trimmed, 0);
    if (check.downgraded) return check;
  }

  for (const match of trimmed.matchAll(EMBEDDED_UNIT_RUNNER_RE)) {
    const candidate = match[1]!.trim().replace(/[),.;]+$/, "").trim();
    const check = checkBehavioralSegment(candidate, 0);
    if (!check.downgraded) continue;
    const isExactBare = trimmed.toLowerCase() === candidate.toLowerCase();
    if (
      UNIT_EXPLICIT_REJECT_RE.test(candidate) ||
      EMBEDDED_UNIT_FILE_RE.test(candidate) ||
      isExactBare
    ) {
      return check;
    }
  }

  return { downgraded: false, reason: null, matched: null };
}

export function warnUnitOnlyBehavioralProbes(
  body: string,
  asyncConfig: VerificationAsyncConfig | null,
  cadence: VerificationCadence,
  workflowId: string,
  warnings: string[],
): void {
  const section = extractLevel2SectionVisible(body, "Verification Checkpoints");
  if (section !== null) {
    const bulletPattern = /^\s*[-*+]\s+(CP\d+)\s*:\s*(\S.*)$/i;
    const headingPattern = /^\s*#{3,6}\s+(CP\d+)\b/i;
    const tableRowPattern = /^\s*\|\s*`?(CP\d+)`?\s*\|(.*)\|\s*$/i;
    const probeLinePattern = /^\s*(?:[-*+]\s+)?(?:\*\*)?probe(?:\*\*)?\s*[:=]\s*(.*)$/i;
    const emitted = new Set<string>();
    const emitWarning = (id: string, check: BehavioralProbeCheck): void => {
      if (!check.downgraded) return;
      const key = `${id}\0${check.matched ?? ""}`;
      if (emitted.has(key)) return;
      emitted.add(key);
      warnings.push(
        `Behavioral checkpoint ${id} probe appears downgraded (${check.reason}): "${redactVerificationSecrets(check.matched ?? "")}". ` +
        `Recover with a real built artifact, contract/integration test, or hermetic E2E probe via: ` +
        `mstar verify journey --workflow ${workflowId} --scenario ${id} --command "<hermetic-cmd>"`,
      );
    };

    let currentCp: string | null = null;
    for (const line of section) {
      const bulletMatch = bulletPattern.exec(line);
      if (bulletMatch !== null) {
        currentCp = bulletMatch[1]!.toUpperCase();
        const rest = bulletMatch[2]!.trim();
        const probeMatch = /(?:^|;)\s*probe\s*=\s*([^;]*)/i.exec(rest);
        if (probeMatch !== null) {
          emitWarning(currentCp, detectUnitOnlyBehavioralProbe(stripOuterBackticks(probeMatch[1]!)));
        } else {
          emitWarning(currentCp, detectEmbeddedUnitOnlyRunner(rest));
        }
        continue;
      }

      const headingMatch = headingPattern.exec(line);
      if (headingMatch !== null) {
        currentCp = headingMatch[1]!.toUpperCase();
        continue;
      }

      const tableMatch = tableRowPattern.exec(line);
      if (tableMatch !== null) {
        const id = tableMatch[1]!.toUpperCase();
        const cells = tableMatch[2]!.split("|").map((cell) => cell.trim()).filter((cell) => cell !== "");
        for (const cell of cells) {
          emitWarning(id, detectEmbeddedUnitOnlyRunner(cell));
        }
        continue;
      }

      if (currentCp !== null) {
        const probeLineMatch = probeLinePattern.exec(line);
        if (probeLineMatch !== null) {
          emitWarning(currentCp, detectUnitOnlyBehavioralProbe(stripOuterBackticks(probeLineMatch[1]!)));
        }
      }
    }
  }
  if (cadence === "async-sidecar" && asyncConfig !== null) {
    const check = detectUnitOnlyBehavioralProbe(stripOuterBackticks(asyncConfig.probe));
    if (check.downgraded) {
      warnings.push(
        `Behavioral async_config.probe appears downgraded (${check.reason}): "${redactVerificationSecrets(check.matched ?? "")}". ` +
        `Recover with a real built artifact, contract/integration test, or hermetic E2E probe via: ` +
        `mstar verify journey --workflow ${workflowId} --scenario <id> --command "<hermetic-cmd>"`,
      );
    }
  }
}
