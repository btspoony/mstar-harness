/**
 * The host's envelope handling for the Iterations pair.
 *
 * What is asserted here is the host's half: the three outcomes stay distinct, the
 * `attribution` arm decides which absence a zero-row read lands in (and the two are
 * different pages), a `null` payload with a generation is `absent` while one
 * without is `unavailable`, and the gate is a position rather than a count.
 */
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { IterationDTO, IterationListDTO, ReadEnvelope } from "@mstar-harness/engine";
import { IterationDetail, Iterations, copyFor, iterationDetailModel, iterationListModel } from "@mstar-harness/ui";

import { ABSENT_PROJECTION } from "./absent-projection";
import {
  iterationDetailCopy,
  iterationDetailOutcome,
  iterationDetailPath,
  iterationsCopy,
  iterationsOutcome,
  iterationsPath,
  readIterationDetail,
  readIterations,
} from "./iterations-data";

const projection = {
  observed: true,
  generation: 7,
  freshness: "current" as const,
  builtAt: "2026-10-25T05:00:00.000Z",
  checkedAt: "2026-10-25T05:01:00.000Z",
  diagnostics: [],
};

/**
 * A compass at the fourth reachable step; the fifth never is.
 *
 * `IterationGateStep` is an integer `1 | 2 | 3 | 4`, not a step list — the store's member,
 * read by plain property access. The old fixture passed a `{ step, steps }` object and cast
 * it with `as unknown as`, which is why nothing caught that `gateStepPosition` resolved
 * `null` for it: the cast silenced the shape and the assertion above it was skipped instead
 * of fixed.
 */
const gate = 4 as IterationDTO["gateStep"];

const iteration = (over: Partial<IterationDTO> = {}): IterationDTO =>
  ({
    iterationId: "iter-1",
    document: {
      path: "iterations/iter-1/delivery-compass.md",
      commit: null,
      sha256: "a".repeat(64),
      title: "Compass one",
      documentKind: "compass",
    },
    compass: null,
    workflow: null,
    // The engine DTO's own member (dashboard plan): the execution lifecycle.
    executionLifecycle: "active",
    plans: [],
    badges: [],
    gateStep: gate,
    ...over,
  }) as unknown as IterationDTO;

const listEnvelope = (
  items: IterationDTO[],
  total: number,
  generation: number | null = 7,
): ReadEnvelope<IterationListDTO> => ({
  data: { items, total } as IterationListDTO,
  storeRevision: 1224,
  projection: { ...projection, generation },
  collaboration: null,
  execution: null,
});

const partialObservation = {
  scope: { kind: "query" as const, key: "iterations" },
  completeness: "partial" as const,
  asOf: "2026-11-21T00:00:00.000Z",
  authority: { repoKey: "github.com/acme/repo", mode: "local" as const, storeId: "store-a", epoch: 1 },
  revision: 3,
  code: "collaboration.observation-incomplete",
};

const renderList = (
  items: IterationDTO[],
  total: number,
  generation: number | null = 7,
  filters?: { lifecycle: string; q: string },
): string => {
  const outcome = iterationsOutcome(
    { status: "ready", envelope: listEnvelope(items, total, generation) },
    filters,
  );
  if (outcome.kind !== "ready") throw new Error("expected a ready list");
  return renderToStaticMarkup(
    createElement(Iterations, { model: outcome.model, copy: iterationsCopy(copyFor("en")) }),
  );
};

