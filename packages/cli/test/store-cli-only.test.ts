/** Command-owned CLI coverage for store-level commands, which are CLI-only. */
import { describe, expect, test } from "bun:test";
import { runCli } from "./harness";

describe("store collaboration lifecycle surface", () => {
  test("store collaboration advertises its remaining operator verbs", () => {
    const help = runCli(["store", "collaboration", "--help"]);
    expect(help.exitCode).toBe(0);
    for (const verb of ["restore", "adopt", "bind", "show", "withdraw"]) {
      expect({ verb, listed: new RegExp(`^\\s+${verb}(?:\\s|$)`, "m").test(help.stdout) }).toEqual({ verb, listed: true });
    }
    for (const retired of ["plan", "apply", "activate"]) {
      expect({ retired, listed: new RegExp(`^\\s+${retired}(?:\\s|$)`, "m").test(help.stdout) }).toEqual({ retired, listed: false });
    }
  });

  test("each collaboration verb publishes its own required inputs and stays on the CLI", async () => {
    const expectations = [
      ["restore", ["harness", "backup"]],
    ] as const;
    for (const [verb, required] of expectations) {
      const help = runCli(["store", "collaboration", verb, "--help"]);
      expect([verb, help.exitCode]).toEqual([verb, 0]);
      expect([verb, help.stdout.includes(`Required inputs: ${required.join(", ")}`)]).toEqual([verb, true]);
      const descriptor = runCli(["schema", "--command", `store.collaboration.${verb}`]);
      expect([verb, descriptor.exitCode]).toEqual([verb, 0]);
      const published = JSON.parse(descriptor.stdout) as {
        data: { transport?: string; descriptor: { input: { required?: string[] } } };
      };
      expect([verb, published.data.transport]).toEqual([verb, "cli"]);
      expect([verb, published.data.descriptor.input.required]).toEqual([verb, required]);
    }
  });

  test("store collaboration advertises the selector-observation withdrawal on the CLI only", () => {
    const help = runCli(["store", "collaboration", "withdraw", "--help"]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("Required inputs: harness, operator, reason, out");
    expect(help.stdout).toContain("create-only");

    const listed = runCli(["store", "collaboration", "--help"]);
    expect(/\bwithdraw\b/.test(listed.stdout)).toBe(true);

    const descriptor = runCli(["schema", "--command", "store.collaboration.withdraw"]);
    expect(descriptor.exitCode).toBe(0);
    const published = JSON.parse(descriptor.stdout) as {
      data: { transport?: string; descriptor: { input: { required?: string[] } } };
    };
    expect(published.data.transport).toBe("cli");
    expect(published.data.descriptor.input.required).toEqual(["harness", "operator", "reason", "out"]);
  });
});

describe("store-level discovery", () => {
  test("family discovery marks every store member CLI-only", () => {
    // An agent that lists the family must learn the tool does not exist, not
    // call a missing tool and guess.
    const result = runCli(["schema", "--family", "store"]);
    expect(result.exitCode).toBe(0);
    const members = (JSON.parse(result.stdout) as { data: { members: Array<{ id: string; transport?: string }> } })
      .data.members;
    expect(members.length).toBeGreaterThan(0);
    expect(members.every((member) => member.transport === "cli")).toBe(true);
    expect(members.some((member) => member.id === "store.backup")).toBe(true);
  });
});

describe("store-level leaf discovery", () => {
  test("a store command's leaf descriptor is marked CLI-only, a runtime one is not", () => {
    const store = runCli(["schema", "--command", "store.backup"]);
    expect(store.exitCode).toBe(0);
    expect((JSON.parse(store.stdout) as { data: { transport?: string } }).data.transport).toBe("cli");

    const runtime = runCli(["schema", "--command", "plan.progress"]);
    expect(runtime.exitCode).toBe(0);
    expect((JSON.parse(runtime.stdout) as { data: { transport?: string } }).data.transport).toBeUndefined();
  });
});
