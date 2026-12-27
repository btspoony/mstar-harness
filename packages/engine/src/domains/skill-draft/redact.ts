import type { SkillDraftRedactionCounts } from "./types.js";

const PRIVATE_KEY_RE = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const TOKEN_RE = /\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|AKIA[0-9A-Z]{12,})\b/g;
const SECRET_ASSIGNMENT_RE = /\b(password|passwd|passphrase|token|secret|api[_-]?key|access[_-]?key)\s*([=:])\s*(?!\[REDACTED)([^\s"',;]+)/gi;
const POSIX_HOME_RE = /\/(?:Users|home)\/[^/\s"'`<>]+/g;
const WINDOWS_HOME_RE = /[A-Za-z]:\\Users\\[^\\\s"'`<>]+/g;

/**
 * Redact credential/token shapes and personal absolute paths with fixed
 * placeholders, returning how many replacements each class made.
 */
export function redactSkillDraftText(text: string): { text: string; counts: SkillDraftRedactionCounts } {
  const counts: SkillDraftRedactionCounts = { credentials: 0, personalPaths: 0 };
  let out = text.replace(PRIVATE_KEY_RE, () => {
    counts.credentials += 1;
    return "[REDACTED_PRIVATE_KEY]";
  });
  out = out.replace(BEARER_RE, () => {
    counts.credentials += 1;
    return "[REDACTED_BEARER_TOKEN]";
  });
  out = out.replace(TOKEN_RE, () => {
    counts.credentials += 1;
    return "[REDACTED_TOKEN]";
  });
  out = out.replace(SECRET_ASSIGNMENT_RE, (_match, key: string, separator: string) => {
    counts.credentials += 1;
    return `${key}${separator}[REDACTED_SECRET]`;
  });
  out = out.replace(POSIX_HOME_RE, () => {
    counts.personalPaths += 1;
    return "[PERSONAL_HOME]";
  });
  out = out.replace(WINDOWS_HOME_RE, () => {
    counts.personalPaths += 1;
    return "[PERSONAL_HOME]";
  });
  return { text: out, counts };
}
