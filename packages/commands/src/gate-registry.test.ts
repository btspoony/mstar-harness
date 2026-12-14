import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { GATE_RECEIPT_SURFACES, validateGateRegistry, type GateRecord } from "@mstar-harness/engine/kernel";
import { getCommandDefinitions } from "./definitions.js";
import { getCommandSchemas } from "./families/schema.js";
import { GATE_RECORDS } from "./gate-registry.js";

const definitions = getCommandDefinitions();
const records = Object.values(GATE_RECORDS);

describe("live gate registry", () => {
  test("classifies every canonical command exactly once and no retired command", () => {
    expect(() => validateGateRegistry(definitions, records)).not.toThrow();
    const live = new Set(definitions.map((definition) => definition.id));
    const classified = records.map((record) => record.id);
    expect(new Set(classified).size).toBe(classified.length);
    expect(classified.filter((id) => !live.has(id))).toEqual([]);
    expect(definitions.filter((definition) => GATE_RECORDS[definition.id] === undefined).map((d) => d.id)).toEqual([]);
  });

  test("keeps every live read ceremony-free in the descriptor callers read", () => {
    const schemas = getCommandSchemas(definitions);
    const reads = records.filter((record) => record.risk === "read");
    expect(reads.length).toBeGreaterThan(0);
    for (const record of reads) {
      const descriptor = schemas.find((schema) => schema.id === record.id);
      expect(descriptor, record.id).toBeDefined();
      const tokenRequirements = descriptor!.requirements.filter((entry) => entry.tokenKind !== undefined);
      expect(tokenRequirements.map((entry) => `${record.id}:${entry.name}:${entry.tokenKind}`), record.id).toEqual([]);
      const requiredExpect = descriptor!.cli.options.some((option) => option.key === "expect" && option.required);
      expect(requiredExpect, `${record.id} requires --expect`).toBe(false);
    }
  });

  test("classifies the three provider-bound remote reads as ceremony-free reads", () => {
    // Their answer informs a later decision; it performs no mutation, so it is a
    // read and must not be elevated merely because an operator acts on it.
    const remoteReads = [
      "store.collaboration.remote.status",
      "store.collaboration.remote.outbox-pending",
      "store.collaboration.remote.outbox-show",
    ];
    const schemas = getCommandSchemas(definitions);
    for (const id of remoteReads) {
      expect(GATE_RECORDS[id], id).toMatchObject({ id, risk: "read" });
      const descriptor = schemas.find((schema) => schema.id === id);
      expect(descriptor, id).toBeDefined();
      expect(descriptor!.requirements.filter((entry) => entry.tokenKind !== undefined), id).toEqual([]);
      expect(descriptor!.cli.options.some((option) => option.key === "expect" && option.required), id).toBe(false);
    }
  });

  test("proves every reversible local write with an operation receipt, never a file", () => {
    const reversible = records.filter((record) => record.risk === "reversible-local-write");
    expect(reversible.length).toBeGreaterThan(0);
    for (const record of reversible) {
      expect(GATE_RECEIPT_SURFACES, record.id).toContain((record as Extract<GateRecord, { risk: "reversible-local-write" }>).receipt);
    }
    // A file the handler wrote is not a transaction receipt (AC-3).
    expect(GATE_RECEIPT_SURFACES).not.toContain("filesystem");
  });

  test("gives every elevated command a complete, resolvable gate", () => {
    const elevated = records.filter(
      (record): record is Extract<GateRecord, { risk: "destructive-or-privileged" }> => record.risk === "destructive-or-privileged",
    );
    expect(elevated.length).toBeGreaterThan(0);
    for (const record of elevated) {
      for (const field of ["owner", "trigger", "protectedRisk", "testSelector"] as const) {
        expect(record[field].trim().length, `${record.id}.${field}`).toBeGreaterThan(0);
      }
      expect(record.recovery.registrationId.trim().length, `${record.id}.recovery`).toBeGreaterThan(0);
      const [file, name] = record.testSelector.split("::");
      expect(Boolean(file) && Boolean(name), `${record.id}: testSelector must be <file>::<test name>`).toBe(true);
      expect(existsSync(file!), `${record.id}: ${file} does not exist`).toBe(true);
      expect(readFileSync(file!, "utf8").includes(name!), `${record.id}: ${file} declares no test named ${name}`).toBe(true);
    }
  });
});
