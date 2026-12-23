type CaptureLike = { checkpoint: string; scenario: string; relPath: string };

export type PairedCaptures<C extends CaptureLike> = {
  scenario: string;
  base: C | null;
  checkpoints: Array<{ checkpoint: string; capture: C | null }>;
};

export function pairEvidenceCaptures<C extends CaptureLike>(
  checkpoints: readonly string[],
  captures: readonly C[],
): PairedCaptures<C>[] {
  const checkpointSet = new Set<string>();
  for (const checkpoint of checkpoints) {
    if (checkpoint && checkpoint !== "Base") checkpointSet.add(checkpoint);
  }
  for (const capture of captures) {
    if (capture.checkpoint && capture.checkpoint !== "Base") checkpointSet.add(capture.checkpoint);
  }
  const orderedCheckpoints = [...checkpointSet].sort((a, b) =>
    a.localeCompare(b, "en", { numeric: true }),
  );

  const scenarios: string[] = [];
  const seenScenarios = new Set<string>();
  for (const capture of captures) {
    if (!seenScenarios.has(capture.scenario)) {
      seenScenarios.add(capture.scenario);
      scenarios.push(capture.scenario);
    }
  }

  return scenarios.map((scenario) => {
    const rows = captures.filter((capture) => capture.scenario === scenario);
    const base = rows.find((capture) => capture.checkpoint === "Base") ?? null;
    return {
      scenario,
      base,
      checkpoints: orderedCheckpoints.map((checkpoint) => ({
        checkpoint,
        capture: rows.find((capture) => capture.checkpoint === checkpoint) ?? null,
      })),
    };
  });
}
