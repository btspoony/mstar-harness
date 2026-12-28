/** Public field contract for the `mstar.review/v1` envelope. */
export const MSTAR_REVIEW_V1_PAYLOAD_SCHEMA = {
  schema: { required: true, type: "string", description: "Must be mstar.review/v1." },
  verdict: { required: true, type: "string", description: "Harness PR verdict." },
  summary_md: { required: false, type: "string", description: "Seat's review narrative in Markdown; optional \u2014 the engine no longer fabricates a summary." },
  findings: { required: true, type: "array", description: "Review findings with harness merge-class vocabulary; optional Scoring V2 fields: confidence (high | medium | low), evidence_tier (executed | cross-file-trace | single-file-static)." },
  tally: { required: false, type: "object", description: "Optional computed tally; when present, full shape and verdict consistency are validated; optional band: mergeable | good | pass | fail (absent = legacy-valid); optional Scoring V2 fields: confidence { pct, tier }, dimensions (4 delivery dimensions), calibration_status (beta | calibrated), score_version, caps." },
  target: { required: false, type: "object", description: "Optional target identity." },
  coverage_notes: { required: false, type: "array", description: "Non-finding coverage declarations routed out of findings[]." },
  truncated_scopes: { required: false, type: "array", description: "Single-line truncated-coverage declarations routed out of findings[]." },
  incomplete: { required: false, type: "object", description: 'Declared cause + unscanned scope of a bounded/stopped run \u2014 { reason: string; unscanned: string[] }; required exactly when verdict is "incomplete" and rejected for every other verdict.' },
} as const;
