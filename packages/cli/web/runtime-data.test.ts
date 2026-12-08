/**
 * The Runtime destination's host half.
 *
 * The shared model and the screen were reviewed where they live; what this suite
 * asserts is what the *host* owes: the page window is named by exactly `limit` and
 * `offset`, a page past the end is a truncated page rather than an idle graph, and a
 * refusal keeps the store's own reason instead of borrowing a generic sentence.
 */
import { describe, expect, test } from "bun:test";
import type { ReadEnvelope, RuntimeDTO, RuntimeWorkflowDTO } from "@mstar-harness/engine/application";
import { copyFor } from "@mstar-harness/ui";

import {
  RUNTIME_PAGE_SIZE,
  RUNTIME_PATH,
  readRuntime,
  runtimeCopy,
  runtimeOutcome,
  runtimePath,
} from "./runtime-data";

const projection = {
  observed: true,
  generation: 7,
  freshness: "current" as const,
  builtAt: "2026-10-25T05:00:00.000Z",
  checkedAt: "2026-10-25T05:01:00.000Z",
  diagnostics: [],
};

const workflow: RuntimeWorkflowDTO = {
  id: "dashboard-shell",
  type: "plan",
  status: "Running",
  phase: "execute",
  branch: { base: "main", source: "work", target: "main" },
  plans: [{ planId: "p-1", status: "Done", progress: "1/2", doneAt: "2026-10-20T00:00:00.000Z", file: null }],
};

const page = (items: RuntimeWorkflowDTO[], total: number): RuntimeDTO => ({
  items,
  total,
  terminalUnregistered: [{ id: "t-1" } as unknown as RuntimeDTO["terminalUnregistered"][number]],
  terminalAdoptions: [],
});

const envelope = (data: RuntimeDTO): ReadEnvelope<RuntimeDTO> => ({
  data,
  storeRevision: null,
  projection,
  collaboration: null,
  execution: null,
});

/** A fetch stand-in that records the path it was asked for. */
function recording(response: () => Response) {
  const seen: string[] = [];
  const impl = (async (input: RequestInfo | URL) => {
    seen.push(String(input));
    return response();
  }) as unknown as typeof fetch;
  return { seen, impl };
}

const refused = (status: number, message?: string): Response =>
  new Response(JSON.stringify({ error: { code: "execution.not-active", message: message ?? "no execution store" } }), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("the page window is the only parameter the read names", () => {
  test("a page is addressed by limit and offset alone", () => {
    const url = new URL(runtimePath(0), "http://localhost");
    expect(url.pathname).toBe(RUNTIME_PATH);
    expect([...url.searchParams.keys()].sort()).toEqual(["limit", "offset"]);
    expect(url.searchParams.get("limit")).toBe(String(RUNTIME_PAGE_SIZE));
    expect(url.searchParams.get("offset")).toBe("0");
  });

  test("a later window moves the offset and keeps the page size", () => {
    const url = new URL(runtimePath(RUNTIME_PAGE_SIZE * 2), "http://localhost");
    expect(url.searchParams.get("offset")).toBe(String(RUNTIME_PAGE_SIZE * 2));
    expect(url.searchParams.get("limit")).toBe(String(RUNTIME_PAGE_SIZE));
  });

  test("the read asks for the window it was given", async () => {
    const recorder = recording(() => refused(409));
    await readRuntime(recorder.impl, RUNTIME_PAGE_SIZE);
    expect(recorder.seen).toEqual([runtimePath(RUNTIME_PAGE_SIZE)]);
  });
});

describe("a settled read becomes the page's outcome", () => {
  test("a full page reports the store's unpaged total, not its own length", () => {
    const outcome = runtimeOutcome({ status: "ready", envelope: envelope(page([workflow], 41)) });
    expect(outcome.kind).toBe("ready");
    if (outcome.kind !== "ready") return;
    expect(outcome.model.shown).toBe(1);
    expect(outcome.model.total).toBe(41);
    expect(outcome.model.truncated).toBe(true);
    expect(outcome.model.workflows.kind).toBe("populated");
  });

  test("a page past the end is truncated, not an empty graph", () => {
    // The rows ran out before the offset did. `empty` would claim the store has no
    // graph at all, which is a different fact from "this window is past the end".
    const outcome = runtimeOutcome({ status: "ready", envelope: envelope(page([], 41)) });
    if (outcome.kind !== "ready") throw new Error("expected a ready outcome");
    expect(outcome.model.workflows.kind).not.toBe("empty");
    expect(outcome.model.shown).toBe(0);
    expect(outcome.model.truncated).toBe(true);
  });

  test("a graph with no rows and no remainder is empty", () => {
    const outcome = runtimeOutcome({ status: "ready", envelope: envelope(page([], 0)) });
    if (outcome.kind !== "ready") throw new Error("expected a ready outcome");
    expect(outcome.model.workflows.kind).toBe("empty");
    expect(outcome.model.truncated).toBe(false);
  });
});

describe("a refusal is the store's reason, not a borrowed sentence", () => {
  test("the server's message reaches the failure", async () => {
    const recorder = recording(() => refused(409, "the execution store is not active"));
    const result = await readRuntime(recorder.impl, 0);
    expect(result).toEqual({ status: "error", message: "the execution store is not active" });
  });

  test("a body that is not an envelope is a failure, not an idle graph", async () => {
    const recorder = recording(
      () => new Response(JSON.stringify({ hello: "world" }), { status: 200, headers: { "content-type": "application/json" } }),
    );
    const result = await readRuntime(recorder.impl, 0);
    expect(result.status).toBe("error");
  });
});

describe("the screen's copy is composed from one dictionary", () => {
  test("its own words are the dictionary's, and its absence arms carry its heading", () => {
    for (const locale of ["en", "zh"] as const) {
      const copy = copyFor(locale);
      const composed = runtimeCopy(copy);
      expect(composed.pageTitle).toBe(copy.runtime.pageTitle);
      expect(composed.empty.heading).toBe(copy.runtime.pageTitle);
      expect(composed.unavailable.heading).toBe(copy.runtime.pageTitle);
      expect(composed.absent.heading).toBe(copy.runtime.pageTitle);
      // The bodies are the shared families, not a second translation of them.
      expect(composed.empty.body).toBe(copy.state.empty.body);
      expect(composed.unavailable.body).toBe(copy.state.unavailable.body);
    }
  });
});