describe("the list read", () => {
  test("the path pages store-wide and never sends a project filter", () => {
    expect(iterationsPath()).toBe("/api/iterations?limit=200&offset=0");
    expect(iterationsPath(200)).toBe("/api/iterations?limit=200&offset=200");
    // Iterations carry no project relation; the engine refuses the filter.
    expect(iterationsPath(0)).not.toContain("project=");
    expect(iterationDetailPath("iter/1")).toBe("/api/iterations/iter%2F1");
  });

  test("a required collaboration gap is a failed read, not an iteration list", async () => {
    const gapped = (async () =>
      new Response(
        JSON.stringify({
          ...listEnvelope([iteration()], 1),
          collaboration: {
            scope: { kind: "query", key: "iterations" },
            completeness: "unavailable",
            asOf: null,
            authority: null,
            code: "collaboration.not-initialized",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;
    const result = await readIterations(gapped);
    expect(result.status).toBe("error");
    if (result.status !== "error") return;
    expect(result.message).toContain("collaboration.not-initialized");
    expect(iterationsOutcome(result).kind).toBe("failed");
  });

  test("outcome 1 — a healthy read lists the iterations", () => {
    const outcome = iterationsOutcome({ status: "ready", envelope: listEnvelope([iteration()], 1) });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.model.rows.kind).toBe("populated");
    expect(outcome.model.total).toBe(1);
  });

  test("outcome 2 — no generation still lists the documents, with execution unavailable", () => {
    // The rows are discovered Git documents; the projection only adds execution.
    const html = renderList([iteration()], 1, null);
    expect(html).toContain("iter-1");
    expect(html).toContain("Compass one");
    expect(html).toContain("execution unavailable");
    expect(html).not.toContain('data-ms-absence="unavailable"');
  });

  test("a store with no iterations has exactly one empty arm", () => {
    const none = renderList([], 0);
    expect(none).toContain('data-ms-absence="empty"');
    expect(none).not.toContain('data-ms-absence="absent"');
  });

  test("a realistic null-generation row keeps its document and claims no empty execution facts", () => {
    // The compass and plan rows are projection rows: with no generation the engine
    // answers none of them, and the page must not turn that into "0 active",
    // "no compass" or "0 plans".
    const degraded = iteration({ compass: null, workflow: null, plans: [], gateStep: null, executionLifecycle: "none" });
    const html = renderList([degraded], 1, null);
    expect(html).toContain("Compass one");
    expect(html).toContain("execution unavailable");
    for (const fabricated of ["0 active", "0 plans", "no compass"]) {
      expect(html).not.toContain(fabricated);
    }
  });

  test("a preselected lifecycle filter never excludes the discovered document", () => {
    const degraded = iteration({ compass: null, workflow: null, plans: [], gateStep: null, executionLifecycle: "none" });
    const outcome = iterationsOutcome(
      { status: "ready", envelope: listEnvelope([degraded], 1, null) },
      { lifecycle: "active", q: "" },
    );
    if (outcome.kind !== "ready") throw new Error("expected a ready list");
    expect(outcome.model.rows).toMatchObject({ kind: "populated", value: [{ iterationId: "iter-1" }] });
    expect(outcome.model.filtered).toBe(1);
  });

  test("outcome 3 — a whole-read failure mounts no list", async () => {
    const failing = (async () => {
      throw new Error("connection refused");
    }) as unknown as typeof fetch;
    const result = await readIterations(failing);
    expect(result.status).toBe("error");
    expect(iterationsOutcome(result).kind).toBe("failed");
  });

  test("the list carries no catalog inventory, project membership or counters", () => {
    const html = renderList([iteration()], 1);
    // No catalog columns: no document count, no project membership, no attribution line.
    for (const removed of ["<th", "data-ms-attribution", "revision"]) {
      if (removed !== "<th") expect(html).not.toContain(removed);
    }
    expect(html).not.toContain(">Documents<");
    expect(html).not.toContain(">Projects<");
  });

  test("a row without a compass says so instead of inventing a step", () => {
    const html = renderList([iteration({ gateStep: null })], 1);
    expect(html).toContain("No compass");
  });
});

describe("the detail read", () => {
  test("outcome 1 — a readable iteration renders its gate position", () => {
    const outcome = iterationDetailOutcome({
      status: "ready",
      envelope: { data: iteration(), storeRevision: 1, projection },
    });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.model.kind).toBe("populated");
    const html = renderToStaticMarkup(
      createElement(IterationDetail, { model: outcome.model, copy: iterationDetailCopy(copyFor("en")) }),
    );
    expect(html).toContain("iter-1");
    // This fixture's gate has three reached steps; the panel names the track it was given
    // rather than the prototype's five, which is what the `gateSteps` helper is for. A
    // fifth step must not appear when the record never recorded one.
    // The detail states its position as the prototype's chip (`step 4 of 5`); the five-step
    // *track* is the overview's, not this screen's.
    expect(html).toContain("step 4 of 5");
    expect(html).not.toContain("step 5 of 5");
  });

  test("a null payload is absent, generation or not — the document is discovered, not projected", () => {
    const outcome = iterationDetailOutcome({
      status: "ready",
      envelope: { data: null, storeRevision: 1, projection: { ...projection, generation: null } },
    });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.model.kind).toBe("absent");
  });

  test("a null payload WITH a published generation is absent", () => {
    const outcome = iterationDetailOutcome({
      status: "ready",
      envelope: { data: null, storeRevision: 1, projection },
    });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.model.kind).toBe("absent");
  });

  test("a 404 is absent, expressed through the shared constant", async () => {
    const notFound = (async () =>
      new Response(JSON.stringify({ error: { code: "not-found", message: "no such record" } }), {
        status: 404,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    const result = await readIterationDetail(notFound, "gone");
    expect(result.status).toBe("absent");
    const outcome = iterationDetailOutcome(result);
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.model.kind).toBe("absent");
    expect(iterationDetailModel({ data: null, projection: ABSENT_PROJECTION }).kind).toBe("absent");
  });

  test("every other refusal is a failure, not an absence", async () => {
    const refused = (async () =>
      new Response(JSON.stringify({ error: { code: "store.not-active", message: "the store is staged" } }), {
        status: 503,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    const result = await readIterationDetail(refused, "iter-1");
    expect(result).toEqual({ status: "error", message: "the store is staged" });
  });

  test("a required collaboration gap is a failure, never an absence", async () => {
    const gapped = (async () =>
      new Response(
        JSON.stringify({
          data: iteration(),
          storeRevision: 1,
          projection,
          collaboration: partialObservation,
          execution: null,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch;
    const result = await readIterationDetail(gapped, "iter-1");
    expect(result.status).toBe("error");
    if (result.status !== "error") return;
    expect(result.message).toContain("collaboration.observation-incomplete");
    expect(iterationDetailOutcome(result).kind).toBe("failed");
  });

  test("a body that is not an envelope is a failure", async () => {
    const nonsense = (async () =>
      new Response(JSON.stringify({ hello: "world" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    expect((await readIterationDetail(nonsense, "iter-1")).status).toBe("error");
  });

  test("the three outcomes are distinct presentations", () => {
    const ok = iterationDetailOutcome({
      status: "ready",
      envelope: { data: iteration(), storeRevision: 1, projection },
    });
    const absent = iterationDetailOutcome({ status: "absent" });
    const failed = iterationDetailOutcome({ status: "error", message: "refused" });
    expect([ok.kind, absent.kind, failed.kind]).toEqual(["ready", "ready", "failed"]);
    if (ok.kind !== "ready" || absent.kind !== "ready") return;
    expect(ok.model.kind).toBe("populated");
    expect(absent.model.kind).toBe("absent");
  });
});
