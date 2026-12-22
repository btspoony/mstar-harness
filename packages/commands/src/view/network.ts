import type { NetworkInterfaceInfo } from "node:os";

export type BindResolution = { ok: true; host: string } | { ok: false; code: string; reason: string; recovery: string; host?: undefined };

const IPV4 = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/;

function ipv4Octets(ip: string): number[] | null {
  const match = IPV4.exec(ip);
  if (!match) return null;
  const octets = match.slice(1).map((part) => Number(part));
  return octets.every((part) => part <= 255) ? octets : null;
}

/** Whether an IPv4 literal falls inside the Tailscale RFC 6598 100.64.0.0/10 range. */
export function isTailscaleAddress(ip: string): boolean {
  const octets = ipv4Octets(ip);
  if (!octets) return false;
  const [a, b] = octets as [number, number, number, number];
  return a === 100 && b >= 64 && b <= 127;
}

function isAllZeroIpv6(literal: string): boolean {
  if (!literal.includes(":") || !/^[0-9a-fA-F:]+$/.test(literal)) return false;
  const halves = literal.split("::");
  if (halves.length > 2) return false;
  const parts = halves.flatMap((half) => (half === "" ? [] : half.split(":")));
  if (parts.some((part) => !/^[0-9a-fA-F]{1,4}$/.test(part))) return false;
  if (halves.length === 2 ? parts.length > 7 : parts.length !== 8) return false;
  return parts.every((part) => /^0+$/.test(part));
}

function ipv4Addresses(interfaces: Record<string, NetworkInterfaceInfo[] | undefined>): string[] {
  const out: string[] = [];
  for (const name of Object.keys(interfaces).sort()) {
    for (const info of interfaces[name] ?? []) {
      if (info.family !== "IPv4" || info.internal) continue;
      if (ipv4Octets(info.address)) out.push(info.address);
    }
  }
  return out;
}

/** Resolve the listener bind address without ever falling back to a wildcard. */
export function resolveBindAddress(
  bind: string | undefined,
  interfaces: Record<string, NetworkInterfaceInfo[] | undefined>,
): BindResolution {
  if (bind === undefined || bind === "") return { ok: true, host: "127.0.0.1" };
  if (bind === "tailscale") {
    const tailscale = ipv4Addresses(interfaces).find(isTailscaleAddress);
    if (!tailscale) {
      return {
        ok: false,
        code: "view.tailscale-unavailable",
        reason: "no non-internal IPv4 interface in 100.64.0.0/10 was found for tailscale bind",
        recovery: "connect Tailscale and retry, or pass --bind 127.0.0.1 for a loopback session",
      };
    }
    return { ok: true, host: tailscale };
  }
  if (bind === "lan") {
    const lan = ipv4Addresses(interfaces).find((address) => !address.startsWith("127.") && !address.startsWith("169.254."));
    if (!lan) {
      return {
        ok: false,
        code: "view.lan-unavailable",
        reason: "no non-internal IPv4 LAN interface was found for lan bind",
        recovery: "connect a LAN interface and retry, or pass --bind 127.0.0.1 for a loopback session",
      };
    }
    return { ok: true, host: lan };
  }
  if (bind === "0.0.0.0" || bind === "*" || isAllZeroIpv6(bind)) {
    return {
      ok: false,
      code: "view.wildcard-bind-refused",
      reason: "wildcard binding is refused; choose a specific address",
      recovery: "pass --bind 127.0.0.1, --bind tailscale, --bind lan, or a specific host IP address",
    };
  }
  if (!ipv4Octets(bind) && !/^[0-9a-fA-F:]+$/.test(bind)) {
    return {
      ok: false,
      code: "view.invalid-bind",
      reason: "bind must be a specific IP address",
      recovery: "pass --bind 127.0.0.1, --bind tailscale, --bind lan, or a specific host IP address",
    };
  }
  return { ok: true, host: bind };
}
