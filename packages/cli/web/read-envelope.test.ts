/**
 * Joining a list's pages into one snapshot.
 *
 * A list is read page by page, and an offset only addresses rows inside one store
 * state. These tests move the store between two pages and assert the read never
 * presents the concatenation as one list: it restarts against the new state, and
 * refuses when the state will not hold still.
 */
import { describe, expect, test } from "bun:test";

import { readAllListPages } from "./read-envelope";

const PAGE = 2;
const COUNT = 5;

type Move = "none" | "always" | "store" | "document" | "projection";

function server(move: Move) {
  let requests = 0;
  const versions = { store: 1, document: 1, projection: 1 };
  const fetchImpl = (async (url: string) => {
    requests += 1;
    if (move === "always" ? requests > 1 : move !== "none" && requests === 2) {
      const member = move === "always" ? "store" : move;
      versions[member] += 1;
    }
    const offset = Number(new URL(url, "http://dashboard.local").searchParams.get("offset"));
    const items = Array.from({ length: COUNT }, (_, index) => ({ id: `I-${index}` })).slice(offset, offset + PAGE);
    const envelope = {
      data: { items, total: COUNT },
      storeRevision: versions.store,
      documentToken: `token-${versions.document}`,
      projection: { observed: true, generation: versions.projection, freshness: "fresh" },
      collaboration: null,
      execution: null,
    };
    return new Response(JSON.stringify(envelope), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetchImpl, requests: () => requests };
}

const path = (offset: number): string => `/api/list?offset=${offset}&limit=${PAGE}`;

describe("a list read is one snapshot", () => {
  test("a stable store is joined into one list", async () => {
    const { fetchImpl, requests } = server("none");
    const result = await readAllListPages(fetchImpl, path);
    if (result.status !== "ready") throw new Error(`expected ready, got ${result.message}`);
    expect(result.envelope.data.total).toBe(COUNT);
    expect(result.envelope.data.items.map((row) => (row as { id: string }).id)).toEqual(["I-0", "I-1", "I-2", "I-3", "I-4"]);
    expect(requests()).toBe(3);
  });

  for (const move of ["store", "document", "projection"] as const) {
    test(`a \`${move}\` change between pages restarts the read`, async () => {
      const { fetchImpl, requests } = server(move);
      const result = await readAllListPages(fetchImpl, path);
      if (result.status !== "ready") throw new Error(`expected ready, got ${result.message}`);
      // The first pass stopped at the page boundary; the second read the same state
      // from offset 0, so the rows are not a splice of two states.
      expect(result.envelope.data.items).toHaveLength(COUNT);
      expect(requests()).toBe(5);
    });
  }

  test("a store that keeps moving is refused, not joined", async () => {
    const { fetchImpl } = server("always");
    const result = await readAllListPages(fetchImpl, path);
    expect(result.status).toBe("error");
    if (result.status !== "error") throw new Error("expected an error");
    expect(result.message).toContain("not one snapshot");
  });

  test("pages from a replaced authority are refused even when the counters match", async () => {
    let requests = 0;
    const fetchImpl = (async (url: string) => {
      requests += 1;
      const offset = Number(new URL(url, "http://dashboard.local").searchParams.get("offset"));
      const items = Array.from({ length: COUNT }, (_, index) => ({ id: `I-${index}` })).slice(offset, offset + PAGE);
      const envelope = {
        data: { items, total: COUNT },
        storeRevision: 1,
        projection: { observed: true, generation: 1, freshness: "current" },
        collaboration: {
          scope: { kind: "query", key: `issues:*:open:*:*:${PAGE}:${offset}` },
          completeness: "complete",
          asOf: "2026-11-21T00:00:00.000Z",
          authority: { repoKey: "github.com/acme/repo", mode: "local", storeId: requests === 1 ? "store-a" : "store-b", epoch: 1 },
          revision: 1,
        },
        execution: null,
      };
      return new Response(JSON.stringify(envelope), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const result = await readAllListPages(fetchImpl, path);
    if (result.status !== "ready") throw new Error(`expected ready, got ${result.message}`);
    expect(result.envelope.data.items).toHaveLength(COUNT);
    expect(requests).toBe(5);
  });

  test("a normal multi-page list is joined without a restart", async () => {
    let requests = 0;
    const fetchImpl = (async (url: string) => {
      requests += 1;
      const offset = Number(new URL(url, "http://dashboard.local").searchParams.get("offset"));
      const items = Array.from({ length: COUNT }, (_, index) => ({ id: `I-${index}` })).slice(offset, offset + PAGE);
      const envelope = {
        data: { items, total: COUNT },
        storeRevision: 4,
        projection: { observed: false, generation: null, freshness: "unavailable" },
        collaboration: {
          scope: { kind: "query", key: `issues:*:open:*:*:${PAGE}:${offset}` },
          completeness: "complete",
          asOf: "2026-11-21T00:00:00.000Z",
          authority: { repoKey: "github.com/acme/repo", mode: "local", storeId: "store-a", epoch: 1 },
          revision: 4,
        },
        execution: null,
      };
      return new Response(JSON.stringify(envelope), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const result = await readAllListPages(fetchImpl, path);
    if (result.status !== "ready") throw new Error(`expected ready, got ${result.message}`);
    expect(result.envelope.data.items.map((row) => (row as { id: string }).id)).toEqual([
      "I-0",
      "I-1",
      "I-2",
      "I-3",
      "I-4",
    ]);
    expect(requests).toBe(3);
    expect(result.envelope.collaboration?.scope.key).toBe(`assembled:issues:*:open:*:*:${PAGE}:0`);
  });

  test("a partial snapshot page is refused instead of assembled", async () => {
    const fetchImpl = (async (url: string) => {
      const offset = Number(new URL(url, "http://dashboard.local").searchParams.get("offset"));
      const items = Array.from({ length: COUNT }, (_, index) => ({ id: `I-${index}` })).slice(offset, offset + PAGE);
      const envelope = {
        data: { items, total: COUNT },
        storeRevision: 1,
        projection: { observed: false, generation: null, freshness: "unavailable" },
        collaboration: {
          scope: { kind: "query", key: "issues:*:open:*:*:2:0" },
          completeness: "partial",
          asOf: "2026-11-21T00:00:00.000Z",
          authority: { repoKey: "github.com/acme/repo", mode: "local", storeId: "store-a", epoch: 1 },
          revision: 1,
          code: "catalog.discovery.missing-plan",
        },
        execution: null,
      };
      return new Response(JSON.stringify(envelope), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const result = await readAllListPages(fetchImpl, path);
    expect(result.status).toBe("error");
    if (result.status !== "error") throw new Error("expected an error");
    expect(result.message).toContain("catalog.discovery.missing-plan");
  });

  test("an assembled list states its own scope instead of the first page's bounds", async () => {
    const fetchImpl = (async (url: string) => {
      const offset = Number(new URL(url, "http://dashboard.local").searchParams.get("offset"));
      const items = Array.from({ length: COUNT }, (_, index) => ({ id: `I-${index}` })).slice(offset, offset + PAGE);
      const envelope = {
        data: { items, total: COUNT },
        storeRevision: 1,
        projection: { observed: false, generation: null, freshness: "unavailable" },
        collaboration: {
          scope: { kind: "query", key: `issues:*:open:*:*:${PAGE}:${offset}` },
          completeness: "complete",
          asOf: "2026-11-21T00:00:00.000Z",
          authority: { repoKey: "github.com/acme/repo", mode: "local", storeId: "store-a", epoch: 1 },
          revision: 1,
        },
        execution: null,
      };
      return new Response(JSON.stringify(envelope), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const result = await readAllListPages(fetchImpl, path);
    if (result.status !== "ready") throw new Error(`expected ready, got ${result.message}`);
    expect(result.envelope.collaboration?.scope).toEqual({
      kind: "query",
      key: "assembled:issues:*:open:*:*:2:0",
    });
    expect(result.envelope.data.items).toHaveLength(COUNT);
  });
});

describe("a document edit between pages invalidates the paged snapshot", () => {
  const TOTAL = 260;
  const LIMIT = 200;

  function documentServer(change: "once" | "always") {
    let requests = 0;
    const fetchImpl = (async (url: string) => {
      requests += 1;
      const version = change === "once" ? (requests === 1 ? 1 : 2) : requests;
      const offset = Number(new URL(url, "http://dashboard.local").searchParams.get("offset"));
      const items = Array.from({ length: TOTAL }, (_, index) => ({ id: `iter-${index}`, title: `Compass v${version}` }))
        .slice(offset, offset + LIMIT);
      return new Response(
        JSON.stringify({
          data: { items, total: TOTAL },
          storeRevision: 7,
          documentToken: `doc-v${version}`,
          projection: { observed: true, generation: 4, freshness: "fresh" },
          collaboration: null,
          execution: null,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;
    return { fetchImpl, requests: () => requests };
  }

  const iterationsPath = (offset: number): string => `/api/iterations?offset=${offset}&limit=${LIMIT}`;

  test("a compass title change between pages restarts instead of mixing 260 rows", async () => {
    const { fetchImpl, requests } = documentServer("once");
    const result = await readAllListPages(fetchImpl, iterationsPath);
    if (result.status !== "ready") throw new Error(`expected ready, got ${result.message}`);
    const rows = result.envelope.data.items as Array<{ id: string; title: string }>;
    expect(rows).toHaveLength(TOTAL);
    expect(new Set(rows.map((row) => row.id)).size).toBe(TOTAL);
    expect(new Set(rows.map((row) => row.title))).toEqual(new Set(["Compass v2"]));
    expect(requests()).toBe(4);
  });

  test("a document set that keeps moving is refused, not returned", async () => {
    const { fetchImpl } = documentServer("always");
    const result = await readAllListPages(fetchImpl, iterationsPath);
    expect(result.status).toBe("error");
    if (result.status !== "error") throw new Error("expected an error");
    expect(result.message).toContain("not one snapshot");
  });
});

describe("pagination source stamp", () => {
  function stamped(move: "epoch" | "freshness") {
    let requests = 0;
    const fetchImpl = (async (url: string) => {
      requests += 1;
      const moved = requests > 1;
      const offset = Number(new URL(url, "http://dashboard.local").searchParams.get("offset"));
      const items = Array.from({ length: COUNT }, (_, index) => ({ id: `I-${index}` })).slice(offset, offset + PAGE);
      const envelope = {
        data: { items, total: COUNT },
        storeRevision: 3,
        projection: {
          observed: false,
          generation: null,
          freshness: move === "freshness" && moved ? "stale" : "current",
        },
        collaboration: {
          scope: { kind: "query", key: `issues:*:open:*:*:${PAGE}:${offset}` },
          completeness: "complete",
          asOf: "2026-11-21T00:00:00.000Z",
          authority: {
            repoKey: "github.com/acme/repo",
            mode: "local",
            storeId: "store-a",
            epoch: move === "epoch" && moved ? 2 : 1,
          },
          revision: 3,
        },
        execution: null,
      };
      return new Response(JSON.stringify(envelope), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    return { fetchImpl, requests: () => requests };
  }

  test("equal counters in a different authority epoch are not one list", async () => {
    const { fetchImpl, requests } = stamped("epoch");
    const result = await readAllListPages(fetchImpl, path);
    if (result.status !== "ready") throw new Error(`expected ready, got ${result.message}`);
    expect(result.envelope.data.items).toHaveLength(COUNT);
    expect(requests()).toBe(5);
  });

  test("a projection that turns stale between pages is reread, never presented as current", async () => {
    const { fetchImpl, requests } = stamped("freshness");
    const result = await readAllListPages(fetchImpl, path);
    if (result.status !== "ready") throw new Error(`expected ready, got ${result.message}`);
    expect(result.envelope.projection.freshness).toBe("stale");
    expect(requests()).toBe(5);
  });

  test("different execution timestamps do not split stable pages", async () => {
    let requests = 0;
    const fetchImpl = (async (url: string) => {
      requests += 1;
      const offset = Number(new URL(url, "http://dashboard.local").searchParams.get("offset"));
      const items = Array.from({ length: COUNT }, (_, index) => ({ id: `I-${index}` })).slice(offset, offset + PAGE);
      const envelope = {
        data: { items, total: COUNT },
        storeRevision: 3,
        projection: { observed: true, generation: 2, freshness: "current" },
        collaboration: {
          scope: { kind: "query", key: `issues:*:open:*:*:${PAGE}:${offset}` },
          completeness: "complete",
          asOf: "2026-11-21T00:00:00.000Z",
          authority: { repoKey: "github.com/acme/repo", mode: "local", storeId: "store-a", epoch: 1 },
          revision: 3,
        },
        execution: { asOf: new Date(Date.UTC(2026, 10, 21, 0, 0, requests)).toISOString() },
      };
      return new Response(JSON.stringify(envelope), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const result = await readAllListPages<{ items: Array<{ id: string }>; total: number }>(fetchImpl, path);
    if (result.status !== "ready") throw new Error(`expected ready, got ${result.message}`);
    expect(result.status).toBe("ready");
    expect(result.envelope.data.items.map((row) => row.id)).toEqual(["I-0", "I-1", "I-2", "I-3", "I-4"]);
    expect(new Set(result.envelope.data.items.map((row) => row.id)).size).toBe(COUNT);
    expect(requests).toBe(3);
  });

  for (const component of ["storeId", "epoch", "revision"] as const) {
    test(`execution observation \`${component}\` is not a pagination state input`, async () => {
      let requests = 0;
      const fetchImpl = (async (url: string) => {
        requests += 1;
        const offset = Number(new URL(url, "http://dashboard.local").searchParams.get("offset"));
        const items = Array.from({ length: COUNT }, (_, index) => ({ id: `I-${index}` })).slice(offset, offset + PAGE);
        const envelope = {
          data: { items, total: COUNT },
          storeRevision: 3,
          projection: { observed: false, generation: null, freshness: "current" },
          collaboration: null,
          execution: {
            asOf: "2026-11-21T00:00:00.000Z",
            ...{ [component]: requests === 1 ? "store-a" : "store-b" },
          },
        };
        return new Response(JSON.stringify(envelope), { status: 200, headers: { "content-type": "application/json" } });
      }) as unknown as typeof fetch;
      const result = await readAllListPages(fetchImpl, path);
      if (result.status !== "ready") throw new Error(`expected ready, got ${result.message}`);
      expect(result.envelope.data.items).toHaveLength(COUNT);
      expect(requests).toBe(3);
    });
  }

  test("an unavailable execution code remains a pagination state input", async () => {
    let requests = 0;
    const fetchImpl = (async (url: string) => {
      requests += 1;
      const offset = Number(new URL(url, "http://dashboard.local").searchParams.get("offset"));
      const items = Array.from({ length: COUNT }, (_, index) => ({ id: `I-${index}` })).slice(offset, offset + PAGE);
      const envelope = {
        data: { items, total: COUNT },
        storeRevision: 3,
        projection: { observed: false, generation: null, freshness: "current" },
        collaboration: null,
        execution: { asOf: null, code: requests === 1 ? "store.unreadable" : "store.not-initialized" },
      };
      return new Response(JSON.stringify(envelope), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const result = await readAllListPages(fetchImpl, path);
    if (result.status !== "ready") throw new Error(`expected ready, got ${result.message}`);
    expect(result.envelope.execution).toEqual({ asOf: null, code: "store.not-initialized" });
    expect(requests).toBe(5);
  });
});
