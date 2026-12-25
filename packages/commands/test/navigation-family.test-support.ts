import { expect } from "bun:test";
import { OUTCOME_CLASSIFICATION, withClassifiedNavigation, type OutcomeCell } from "../src/navigation-coverage.js";
import type { CommandEnvelope } from "../src/types.js";

function assertCell(cell: OutcomeCell | undefined): void {
  expect(cell).toBeDefined();
  if (typeof cell === "string") {
    expect(["root-unresolved", "caller-decides", "usage-correction", "external-action-required", "peer-owned-surface"]).toContain(cell);
  } else {
    expect(Array.isArray(cell)).toBe(true);
    expect(cell!.length).toBeGreaterThan(0);
    for (const token of cell!) expect(typeof token === "string" && token.length > 0).toBe(true);
  }
}

export function assertFamilyInventory(ids: readonly string[]): void {
  for (const id of ids) {
    const cells = OUTCOME_CLASSIFICATION[id];
    expect(cells, `${id} has an explicit classification row`).toBeDefined();
    assertCell(cells?.ok);
    assertCell(cells?.refused);
  }
}

export function assertWrapperOutcome(id: string): void {
  const cells = OUTCOME_CLASSIFICATION[id]!;
  for (const status of ["ok", "refused"] as const) {
    const envelope: CommandEnvelope = status === "ok"
      ? { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data: {} }
      : { version: 1, command: id, status: "refused", code: `${id}.synthetic-refused`, exitCode: 1, message: "synthetic" };
    const wrapped = withClassifiedNavigation(envelope, { cwd: process.cwd() });
    const cell = cells[status];
    if (typeof cell === "string") {
      expect(wrapped.next).toBeUndefined();
      expect(wrapped.details?.navigation).toEqual({ reason: cell, detail: expect.any(String) });
    } else {
      // see packages/commands/src/navigation-coverage.ts (withClassifiedNavigation) — producer ok argv is never invented by the wrapper when absent.
      expect(wrapped.next).toBeUndefined();
      expect(wrapped.details?.navigation).toBeUndefined();
    }
  }
}

export function assertClassifiedEnvelope(envelope: CommandEnvelope): void {
  if (envelope.status !== "ok" && envelope.status !== "refused") return;
  const hasNext = envelope.next !== undefined;
  const hasTerminal = envelope.details?.navigation !== undefined;
  expect(hasNext || hasTerminal, `${envelope.command}.${envelope.status} publishes navigation`).toBe(true);
  if (hasNext) {
    expect(envelope.next!.length).toBeGreaterThan(0);
    for (const argv of envelope.next!) {
      expect(argv.length).toBeGreaterThan(0);
      expect(argv[0]).toBe("mstar");
    }
  } else {
    expect(envelope.next).toBeUndefined();
    expect(envelope.details?.navigation).toMatchObject({ reason: expect.any(String), detail: expect.any(String) });
  }
}
