import type { ContentSignature, ContentType } from '../types/network';

export const uid = (prefix = 'x'): string =>
  prefix + Math.random().toString(36).slice(2, 8);

export const clamp = (v: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, v));

export const ephemeral = (): number =>
  49152 + Math.floor(Math.random() * 16000);

export const lc = (x: unknown): string => String(x ?? '').toLowerCase();

export const esc = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c)
  );

export function ip2int(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(
    String(ip ?? '').trim()
  );
  if (!m) return null;
  const o = m.slice(1).map(Number);
  if (o.some((x) => x > 255)) return null;
  return (((o[0] << 24) >>> 0) + (o[1] << 16) + (o[2] << 8) + o[3]) >>> 0;
}

export const int2ip = (n: number): string =>
  [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');

export const validIp = (ip: string): boolean => ip2int(ip) !== null;

export function maskFromPrefix(prefix: number): number {
  if (prefix <= 0) return 0;
  if (prefix >= 32) return 0xffffffff >>> 0;
  return (0xffffffff << (32 - prefix)) >>> 0;
}

export function networkAddress(ip: string, prefix: number): string {
  const n = ip2int(ip);
  if (n === null) return '0.0.0.0';
  return int2ip((n & maskFromPrefix(prefix)) >>> 0);
}

export function inNet(ip: string, net: string, prefix: number): boolean {
  const a = ip2int(ip);
  const n = ip2int(net);
  if (a === null || n === null) return false;
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
  if (prefix === 0) return true;
  const mask = maskFromPrefix(prefix);
  return ((a & mask) >>> 0) === ((n & mask) >>> 0);
}

export const isPrivate = (ip: string): boolean =>
  inNet(ip, '10.0.0.0', 8) ||
  inNet(ip, '172.16.0.0', 12) ||
  inNet(ip, '192.168.0.0', 16);

export function validCidr(spec: string): boolean {
  const s = String(spec ?? '').trim().toLowerCase();
  if (s === '' || s === 'any' || s === '*') return true;
  const parts = s.split('/');
  if (parts.length > 2) return false;
  if (!validIp(parts[0])) return false;
  if (parts.length === 1) return true;
  if (!/^\d{1,2}$/.test(parts[1])) return false;
  const p = Number(parts[1]);
  return Number.isInteger(p) && p >= 0 && p <= 32;
}

export function cidrMatch(ip: string, spec: string): boolean {
  const s = String(spec ?? 'any').trim().toLowerCase();
  if (s === '' || s === 'any' || s === '*' || s === '0.0.0.0/0') return true;
  // Support comma-separated list of CIDRs (useful for VPN split-tunnel routes!)
  if (s.includes(',')) {
    return s
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .some((t) => cidrMatch(ip, t));
  }
  const parts = s.split('/');
  if (parts.length > 2) return false;
  const prefix = parts[1] === undefined ? 32 : Number(parts[1]);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
  return inNet(ip, parts[0], prefix);
}

export const anyPort = (s: string | undefined | null): boolean =>
  ['', 'any', '*'].includes(String(s ?? '').trim().toLowerCase());

export function validPortSpec(spec: string): boolean {
  if (anyPort(spec)) return true;
  const tokens = String(spec).split(',').map((t) => t.trim());
  if (tokens.some((t) => t === '')) return false;
  return tokens.every((tok) => {
    if (/^\d+$/.test(tok)) {
      const p = Number(tok);
      return p >= 1 && p <= 65535;
    }
    const m = /^(\d+)-(\d+)$/.exec(tok);
    if (!m) return false;
    const a = Number(m[1]);
    const b = Number(m[2]);
    return a >= 1 && b <= 65535 && a <= b;
  });
}

export function portMatch(spec: string, port: number): boolean {
  if (anyPort(spec)) return true;
  return String(spec)
    .split(',')
    .some((tok) => {
      const t = tok.trim();
      if (!t) return false;
      if (t.includes('-')) {
        const m = /^(\d+)-(\d+)$/.exec(t);
        if (!m) return false;
        const a = Number(m[1]);
        const b = Number(m[2]);
        return port >= a && port <= b;
      }
      if (!/^\d+$/.test(t)) return false;
      return Number(t) === port;
    });
}

export const validMac = (mac: string): boolean =>
  /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(String(mac ?? '').trim());

export const genMac = (): string =>
  '02:00:5e:' +
  [0, 0, 0]
    .map(() => Math.floor(Math.random() * 256).toString(16).padStart(2, '0'))
    .join(':');

export const PORTS: Record<number, string> = {
  21: 'FTP',
  22: 'SSH',
  23: 'Telnet',
  25: 'SMTP',
  53: 'DNS',
  67: 'DHCP',
  80: 'HTTP',
  110: 'POP3',
  123: 'NTP',
  143: 'IMAP',
  443: 'HTTPS',
  445: 'SMB',
  500: 'IKEv2',
  993: 'IMAPS',
  1194: 'OpenVPN',
  3306: 'MySQL',
  3389: 'RDP',
  4500: 'IPsec-NAT-T',
  8080: 'HTTP-alt',
  8443: 'HTTPS-alt',
  51820: 'WireGuard',
};

export const svcName = (p: number): string =>
  PORTS[p] ? `${p}/${PORTS[p]}` : String(p);

export const TLS_PORTS = [443, 8443, 993, 995, 465];

export const CONTENT: Record<ContentType, ContentSignature> = {
  normal: { label: 'Normal (légitime)', mal: false },
  sqli: {
    label: 'Malveillant – Injection SQL',
    mal: true,
    key: 'sqli',
    sid: 2001,
    name: "WEB-ATTACK SQL Injection (' OR 1=1 --)",
  },
  xss: {
    label: 'Malveillant – XSS (<script>)',
    mal: true,
    key: 'xss',
    sid: 2002,
    name: 'WEB-ATTACK Cross-Site Scripting',
  },
  shellcode: {
    label: 'Malveillant – Shellcode / exploit',
    mal: true,
    key: 'shellcode',
    sid: 2003,
    name: 'EXPLOIT x86 NOP sled / shellcode',
  },
  malware: {
    label: 'Malveillant – Malware / C2',
    mal: true,
    key: 'malware',
    sid: 2004,
    name: 'MALWARE Command & Control beacon',
  },
  scan: {
    label: 'Malveillant – Scan de ports (Nmap)',
    mal: true,
    key: 'scan',
    sid: 2005,
    behavior: true,
    name: 'SCAN Nmap SYN scan (comportemental)',
  },
  brute: {
    label: 'Malveillant – Brute force de mots de passe',
    mal: true,
    key: 'brute',
    sid: 2006,
    behavior: true,
    name: 'BRUTE-FORCE tentatives de connexion répétées',
  },
};
