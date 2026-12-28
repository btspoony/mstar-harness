/**
 * Secret redaction primitives extracted from audit.ts so transports and
 * diagnostics can redact credentials without importing domains/review-qc.
 * see skills/mstar-audit/SKILL.md
 */

/** A redacted credential occurrence: 1-based line + credential type. */
export type SecretFinding = { line: number; type: string };

/** Result of `redactSecrets`: redacted text + the findings summary. */
export type RedactResult = { text: string; findings: SecretFinding[] };

/**
 * Whole-match credential patterns — the match is fully replaced.
 * see skills/mstar-audit/SKILL.md
 */
export const WHOLE_MATCH_PATTERNS: readonly { type: string; re: RegExp }[] = [
  { type: "private-key", re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g },
  { type: "aws-access-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { type: "github-token", re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g },
  { type: "github-pat", re: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g },
  { type: "stripe-live-key", re: /\bsk_live_[A-Za-z0-9]{16,}\b/g },
  { type: "linear-api-key", re: /\blin_api_[A-Za-z0-9]{16,}\b/g },
  { type: "slack-token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { type: "jwt", re: /\beyJ[A-Za-z0-9_-]{10,1024}\.[A-Za-z0-9_-]{10,1024}\.[A-Za-z0-9_-]{10,1024}\b/g },
  { type: "api-secret-key", re: /\bsk-[A-Za-z0-9-]{20,}\b/g },
];

/**
 * Context-anchored credential patterns — the match is only the secret value,
 * so the surrounding header or URL syntax stays readable.
 * see skills/mstar-audit/SKILL.md
 */
export const CONTEXT_MATCH_PATTERNS: readonly { type: string; re: RegExp }[] = [
  { type: "authorization-bearer", re: /(?<=\bAuthorization\s*:\s*Bearer\s+)("[^"\n]+"|'[^'\n]+'|[^\s"']{8,})/gi },
  { type: "url-userinfo", re: /(?<=[a-z][a-z0-9+.-]*:\/\/)[^@\s/:]+:[^@\s/]+(?=@)/gi },
  { type: "url-userinfo", re: /(?<=https?:\/\/)[^@\s/:]+(?=@)/gi },
];

/**
 * Key-value assignment patterns — the key name is preserved and only the value
 * is replaced.
 * see skills/mstar-audit/SKILL.md
 */
const valueTypeOf = (key: string): string =>
  key
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[_-]+/g, "-");

export const VALUE_PATTERNS: readonly { typeOf: (key: string) => string; re: RegExp; preserveValueQuotes?: boolean }[] = [
  {
    typeOf: valueTypeOf,
    re: /(["']?)\b(password|passwd|api[_-]?key|access[_-]?token|auth[_-]?token|secret|token)\b(["']?)(\s*[:=]\s*)("[^"\n]{8,}"|'[^'\n]{8,}'|[A-Za-z0-9_./+\-=]{16,})/gi,
  },
];

/**
 * Diagnostic-only patterns used by verification and delivery diagnostics: they
 * keep the stricter legacy semantics (any short value, quoted bearer tokens,
 * case-insensitive keys) without widening the shared audit/scan tables.
 */
export const DIAGNOSTIC_CONTEXT_PATTERNS: readonly { type: string; re: RegExp }[] = [
  { type: "authorization-bearer", re: /(?<=\bAuthorization\s*:\s*Bearer\s+)("(?:\\[^\n]|[^"\\\n])+"|'(?:\\[^\n]|[^'\\\n])+'|[^\s"']+)/gi },
  { type: "bearer-token", re: /(?<=\bBearer\s+)("(?:\\[^\n]|[^"\\\n])+"|'(?:\\[^\n]|[^'\\\n])+'|[^\s"']+)/gi },
  { type: "url-userinfo", re: /(?<=[a-z][a-z0-9+.-]*:\/\/)[^@\s/:]+:[^@\s/]+(?=@)/gi },
  { type: "url-userinfo", re: /(?<=https?:\/\/)[^@\s/:]+(?=@)/gi },
];

export const DIAGNOSTIC_ASSIGNMENT_PATTERNS: readonly { typeOf: (key: string) => string; re: RegExp; preserveValueQuotes?: boolean }[] = [
  {
    typeOf: valueTypeOf,
    re: /(\b[A-Za-z0-9_]*(?:TOKEN|SECRET|API_KEY|ACCESS_KEY|PRIVATE_KEY|PASSWORD))(\s*=\s*)("(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[^\s]+)/gi,
    preserveValueQuotes: true,
  },
];

/**
 * Never-commit filename patterns (security-review.md §6).
 * see skills/mstar-audit/references/security-review.md
 */
export const NEVER_COMMIT_FILENAMES: readonly { type: string; re: RegExp }[] = [
  { type: "env-file", re: /^\.env/i },
  { type: "private-key-file", re: /\.(?:pem|key)$/i },
  { type: "ssh-private-key-file", re: /^id_(?:rsa|ed25519|ecdsa|dsa)$/ },
  { type: "credentials-json", re: /^credentials\.json$/i },
  { type: "service-account-json", re: /^service-account\.json$/i },
  { type: "git-credentials", re: /^\.?git-credentials$/i },
];

/**
 * CI/IaC credential-leak shapes (security-review.md §6).
 * see skills/mstar-audit/references/security-review.md
 */
export const CI_IAC_LEAK_SHAPES: readonly { kind: string; description: string; re: RegExp }[] = [
  {
    kind: "actions-plaintext-env",
    description: "GitHub Actions env assignment with plaintext literal",
    re: /^\s*(?:-\s+)?env:\s*[A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|KEY)[A-Z0-9_]*\s*[:=]\s*["']?[A-Za-z0-9_/+=-]{8,}["']?\s*$/,
  },
  {
    kind: "actions-secret-echo",
    description: "echo of a GitHub Actions secrets context value",
    re: /\becho\b[^#\n]*\$\{\{\s*secrets\.[A-Za-z0-9_]+\s*\}\}/,
  },
  {
    kind: "dockerfile-credential-env",
    description: "Dockerfile ENV/ARG with credential-looking name",
    re: /^\s*(?:ENV|ARG)\s+[A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|APIKEY|API_KEY|ACCESS_KEY|PRIVATE_KEY)[A-Z0-9_]*\b/i,
  },
  {
    kind: "terraform-hardcoded-password",
    description: "Terraform hardcoded password attribute",
    re: /^\s*password\s*=\s*"[^$\{][^"]*"\s*$/,
  },
];

export function buildLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

export function lineAt(starts: number[], index: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

function lineStartOf(text: string, index: number): number {
  return text.lastIndexOf("\n", index - 1) + 1;
}

/**
 * Scan text for credential patterns and replace every occurrence with a
 * `[REDACTED <type>@<line> in <file>]` marker (file omitted when `filePath`
 * is not provided).
 */
type RedactSpan = { start: number; end: number; priority: number; text: string; type: string };

function redactInternal(text: string, filePath: string | undefined, diagnostics: boolean): RedactResult {
  // simplify: single linear scan with bounded regex segments, upgrade: precompute per-pattern match tables if redaction profiling warrants it.
  const starts = buildLineStarts(text);
  const marker = (type: string, index: number) =>
    `[REDACTED ${type}@${lineAt(starts, index)}${filePath === undefined ? "" : ` in ${filePath}`}]`;
  const spans: RedactSpan[] = [];
  const pushValueSpans = (
    patterns: readonly { typeOf: (key: string) => string; re: RegExp; preserveValueQuotes?: boolean }[],
    keyGroup: number,
    valueGroup: number,
    prefixGroups: readonly number[],
  ): void => {
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern.re)) {
        if (match.index === undefined) continue;
        const type = pattern.typeOf(match[keyGroup]);
        const value = match[valueGroup] ?? "";
        const quoted = pattern.preserveValueQuotes === true && value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.endsWith(value[0]!);
        const prefix = prefixGroups.map((group) => match[group] ?? "").join("");
        const replacement = `${prefix}${quoted ? value[0] : ""}${marker(type, match.index)}${quoted ? value[0] : ""}`;
        spans.push({ start: match.index, end: match.index + match[0].length, priority: 1, text: replacement, type });
      }
    }
  };

  for (const pattern of WHOLE_MATCH_PATTERNS) {
    for (const match of text.matchAll(pattern.re)) {
      if (match.index === undefined) continue;
      spans.push({
        start: match.index,
        end: match.index + match[0].length,
        priority: 0,
        text: marker(pattern.type, match.index),
        type: pattern.type,
      });
    }
  }
  for (const pattern of CONTEXT_MATCH_PATTERNS) {
    for (const match of text.matchAll(pattern.re)) {
      if (match.index === undefined) continue;
      spans.push({
        start: match.index,
        end: match.index + match[0].length,
        priority: 0,
        text: marker(pattern.type, match.index),
        type: pattern.type,
      });
    }
  }
  pushValueSpans(VALUE_PATTERNS, 2, 5, [1, 2, 3, 4]);
  if (diagnostics) {
    for (const pattern of DIAGNOSTIC_CONTEXT_PATTERNS) {
      for (const match of text.matchAll(pattern.re)) {
        if (match.index === undefined) continue;
        spans.push({
          start: match.index,
          end: match.index + match[0].length,
          priority: 0,
          text: marker(pattern.type, match.index),
          type: pattern.type,
        });
      }
    }
    pushValueSpans(DIAGNOSTIC_ASSIGNMENT_PATTERNS, 1, 3, [1, 2]);
  }
  for (const shape of CI_IAC_LEAK_SHAPES) {
    const lineScoped = new RegExp(shape.re.source, shape.re.ignoreCase ? "gim" : "gm");
    for (const match of text.matchAll(lineScoped)) {
      if (match.index === undefined) continue;
      const lineEnd = text.indexOf("\n", match.index);
      const end = lineEnd === -1 ? text.length : lineEnd;
      spans.push({
        start: match.index,
        end,
        priority: 2,
        text: `${" ".repeat(match.index - lineStartOf(text, match.index))}${marker(shape.kind, match.index)}`,
        type: shape.kind,
      });
    }
  }

  spans.sort((a, b) => a.start - b.start || b.end - a.end || b.priority - a.priority);
  const merged: RedactSpan[] = [];
  let groupMaxEnd = -1;
  let best: RedactSpan | null = null;
  for (const span of spans) {
    if (span.start < groupMaxEnd) {
      if (groupMaxEnd < span.end) groupMaxEnd = span.end;
      if (span.end - span.start > best!.end - best!.start) best = span;
      continue;
    }
    if (best !== null) merged.push(best);
    best = span;
    groupMaxEnd = span.end;
  }
  if (best !== null) merged.push(best);

  const out: string[] = [];
  const findings: SecretFinding[] = [];
  const seen = new Set<string>();
  let cursor = 0;
  for (const span of merged) {
    out.push(text.slice(cursor, span.start), span.text);
    cursor = span.end;
    const line = lineAt(starts, span.start);
    const key = `${line}:${span.type}`;
    if (!seen.has(key)) {
      seen.add(key);
      findings.push({ line, type: span.type });
    }
  }
  out.push(text.slice(cursor));
  findings.sort((a, b) => a.line - b.line || a.type.localeCompare(b.type));
  return { text: out.join(""), findings };
}

/**
 * Scan text for credential patterns and replace every occurrence with a
 * `[REDACTED <type>@<line> in <file>]` marker (file omitted when `filePath`
 * is not provided).
 */
export function redactSecrets(text: string, filePath?: string): RedactResult {
  return redactInternal(text, filePath, false);
}

/** Unified diagnostic redaction entry: shared rules plus legacy verification semantics. */
export function redactDiagnosticText(text: string, filePath?: string): string {
  return redactInternal(text, filePath, true).text.replace(/\[REDACTED[^\]]*\]/g, "[REDACTED]");
}
