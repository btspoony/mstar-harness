import type { NetworkInterfaceInfo } from "node:os";

type BindResolution = { ok: true; host: string } | { ok: false; code: string; reason: string; recovery: string; host?: undefined };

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

function ipv6Groups(literal: string): number[] | null {
  if (!literal.includes(":") || literal.includes(":::")) return null;
  const halves = literal.split("::");
  if (halves.length > 2) return null;
  const parseSide = (side: string, allowIpv4: boolean): number[] | null => {
    if (side === "") return [];
    const tokens = side.split(":");
    const groups: number[] = [];
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index]!;
      if (token.includes(".")) {
        if (!allowIpv4 || index !== tokens.length - 1) return null;
        const octets = ipv4Octets(token);
        if (!octets) return null;
        groups.push((octets[0]! << 8) | octets[1]!, (octets[2]! << 8) | octets[3]!);
        continue;
      }
      if (!/^[0-9a-fA-F]{1,4}$/.test(token)) return null;
      groups.push(Number.parseInt(token, 16));
    }
    return groups;
  };
  if (halves.length === 1) {
    const groups = parseSide(halves[0]!, true);
    return groups && groups.length === 8 ? groups : null;
  }
  const head = parseSide(halves[0]!, false);
  const tail = parseSide(halves[1]!, true);
  if (!head || !tail) return null;
  const missing = 8 - head.length - tail.length;
  if (missing < 1) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...tail];
}

function isWildcardIpv6(literal: string): boolean {
  const groups = ipv6Groups(literal);
  if (!groups) return false;
  if (groups.every((group) => group === 0)) return true;
  return (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff &&
    groups[6] === 0 &&
    groups[7] === 0
  );
}

const VIRTUAL_INTERFACE_NAME =
  /^(?:bridge|docker|veth|vmnet|utun|vboxnet|virbr|br-|tun|tap|cni|flannel|podman|wg|ppp|zt|lo(?:\d|$)|awdl|llw|anpi|ap(?:\d|$))/i;

function ipv4Entries(interfaces: Record<string, NetworkInterfaceInfo[] | undefined>): Array<{ name: string; address: string }> {
  const out: Array<{ name: string; address: string }> = [];
  for (const name of Object.keys(interfaces).sort()) {
    for (const info of interfaces[name] ?? []) {
      if (info.family !== "IPv4" || info.internal) continue;
      if (ipv4Octets(info.address)) out.push({ name, address: info.address });
    }
  }
  return out;
}

/** Resolve the listener bind address without ever falling back to a wildcard. */
export function resolveBindAddress(
  bind: string | undefined,
  interfaces: Record<string, NetworkInterfaceInfo[] | undefined>,
): BindResolution {
  if (bind === undefined || bind === "" || bind === "auto") {
    const tailscale = ipv4Entries(interfaces).find((entry) => isTailscaleAddress(entry.address))?.address;
    return { ok: true, host: tailscale ?? "127.0.0.1" };
  }
  if (bind === "tailscale") {
    const tailscale = ipv4Entries(interfaces).find((entry) => isTailscaleAddress(entry.address))?.address;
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
    const candidates = ipv4Entries(interfaces).filter(
      (entry) => !entry.address.startsWith("127.") && !entry.address.startsWith("169.254.") && !isTailscaleAddress(entry.address),
    );
    const lan = (
      candidates.find((entry) => !VIRTUAL_INTERFACE_NAME.test(entry.name)) ??
      candidates[0]
    )?.address;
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
  if (bind === "0.0.0.0" || bind === "*" || isWildcardIpv6(bind)) {
    return {
      ok: false,
      code: "view.wildcard-bind-refused",
      reason: "wildcard binding is refused; choose a specific address",
      recovery: "pass --bind 127.0.0.1, --bind auto, --bind tailscale, --bind lan, or a specific host IP address",
    };
  }
  if (!ipv4Octets(bind) && !/^[0-9a-fA-F:]+$/.test(bind)) {
    return {
      ok: false,
      code: "view.invalid-bind",
      reason: "bind must be auto, tailscale, lan, 127.0.0.1, or a specific IP address",
      recovery: "pass --bind 127.0.0.1, --bind auto, --bind tailscale, --bind lan, or a specific host IP address",
    };
  }
  return { ok: true, host: bind };
}
