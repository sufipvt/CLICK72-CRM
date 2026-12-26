import { BlockList, isIP } from "node:net";

// No app imports: config/env.ts uses this while it is still building the environment.

const family = (ip: string) => (isIP(ip) === 6 ? "ipv6" : "ipv4");

/** "203.0.113.7, 10.0.0.0/8, 2001:db8::/32" → a list to check against, or null when empty. Throws on a bad entry. */
export function parseIpAllowlist(raw: string): BlockList | null {
  const entries = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (entries.length === 0) return null;

  const list = new BlockList();
  for (const entry of entries) {
    const [ip = "", prefix, ...rest] = entry.split("/");
    const maxPrefix = isIP(ip) === 6 ? 128 : 32;
    const badPrefix = prefix !== undefined && (!/^\d{1,3}$/.test(prefix) || Number(prefix) > maxPrefix);
    if (!isIP(ip) || badPrefix || rest.length > 0) throw new Error(`"${entry}" is not an IP address or CIDR range`);
    if (prefix === undefined) list.addAddress(ip, family(ip));
    else list.addSubnet(ip, Number(prefix), family(ip));
  }
  return list;
}

export function ipAllowed(list: BlockList, ip: string): boolean {
  return isIP(ip) !== 0 && list.check(ip, family(ip));
}
