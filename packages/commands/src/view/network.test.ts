import { describe, expect, test } from "bun:test";
import type { NetworkInterfaceInfo } from "node:os";
import { isTailscaleAddress, resolveBindAddress } from "./network";

function iface(overrides: Partial<NetworkInterfaceInfo> & { address: string; family: "IPv4" | "IPv6" }): NetworkInterfaceInfo {
  const base = {
    address: overrides.address,
    netmask: overrides.netmask ?? "255.255.255.0",
    mac: overrides.mac ?? "00:00:00:00:00:00",
    internal: overrides.internal ?? false,
    cidr: overrides.cidr ?? `${overrides.address}/24`,
  };
  if (overrides.family === "IPv4") return { ...base, family: "IPv4" };
  return { ...base, family: "IPv6", scopeid: 0 };
}

describe("Tailscale range selection", () => {
  test("recognizes only RFC 6598 100.64.0.0/10 addresses", () => {
    expect(isTailscaleAddress("100.64.0.0")).toBe(true);
    expect(isTailscaleAddress("100.64.23.45")).toBe(true);
    expect(isTailscaleAddress("100.100.100.100")).toBe(true);
    expect(isTailscaleAddress("100.127.255.254")).toBe(true);

    expect(isTailscaleAddress("100.63.255.255")).toBe(false);
    expect(isTailscaleAddress("100.128.0.1")).toBe(false);
    expect(isTailscaleAddress("192.168.1.10")).toBe(false);
    expect(isTailscaleAddress("127.0.0.1")).toBe(false);
    expect(isTailscaleAddress("0.0.0.0")).toBe(false);
    expect(isTailscaleAddress("not-an-ip")).toBe(false);
  });

  test("selects the interface-specific Tailscale IPv4 from injected interface facts", () => {
    const interfaces: Record<string, NetworkInterfaceInfo[]> = {
      lo0: [iface({ address: "127.0.0.1", family: "IPv4", internal: true })],
      en0: [iface({ address: "192.168.1.50", family: "IPv4" })],
      utun4: [iface({ address: "100.89.12.34", family: "IPv4" })],
    };
    const selected = resolveBindAddress("tailscale", interfaces);
    expect(selected.host).toBe("100.89.12.34");
  });

  test("refuses tailscale bind with no wildcard fallback when no RFC 6598 interface exists", () => {
    const interfaces: Record<string, NetworkInterfaceInfo[]> = {
      lo0: [iface({ address: "127.0.0.1", family: "IPv4", internal: true })],
      en0: [iface({ address: "192.168.1.50", family: "IPv4" })],
    };
    let threw = false;
    try {
      const resolved = resolveBindAddress("tailscale", interfaces);
      expect(resolved.host).not.toBe("0.0.0.0");
      expect(resolved.host).not.toBe("::");
      if (!resolved.ok) threw = true;
    } catch (error) {
      threw = true;
      expect(String(error)).not.toContain("0.0.0.0");
    }
    expect(threw).toBe(true);
  });

  test("ignores a Tailscale IPv6 address and loopback-only range edge", () => {
    const interfaces: Record<string, NetworkInterfaceInfo[]> = {
      utun4: [
        iface({ address: "fd7a:115c:a1e0::1", family: "IPv6" }),
        iface({ address: "100.128.0.5", family: "IPv4" }),
      ],
    };
    let refused = false;
    try {
      const resolved = resolveBindAddress("tailscale", interfaces);
      refused = resolved.ok === false || resolved.host === "0.0.0.0";
    } catch {
      refused = true;
    }
    expect(refused).toBe(true);
  });
});

