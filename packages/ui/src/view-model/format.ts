/**
 * Formatting that has to be identical in both hosts.
 *
 * Pure string work: no DOM, no clock, no locale lookup. A stored timestamp is
 * never re-derived from the clock, and an absent one says so instead of borrowing
 * the read time.
 *
 * see packages/ui/src/view-model/format.test.ts
 */
/** The copy for a value the record does not carry. */
export const UNKNOWN_DATE = "Date unknown";

/** The copy for a value the read did not determine (never `0`, never blank). */
export const NOT_KNOWN = "Not known";

/**
 * A stored timestamp in the prototype's own display form (`prototype.html`):
 * `2026-10-23 09:14`.
 *
 * One formatter for every timestamp, because a timestamp on a detail line is the
 * same fact as a timestamp in a cell — the cell only drops the year and the
 * seconds (`formatShortDate`). What is re-formatted is the SEPARATOR and the
 * precision the prototype draws; the instant, the zone and the digits are the
 * stored ones. A value that is not a timestamp keeps itself (`Date unknown` when
 * absent), so nothing here invents or shifts a date.
 */
export function formatDate(value: string | null | undefined): string {
  const lexeme = typeof value === "string" ? value.trim() : "";
  if (lexeme === "") return UNKNOWN_DATE;
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(lexeme);
  if (match === null) return lexeme;
  const [, year, month, day, hour, minute] = match;
  return `${year}-${month}-${day} ${hour}:${minute}`;
}

/**
 * The clock time alone, `13:56:02` — what the prototype's identity line prints for when the
 * projection was built and when the page was read. Its own line shows a bare time, not an
 * ISO string and not a date: the reader already knows which day they are looking at.
 *
 * A value with no time part falls back to itself, so a non-timestamp reads as what it is
 * rather than as `NaN:NaN:NaN`.
 */
export function formatClock(value: string | null | undefined): string {
  const lexeme = typeof value === "string" ? value.trim() : "";
  if (lexeme === "") return UNKNOWN_DATE;
  const match = /^\d{4}-\d{2}-\d{2}[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(lexeme);
  if (match === null) return lexeme;
  const [, hour, minute, second] = match;
  return `${hour}:${minute}:${second ?? "00"}`;
}

export function formatShortDate(value: string | null | undefined): string {
  const full = formatDate(value);
  const match = /^\d{4}-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(full);
  if (match === null) return full;
  const [, month, day, hour, minute] = match;
  return hour === undefined ? `${month}-${day}` : `${month}-${day} ${hour}:${minute}`;
}

/**
 * One long-text field: the stored text with its line breaks preserved and no
 * interpretation. Empty text is `null` so the caller renders its own absence
 * arm rather than an empty paragraph.
 */
export function longText(value: string | null | undefined): string | null {
  const lexeme = typeof value === "string" ? value.trim() : "";
  return lexeme === "" ? null : lexeme;
}

/** `done/total` as the row prints it, or `null` when there is no measured total. */
export function progressText(progress: { done: number; total: number } | null): string | null {
  return progress === null ? null : `${progress.done}/${progress.total}`;
}

/** A count and its noun, pluralized: `1 issue` / `2 issues`. */
export function countText(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/**
 * A value that may be absent in three different ways. The caller passes the copy
 * for each, because "the record carries no owner" and "the read could not tell"
 * are not the same sentence (IA §5 rule 4).
 */
export function textOr(value: string | null | undefined, whenAbsent: string): string {
  const lexeme = typeof value === "string" ? value.trim() : "";
  return lexeme === "" ? whenAbsent : lexeme;
}