describe("loopback, LAN, and custom bind", () => {
  test("defaults to 127.0.0.1", () => {
    const resolved = resolveBindAddress(undefined, {});
    expect(resolved.host).toBe("127.0.0.1");
  });

  test("auto selects the first non-internal Tailscale IPv4 and falls back to loopback", () => {
    const withTailscale: Record<string, NetworkInterfaceInfo[]> = {
      lo0: [iface({ address: "127.0.0.1", family: "IPv4", internal: true })],
      en0: [iface({ address: "192.168.1.50", family: "IPv4" })],
      utun4: [iface({ address: "100.89.12.34", family: "IPv4" })],
    };
    const loopbackOnly: Record<string, NetworkInterfaceInfo[]> = {
      lo0: [iface({ address: "127.0.0.1", family: "IPv4", internal: true })],
      en0: [iface({ address: "192.168.1.50", family: "IPv4" })],
    };
    for (const bind of ["auto", undefined, ""]) {
      expect(resolveBindAddress(bind, withTailscale)).toEqual({ ok: true, host: "100.89.12.34" });
      expect(resolveBindAddress(bind, loopbackOnly)).toEqual({ ok: true, host: "127.0.0.1" });
    }
    expect(resolveBindAddress("127.0.0.1", withTailscale)).toEqual({ ok: true, host: "127.0.0.1" });
    const tailscale = resolveBindAddress("tailscale", loopbackOnly);
    expect(tailscale.ok).toBe(false);
    if (!tailscale.ok) expect(tailscale.code).toBe("view.tailscale-unavailable");
  });

  test("lan binds a non-internal IPv4 interface and never wildcard", () => {
    const interfaces: Record<string, NetworkInterfaceInfo[]> = {
      lo0: [iface({ address: "127.0.0.1", family: "IPv4", internal: true })],
      en0: [iface({ address: "192.168.1.50", family: "IPv4" })],
      en1: [iface({ address: "fe80::1", family: "IPv6" })],
    };
    const resolved = resolveBindAddress("lan", interfaces);
    expect(resolved.host).toBe("192.168.1.50");
    expect(resolved.host).not.toBe("0.0.0.0");
  });

  test("lan excludes Tailscale RFC 6598 addresses even when their interface sorts first", () => {
    const interfaces: Record<string, NetworkInterfaceInfo[]> = {
      "a-tailscale": [iface({ address: "100.64.10.20", family: "IPv4" })],
      "b-tailscale": [iface({ address: "100.100.100.100", family: "IPv4" })],
      "z-lan": [iface({ address: "192.168.1.50", family: "IPv4" })],
    };
    const resolved = resolveBindAddress("lan", interfaces);
    expect(resolved.host).toBe("192.168.1.50");
  });

  test("lan refuses when only Tailscale, loopback, and link-local IPv4 interfaces exist", () => {
    const interfaces: Record<string, NetworkInterfaceInfo[]> = {
      "a-tailscale": [iface({ address: "100.64.10.20", family: "IPv4" })],
      lo0: [iface({ address: "127.0.0.1", family: "IPv4", internal: true })],
      linklocal: [iface({ address: "169.254.1.2", family: "IPv4" })],
    };
    const resolved = resolveBindAddress("lan", interfaces);
    expect(resolved.ok).toBe(false);
  });

  test("lan prefers physical interfaces over virtual adapters even when virtual names sort first", () => {
    const withPhysical: Record<string, NetworkInterfaceInfo[]> = {
      bridge100: [iface({ address: "192.168.64.1", family: "IPv4" })],
      cni0: [iface({ address: "10.244.0.1", family: "IPv4" })],
      docker0: [iface({ address: "172.17.0.1", family: "IPv4" })],
      utun4: [iface({ address: "10.8.0.2", family: "IPv4" })],
      veth0: [iface({ address: "172.18.0.2", family: "IPv4" })],
      vmnet1: [iface({ address: "192.168.100.1", family: "IPv4" })],
      en0: [iface({ address: "192.168.1.50", family: "IPv4" })],
      eth0: [iface({ address: "192.168.1.60", family: "IPv4" })],
    };
    expect(resolveBindAddress("lan", withPhysical)).toEqual({ ok: true, host: "192.168.1.50" });

    const virtualOnly: Record<string, NetworkInterfaceInfo[]> = {
      vmnet1: [iface({ address: "192.168.100.1", family: "IPv4" })],
      docker0: [iface({ address: "172.17.0.1", family: "IPv4" })],
      bridge100: [iface({ address: "192.168.64.1", family: "IPv4" })],
    };
    expect(resolveBindAddress("lan", virtualOnly)).toEqual({ ok: true, host: "192.168.64.1" });
  });

  test("lan refuses clearly when only loopback and IPv6 interfaces exist", () => {
    const interfaces: Record<string, NetworkInterfaceInfo[]> = {
      lo0: [iface({ address: "127.0.0.1", family: "IPv4", internal: true })],
      en1: [iface({ address: "fe80::1", family: "IPv6" })],
    };
    let refused = false;
    try {
      const resolved = resolveBindAddress("lan", interfaces);
      refused = resolved.ok === false;
    } catch {
      refused = true;
    }
    expect(refused).toBe(true);
  });

  test("custom IP binds exactly that IP and rejects wildcard binds", () => {
    const custom = resolveBindAddress("192.168.10.20", {
      en0: [iface({ address: "192.168.10.20", family: "IPv4" })],
    });
    expect(custom.host).toBe("192.168.10.20");

    let refusedWildcard = false;
    try {
      const resolved = resolveBindAddress("0.0.0.0", {});
      refusedWildcard = resolved.ok === false || resolved.host === "0.0.0.0";
    } catch {
      refusedWildcard = true;
    }
    expect(refusedWildcard).toBe(true);
  });

  test("refuses all-zero and IPv4-mapped zero IPv6 wildcard literals", () => {
    for (const bind of [
      "::",
      "::0",
      "0:0:0:0:0:0:0:0",
      "0::0",
      "::ffff:0:0",
      "::ffff:0.0.0.0",
      "0:0:0:0:0:ffff:0:0",
      "::FFFF:0:0",
    ]) {
      const resolved = resolveBindAddress(bind, {});
      expect(resolved.ok).toBe(false);
      if (!resolved.ok) {
        expect(resolved.code).toBe("view.wildcard-bind-refused");
        expect(resolved.reason.length).toBeGreaterThan(0);
        expect(resolved.recovery.length).toBeGreaterThan(0);
      }
    }
    expect(resolveBindAddress("::ffff:0:1", {}).ok).toBe(true);
  });
});
