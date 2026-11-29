import type {
  AclRule,
  ConntrackEntry,
  Device,
  DhcpPool,
  DhcpResult,
  ExplainEntry,
  ExplainKind,
  FirewallConfig,
  NetworkInterface,
  NetworkLink,
  NetworkState,
  Packet,
  Protocol,
  SimResult,
  StaticRoute,
  SyslogEntry,
  SyslogKind,
  VpnConnectResult,
} from '../types/network';
import {
  anyPort,
  cidrMatch,
  CONTENT,
  ephemeral,
  esc,
  inNet,
  int2ip,
  ip2int,
  isPrivate,
  lc,
  networkAddress,
  portMatch,
  PORTS,
  svcName,
  TLS_PORTS,
  uid,
  validCidr,
  validIp,
} from './ip';
import { VPN_PROTO_INFO } from './labs';

export interface SimCallbacks {
  onExplain?: (entry: ExplainEntry) => void;
  onSyslog?: (entry: SyslogEntry) => void;
  onFlash?: (devId: string, cls: string) => void;
  onBoom?: (x: number, y: number, color: string) => void;
  onMove?: (
    from: Device,
    to: Device,
    pkt: Packet,
    extra: string,
    linkId?: string
  ) => Promise<void>;
  onHidePkt?: () => void;
  onTickWait?: (ms: number) => Promise<void>;
  onToast?: (msg: string, kind?: 'ok' | 'err' | 'info') => void;
  onStateMutated?: () => void;
}

export const B = (s: string) => `<b>${esc(s)}</b>`;

export const pStr = (p: Pick<Packet, 'proto' | 'src' | 'sport' | 'dst' | 'dport'>) =>
  `${p.proto.toUpperCase()} ${p.src}${p.sport ? ':' + p.sport : ''} → ${p.dst}${p.dport ? ':' + p.dport : ''}`;

export const logTuple = (p: Packet) =>
  `SRC=${p.src} DST=${p.dst} PROTO=${p.proto.toUpperCase()}${
    p.proto === 'icmp' ? '' : ` SPT=${p.sport} DPT=${p.dport}`
  }${p.flags ? ` FLAGS=${p.flags}` : ''}`;

export const devById = (S: NetworkState, id: string | null | undefined): Device | undefined =>
  S.devices.find((d) => d.id === id);

export const devByName = (S: NetworkState, name: string): Device | undefined =>
  S.devices.find((d) => d.name === name);

export const ifaceById = (
  d: Device | undefined,
  id: string | null | undefined
): NetworkInterface | undefined => d?.ifaces.find((i) => i.id === id);

export const curFwOf = (S: NetworkState): Device | null => {
  const d = devById(S, S.activeFw);
  if (d && d.type === 'firewall') return d;
  return S.devices.find((x) => x.type === 'firewall') || null;
};

export const ifUp = (d: Device, i: NetworkInterface): boolean =>
  i.up && (!i.parent || (!!ifaceById(d, i.parent)?.up));

export const linkAt = (S: NetworkState, d: Device, iid: string): NetworkLink | undefined =>
  S.links.find(
    (l) =>
      (l.a.dev === d.id && l.a.iface === iid) ||
      (l.b.dev === d.id && l.b.iface === iid)
  );

export const farEnd = (l: NetworkLink, d: Device, iid: string) =>
  l.a.dev === d.id && l.a.iface === iid ? l.b : l.a;

export const hostIps = (d: Device): { ip: string; label: string }[] => {
  const r: { ip: string; label: string }[] = [];
  if (d.type === 'cloud') {
    d.aliases.forEach((a) => {
      if (validIp(a.ip)) r.push({ ip: a.ip, label: a.label });
    });
  }
  d.ifaces.forEach((i) => {
    if (validIp(i.ip)) r.push({ ip: i.ip, label: i.name });
  });
  return r;
};

export const ownerOf = (d: Device, ip: string): boolean =>
  (d.type === 'cloud' && d.aliases.some((a) => a.ip === ip)) ||
  d.ifaces.some((i) => i.ip === ip && ifUp(d, i));

export const servicesOf = (d: Device, ip: string) => {
  if (d.type === 'cloud') {
    const a = d.aliases.find((x) => x.ip === ip);
    if (a) return a;
  }
  return d;
};

export function dupIps(S: NetworkState): Map<string, string[]> {
  const m = new Map<string, string[]>();
  const add = (ip: string, who: string) => {
    if (!validIp(ip)) return;
    if (!m.has(ip)) m.set(ip, []);
    m.get(ip)!.push(who);
  };
  S.devices.forEach((d) => {
    d.ifaces.forEach((i) => add(i.ip, `${d.name}:${i.name}`));
    if (d.type === 'cloud') {
      d.aliases.forEach((a) => add(a.ip, `${d.name} (${a.label})`));
    }
  });
  for (const [k, v] of m.entries()) {
    if (v.length < 2) m.delete(k);
  }
  return m;
}

/* ===================== L2 (Switch, VLAN, 802.1Q Trunk) ===================== */

const allowedHas = (p: NetworkInterface, v: number): boolean =>
  !p.allowed || p.allowed.trim().toLowerCase() === 'all'
    ? true
    : portMatch(p.allowed, v);

export interface L2Hop {
  from: string;
  to: string;
  link: string;
  tag: number | null;
  note: string;
  sw?: string;
  vlan?: number;
  out?: string;
  outMode?: 'access' | 'trunk';
  outTag?: number | null;
}

export interface L2FindResult {
  error?: boolean;
  diag: string[];
  hops?: L2Hop[];
  dest?: { dev: Device; iface: NetworkInterface };
  found?: { hops: L2Hop[]; dest: { dev: Device; iface: NetworkInterface } }[];
}

export function l2Find(
  S: NetworkState,
  src: Device,
  out: NetworkInterface,
  target: string | null
): L2FindResult {
  const diag: string[] = [];
  const found: { hops: L2Hop[]; dest: { dev: Device; iface: NetworkInterface } }[] = [];

  if (!ifUp(src, out)) {
    return {
      error: true,
      diag: [`L'interface ${out.name} de ${src.name} est désactivée (down).`],
    };
  }
  const phys = out.parent ? ifaceById(src, out.parent) : out;
  if (!phys || !linkAt(S, src, phys.id)) {
    return {
      error: true,
      diag: [`Aucun câble n'est branché sur ${phys?.name || out.name} de ${src.name}.`],
    };
  }

  const q: {
    dev: Device;
    port: NetworkInterface;
    tag: number | null;
    path: L2Hop[];
  }[] = [{ dev: src, port: phys, tag: out.parent ? out.tag : null, path: [] }];
  const seen = new Set<string>();

  while (q.length) {
    const cur = q.shift()!;
    const l = linkAt(S, cur.dev, cur.port.id);
    if (!l) continue;
    const fe = farEnd(l, cur.dev, cur.port.id);
    const nd = devById(S, fe.dev);
    const np = nd && ifaceById(nd, fe.iface);
    if (!nd || !np) continue;

    if (!np.up) {
      diag.push(`Le port ${np.name} de ${nd.name} est désactivé.`);
      continue;
    }

    const hop: L2Hop = {
      from: cur.dev.id,
      to: nd.id,
      link: l.id,
      tag: cur.tag,
      note: '',
    };

    if (nd.type === 'switch') {
      let v: number;
      if (np.mode === 'access') {
        if (cur.tag != null) {
          diag.push(
            `${nd.name} ${np.name} : port ACCESS, la trame étiquetée 802.1Q (VLAN ${cur.tag}) est rejetée.`
          );
          continue;
        }
        v = np.vlan;
      } else {
        v = cur.tag == null ? 1 : cur.tag;
        if (!allowedHas(np, v)) {
          diag.push(
            `${nd.name} ${np.name} : le VLAN ${v} n'est PAS autorisé sur ce trunk (allowed : ${np.allowed}).`
          );
          continue;
        }
      }
      const key = `${nd.id}:${v}`;
      if (seen.has(key)) continue;
      seen.add(key);

      hop.note = `${nd.name} : trame reçue sur ${np.name} (${
        np.mode === 'access'
          ? `port d'accès VLAN ${v}`
          : `trunk, VLAN ${v}${cur.tag == null ? ' natif' : ' via étiquette 802.1Q'}`
      })`;
      hop.sw = nd.id;
      hop.vlan = v;

      for (const p of nd.ifaces) {
        if (p.id === np.id || !p.up || !linkAt(S, nd, p.id)) continue;
        let ot: number | null = null;
        if (p.mode === 'access') {
          if (p.vlan !== v) continue;
        } else {
          if (!allowedHas(p, v)) continue;
          ot = v === 1 ? null : v;
        }
        q.push({
          dev: nd,
          port: p,
          tag: ot,
          path: [...cur.path, { ...hop, out: p.name, outMode: p.mode, outTag: ot }],
        });
      }
    } else {
      let m: NetworkInterface | undefined = np;
      if (cur.tag != null) {
        m = nd.ifaces.find((i) => i.parent === np.id && i.tag === cur.tag);
        if (!m) {
          diag.push(
            `${nd.name} ${np.name} : trame VLAN ${cur.tag} reçue mais aucune sous-interface ne correspond.`
          );
          continue;
        }
      } else if (nd.ifaces.some((i) => i.parent === np.id) && !validIp(np.ip)) {
        const nativeSub = nd.ifaces.find((i) => i.parent === np.id && i.tag === 1);
        if (nativeSub) {
          m = nativeSub;
        } else {
          diag.push(
            `${nd.name} ${np.name} : trame NON étiquetée reçue sur une interface de trunk sans adresse IP.`
          );
          continue;
        }
      }
      if (!ifUp(nd, m)) {
        diag.push(`${nd.name} ${m.name} est désactivée.`);
        continue;
      }
      if (target === null) {
        found.push({ hops: [...cur.path, hop], dest: { dev: nd, iface: m } });
        continue;
      }
      if (m.ip === target) {
        hop.note =
          cur.tag != null
            ? `${nd.name} : étiquette 802.1Q VLAN ${cur.tag} → sous-interface ${m.name}`
            : '';
        return { hops: [...cur.path, hop], dest: { dev: nd, iface: m }, diag };
      }
      diag.push(
        `${nd.name} (${m.name}, ${m.ip || 'sans IP'}) a reçu la requête ARP mais n'est pas ${target}.`
      );
    }
  }

  if (target === null) return { found, diag };
  const owner = S.devices.find((d) => d.ifaces.some((i) => i.ip === target));
  if (owner) {
    diag.push(
      `${owner.name} possède bien l'IP ${target}, mais elle n'est pas dans le même domaine de diffusion (VLAN / câblage).`
    );
  }
  return { error: true, diag };
}

/* ===================== L3 ROUTING & DIAGNOSTICS ===================== */

export interface RouteDecision {
  len?: number;
  iface: NetworkInterface;
  nextHop: string;
  kind: 'direct' | 'gw' | 'connectée' | 'statique' | 'vpn';
  route?: StaticRoute;
  vpnClientDevId?: string;
}

export function hostRoute(
  d: Device,
  dst: string,
  pref?: string | null
): RouteDecision | null {
  const c = d.ifaces.filter((i) => ifUp(d, i) && validIp(i.ip));
  if (pref) c.sort((a, b) => Number(b.ip === pref) - Number(a.ip === pref));
  for (const i of c) {
    if (inNet(dst, i.ip, i.prefix)) {
      return { iface: i, nextHop: dst, kind: 'direct' };
    }
  }
  if (d.gw && validIp(d.gw)) {
    for (const i of c) {
      if (inNet(d.gw, i.ip, i.prefix)) {
        return { iface: i, nextHop: d.gw, kind: 'gw' };
      }
    }
  }
  return null;
}

export function fwRoute(fw: Device, dst: string): RouteDecision | null {
  if (!fw.fw) return null;
  let best: RouteDecision | null = null;
  const cons = fw.ifaces.filter((i) => ifUp(fw, i) && validIp(i.ip));

  for (const i of cons) {
    if (inNet(dst, i.ip, i.prefix) && (!best || i.prefix > (best.len ?? -1))) {
      best = {
        len: i.prefix,
        iface: i,
        nextHop: dst,
        kind: 'connectée',
      };
    }
  }

  // Check if destination is an active connected VPN client in the VPN tunnel subnet!
  const vpn = fw.fw.vpn;
  if (vpn && vpn.enabled && validCidr(vpn.tunnelSubnet)) {
    const [, pStr2] = vpn.tunnelSubnet.split('/');
    const vpnLen = pStr2 === undefined ? 24 : Number(pStr2);
    if (cidrMatch(dst, vpn.tunnelSubnet)) {
      const client = vpn.clients.find(
        (c) => c.en && c.connected && c.tunnelIp === dst
      );
      if (client && vpnLen >= (best?.len ?? -1)) {
        const listenIf =
          cons.find((i) => i.zone === vpn.listenZone) || cons[0];
        if (listenIf) {
          best = {
            len: vpnLen,
            iface: {
              ...listenIf,
              id: 'vpn-tun0',
              name: 'tun0',
              ip: vpn.tunnelIp,
              zone: vpn.tunnelZone || 'VPN',
            },
            nextHop: dst,
            kind: 'vpn',
            vpnClientDevId: client.assignedDevId || undefined,
          };
        }
      }
    }
  }

  for (const r of fw.fw.routes || []) {
    if (!r.en) continue;
    const parts = String(r.dest ?? '').trim().split('/');
    const n = parts[0];
    const len = parts[1] === undefined ? 32 : parseInt(parts[1], 10);
    if (!validIp(n) || !Number.isInteger(len) || len < 0 || len > 32 || !inNet(dst, n, len)) {
      continue;
    }
    const via = cons.find((i) => inNet(r.via, i.ip, i.prefix));
    if (!via) continue;
    const metric = r.metric ?? 1;
    const bestMetric = best?.route ? best.route.metric ?? 1 : 0;
    if (
      !best ||
      len > (best.len ?? -1) ||
      (len === (best.len ?? -1) && best.kind === 'statique' && metric < bestMetric)
    ) {
      best = { len, iface: via, nextHop: r.via, kind: 'statique', route: r };
    }
  }

  return best;
}

export function diagnoseStaticRoute(
  fw: Device,
  r: StaticRoute
): { ok: boolean; disabled?: boolean; msg: string; viaIface?: string } {
  if (!r.en) {
    return { ok: true, disabled: true, msg: 'Route désactivée manuellement' };
  }
  if (!String(r.dest ?? '').trim() || !validCidr(r.dest)) {
    return { ok: false, msg: 'CIDR destination invalide (ex: 0.0.0.0/0 ou 10.20.0.0/24)' };
  }
  if (!validIp(r.via)) {
    return { ok: false, msg: 'Adresse IP du prochain saut (via) invalide' };
  }
  const cons = fw.ifaces.filter((i) => ifUp(fw, i) && validIp(i.ip));
  const viaIf = cons.find((i) => inNet(r.via, i.ip, i.prefix));
  if (!viaIf) {
    return {
      ok: false,
      msg: `Prochain saut ${r.via} injoignable : aucune interface active du pare-feu n'est dans ce sous-réseau`,
    };
  }
  return { ok: true, msg: `Valide via ${viaIf.name} (${viaIf.zone})`, viaIface: viaIf.name };
}

/* ===================== ACL & CONNTRACK ===================== */

export interface AclContext {
  zin: string;
  zout: string;
  src: string;
  dst: string;
  proto: Protocol;
  sport: number;
  dport: number;
  flags: string;
}

export function ruleMatch(r: AclRule, c: AclContext): boolean {
  if (!r.en) return false;
  if (r.sz !== 'ANY' && r.sz !== c.zin) return false;
  if (r.dz !== 'ANY' && r.dz !== c.zout) return false;
  if (!cidrMatch(c.src, r.sip) || !cidrMatch(c.dst, r.dip)) return false;
  if (r.proto !== 'any' && r.proto !== c.proto) return false;
  if (c.proto === 'icmp') {
    if (!anyPort(r.sp) || !anyPort(r.dp)) return false;
  } else if (!portMatch(r.sp, c.sport) || !portMatch(r.dp, c.dport)) {
    return false;
  }
  if (r.fl === 'established' && !(c.proto === 'tcp' && c.flags !== 'SYN')) return false;
  if (r.fl === 'syn' && !(c.proto === 'tcp' && c.flags === 'SYN')) return false;
  return true;
}

export function evalAcl(cfg: FirewallConfig, ctx: AclContext) {
  for (let i = 0; i < cfg.acl.length; i++) {
    if (ruleMatch(cfg.acl[i], ctx)) {
      return { rule: cfg.acl[i], idx: i };
    }
  }
  return { rule: cfg.acl[cfg.acl.length - 1], idx: cfg.acl.length - 1 };
}

const tupEq = (
  a: { src: string; sport: number; dst: string; dport: number },
  b: { src: string; sport: number; dst: string; dport: number }
) => a.src === b.src && a.dst === b.dst && a.sport === b.sport && a.dport === b.dport;

export function findConn(
  cfg: FirewallConfig,
  p: Pick<Packet, 'proto' | 'src' | 'dst' | 'sport' | 'dport'>
): { c: ConntrackEntry; dir: 'orig' | 'repl' } | null {
  const t = { src: p.src, dst: p.dst, sport: p.sport, dport: p.dport };
  for (const c of cfg.conn) {
    if (c.proto !== p.proto) continue;
    if (tupEq(c.orig, t)) return { c, dir: 'orig' };
    if (
      tupEq(
        {
          src: c.xlat.dst,
          sport: c.xlat.dport,
          dst: c.xlat.src,
          dport: c.xlat.sport,
        },
        t
      )
    ) {
      return { c, dir: 'repl' };
    }
  }
  return null;
}

export function wipeConn(S: NetworkState) {
  S.devices.forEach((d) => {
    if (d.fw) d.fw.conn = [];
  });
}

/* ===================== VPN HELPERS ===================== */

export function fwListenIpForVpn(fw: Device): string | null {
  if (!fw.fw?.vpn) return null;
  const iface =
    fw.ifaces.find((i) => ifUp(fw, i) && validIp(i.ip) && i.zone === fw.fw!.vpn.listenZone) ||
    fw.ifaces.find((i) => ifUp(fw, i) && validIp(i.ip));
  return iface ? iface.ip : null;
}

export function shouldUseVpnTunnel(pc: Device, dst: string): boolean {
  const vpn = pc.vpnClient;
  if (!vpn || !vpn.connected || !vpn.fwId) return false;
  if (dst === vpn.serverIp) return false;
  // Don't tunnel packets destined to directly attached local subnet unless it's inside pushed routes?
  // In real life: local subnet route has higher specificity, EXCEPT if destination matches pushed tunnel routes or full tunnel for remote destinations
  const localMatch = pc.ifaces.some((i) => ifUp(pc, i) && validIp(i.ip) && inNet(dst, i.ip, i.prefix));
  if (localMatch) return false;
  if (!vpn.splitTunnel) return true; // Full tunnel (0.0.0.0/0)
  return cidrMatch(dst, vpn.routes || '');
}

/* ===================== SIMULATION ENGINE CLASS ===================== */

export class NetworkSimulator {
  private S: NetworkState;
  private cb: SimCallbacks;
  public dry = false;
  public abort = false;

  constructor(state: NetworkState, cb: SimCallbacks = {}) {
    this.S = state;
    this.cb = cb;
  }

  public setState(state: NetworkState) {
    this.S = state;
  }

  private syslog(kind: SyslogKind, host: string, msg: string) {
    if (this.dry) return;
    const t = new Date();
    const ts =
      t.toTimeString().slice(0, 8) +
      '.' +
      String(t.getMilliseconds()).padStart(3, '0');
    this.cb.onSyslog?.({ id: uid('lg'), ts, kind, host, msg });
  }

  private async explain(
    kind: ExplainKind,
    title: string,
    body: string,
    ms = 600
  ) {
    if (this.dry) return;
    this.cb.onExplain?.({ id: uid('ex'), kind, title, body });
    if (ms > 0) {
      await this.cb.onTickWait?.(ms);
    }
    if (this.abort) throw new Error('abort');
  }

  private async dropAt(
    d: Device,
    kind: 'drop' | 'ips',
    title: string,
    body: string,
    logMsg?: string
  ) {
    if (!this.dry) {
      this.cb.onFlash?.(d.id, kind === 'ips' ? 'fx-ips' : 'fx-drop');
      this.cb.onBoom?.(d.x, d.y, kind === 'ips' ? '#f97316' : '#ef4444');
      this.cb.onHidePkt?.();
    }
    this.syslog(
      kind === 'ips' ? 'ips' : 'drop',
      d.name,
      logMsg || title.replace(/<[^>]+>/g, '')
    );
    await this.explain(kind === 'ips' ? 'ips' : 'drop', title, body, 850);
  }

  private async animate(
    a: Device,
    b: Device,
    pkt: Packet,
    extra: string,
    linkId?: string
  ) {
    if (this.dry) return;
    if (this.abort) throw new Error('abort');
    await this.cb.onMove?.(a, b, pkt, extra, linkId);
  }

  public async fwProcess(
    fw: Device,
    inIf: NetworkInterface,
    pkt: Packet
  ): Promise<{ ok: boolean; reason?: string; rule?: number; ips?: boolean; self?: boolean; selfIf?: NetworkInterface; route?: RouteDecision }> {
    const cfg = fw.fw!;
    let zin = inIf.zone;
    const orig = {
      src: pkt.src,
      sport: pkt.sport,
      dst: pkt.dst,
      dport: pkt.dport,
    };

    if (!this.dry) this.cb.onFlash?.(fw.id, 'fx-l2');

    await this.explain(
      'info',
      `${B(fw.name)} reçoit le paquet`,
      `Arrivée sur ${B(inIf.name)} (${esc(inIf.ip)}/${inIf.prefix}) → zone ${B(zin)}.<br>Paquet : <code>${esc(
        pStr(pkt)
      )}${pkt.flags ? ' [' + esc(pkt.flags) + ']' : ''}</code><br>Mode ${
        cfg.stateful
          ? '<b class="text-emerald-400">STATEFUL</b> (mémoire des connexions)'
          : '<b class="text-amber-300">STATELESS</b> (chaque paquet jugé seul)'
      } · IPS ${cfg.ips.enabled ? '<b class="text-orange-400">ACTIF</b>' : 'inactif'}.`,
      500
    );

    // Check if incoming packet is an encapsulated VPN tunnel data packet destined to this firewall!
    if (pkt.vpnTunnel && pkt.vpnTunnel.fwId === fw.id) {
      const vt = pkt.vpnTunnel;
      if (!cfg.vpn.enabled) {
        await this.dropAt(
          fw,
          'drop',
          `${B(fw.name)} : serveur VPN désactivé`,
          `Un paquet chiffré VPN (${VPN_PROTO_INFO[vt.protocol].label}) arrive sur ${B(
            inIf.name
          )}, mais le serveur VPN du pare-feu est désactivé.`,
          `VPN DROP server-disabled ${logTuple(pkt)}`
        );
        return { ok: false, reason: 'serveur VPN désactivé' };
      }

      const activeClient = cfg.vpn.clients.find(
        (c) => c.en && c.connected && c.assignedDevId === vt.clientDevId
      );
      if (!activeClient) {
        await this.dropAt(
          fw,
          'drop',
          `${B(fw.name)} : session VPN révoquée ou expirée`,
          `Le tunnel de ce client VPN n'est plus actif ou a été désactivé côté pare-feu.`,
          `VPN DROP client-revoked ${logTuple(pkt)}`
        );
        return { ok: false, reason: 'client VPN révoqué ou hors ligne' };
      }

      if (!this.dry) this.cb.onFlash?.(fw.id, 'fx-vpn');
      this.syslog(
        'vpn',
        fw.name,
        `VPN DECAP (${VPN_PROTO_INFO[vt.protocol].label}) ${vt.outerSrc}:${pkt.sport} → inner ${vt.innerSrc} → ${vt.innerDst}:${pkt.dport}`
      );
      await this.explain(
        'vpn',
        `🔓 ${B(fw.name)} déchiffre le paquet VPN`,
        `Le tunnel ${B(VPN_PROTO_INFO[vt.protocol].label)} est vérifié. Le pare-feu extrait le paquet interne :<br><code>${esc(
          vt.innerSrc
        )} → ${esc(vt.innerDst)}:${pkt.dport || '-'}</code><br>Il entre maintenant dans le pare-feu sur l'interface virtuelle <code>tun0</code> → zone ${B(
          cfg.vpn.tunnelZone || 'VPN'
        )}.`,
        600
      );

      // Replace outer addresses with inner tunnel addresses and zone with VPN zone
      pkt.src = vt.innerSrc;
      pkt.dst = vt.innerDst;
      zin = cfg.vpn.tunnelZone || 'VPN';
      delete pkt.vpnTunnel;
    }

    /* ① Table de connexions */
    const hit = findConn(cfg, pkt);
    let dnat: any = null;
    if (hit) {
      const c = hit.c;
      const was = pStr(pkt);
      c.ttl = cfg.timeout;
      if (hit.dir === 'repl') {
        pkt.src = c.orig.dst;
        pkt.sport = c.orig.dport;
        pkt.dst = c.orig.src;
        pkt.dport = c.orig.sport;
        if (c.natted) {
          if (!this.dry) this.cb.onFlash?.(fw.id, 'fx-nat');
          this.syslog('nat', fw.name, `UN-NAT ${was} → ${pStr(pkt)}`);
          await this.explain(
            'nat',
            'Traduction inverse (dé-NAT)',
            `Ce paquet est la <b>réponse</b> d'un flux déjà traduit. Le pare-feu remet les adresses d'origine :<br><code>${esc(
              was
            )}</code> → <code>${esc(pStr(pkt))}</code>.`
          );
        } else {
          await this.explain(
            'state',
            'Réponse à un flux connu',
            `La table de connexions contient ce flux (<code>${esc(was)}</code> est le sens retour).`
          );
        }
      } else {
        pkt.src = c.xlat.src;
        pkt.sport = c.xlat.sport;
        pkt.dst = c.xlat.dst;
        pkt.dport = c.xlat.dport;
        await this.explain(
          'state',
          'Flux déjà connu',
          `Ce paquet appartient à une connexion déjà présente dans la table : les mêmes traductions sont réutilisées.`
        );
      }
    } else {
      /* ② DNAT */
      for (const r of cfg.nat) {
        if (!r.en || r.type !== 'DNAT') continue;
        if (r.zone !== 'ANY' && r.zone !== zin) continue;
        if (
          !cidrMatch(pkt.dst, r.match) ||
          (r.proto !== 'any' && r.proto !== pkt.proto) ||
          !portMatch(r.dport, pkt.dport) ||
          !validIp(r.toIp)
        ) {
          continue;
        }
        const was = pStr(pkt);
        pkt.dst = r.toIp;
        if (r.toPort && pkt.proto !== 'icmp') {
          pkt.dport = Number(r.toPort) || pkt.dport;
        }
        dnat = r;
        if (!this.dry) {
          r.hits = (r.hits || 0) + 1;
          this.cb.onFlash?.(fw.id, 'fx-nat');
        }
        this.syslog('nat', fw.name, `DNAT « ${r.name} » ${was} → ${pStr(pkt)}`);
        await this.explain(
          'nat',
          'DNAT : redirection de port',
          `La règle « ${esc(r.name)} » publie un service interne. La destination est réécrite :<br><code>${esc(
            was
          )}</code> → <code>${esc(
            pStr(pkt)
          )}</code>.<br>Le DNAT se fait <b>avant</b> le routage et l'ACL : l'ACL doit donc autoriser le trafic vers l'adresse <b>interne</b>.`
        );
        break;
      }
    }

    /* ③ Trafic destiné au pare-feu lui-même */
    const selfIf = fw.ifaces.find((i) => ifUp(fw, i) && i.ip === pkt.dst);
    if (selfIf) {
      const ctx: AclContext = {
        zin,
        zout: 'FIREWALL',
        src: pkt.src,
        dst: pkt.dst,
        proto: pkt.proto,
        sport: pkt.sport,
        dport: pkt.dport,
        flags: pkt.flags,
      };
      const m = evalAcl(cfg, ctx);
      if (!this.dry) {
        m.rule.hits++;
        cfg.lastHit = m.rule.id;
        this.cb.onStateMutated?.();
      }
      if (m.rule.act !== 'ALLOW') {
        await this.dropAt(
          fw,
          'drop',
          `${B(fw.name)} : trafic vers le pare-feu refusé`,
          `Le paquet est destiné au pare-feu lui-même (zone spéciale <b>FIREWALL</b>). Règle n°${
            m.idx + 1
          } « ${esc(m.rule.name)} » → <b class="text-red-400">${
            m.rule.act
          }</b>.<br>Ajoutez une règle <code>${esc(zin)} → FIREWALL</code> pour autoriser ce service.${
            pkt.dhcp
              ? `<br><b>📡 Relais DHCP :</b> ceci est la réponse du serveur DHCP (UDP 67) adressée au pare-feu. Il faut une règle <code>${esc(
                  zin
                )} → FIREWALL</code>, udp, port 67, ALLOW.`
              : ''
          }`,
          `ACL ${m.rule.act} rule=${m.idx + 1} TO-SELF IN=${inIf.name}(${zin}) ${logTuple(pkt)}`
        );
        return { ok: false, reason: `refusé par la règle ${m.idx + 1}`, rule: m.idx + 1 };
      }
      this.syslog(
        'allow',
        fw.name,
        `ACL ALLOW rule=${m.idx + 1} TO-SELF IN=${inIf.name}(${zin}) ${logTuple(pkt)}`
      );
      await this.explain(
        'ok',
        'Trafic vers le pare-feu autorisé',
        `Règle n°${m.idx + 1} « ${esc(m.rule.name)} » → ALLOW.`
      );
      return { ok: true, self: true, selfIf };
    }

    /* ④ Routage */
    const rt = fwRoute(fw, pkt.dst);
    if (!rt) {
      await this.dropAt(
        fw,
        'drop',
        `${B(fw.name)} : aucune route vers ${esc(pkt.dst)}`,
        `La table de routage ne contient ni réseau connecté ni route statique pour <code>${esc(
          pkt.dst
        )}</code>. Le paquet est jeté.<br>Ajoutez une route statique (onglet <b>Routage</b>) ou une route par défaut <code>0.0.0.0/0</code>.`,
        `ROUTE no-route DST=${pkt.dst}`
      );
      return { ok: false, reason: 'aucune route' };
    }
    const zout = rt.iface.zone;
    await this.explain(
      'info',
      'Décision de routage',
      `Route ${rt.kind} → sortie par ${B(rt.iface.name)} (zone ${B(zout)})${
        rt.nextHop !== pkt.dst
          ? `, prochain saut ${esc(rt.nextHop)}`
          : ', destination directement connectée'
      }.<br>Couple de zones : <b>${esc(zin)} → ${esc(zout)}</b>.`,
      450
    );

    if (--pkt.ttl <= 0) {
      await this.dropAt(
        fw,
        'drop',
        `TTL expiré sur ${B(fw.name)}`,
        `Le TTL (durée de vie) a atteint 0 : le paquet tourne probablement en boucle. Il est détruit.`,
        `TTL exceeded ${logTuple(pkt)}`
      );
      return { ok: false, reason: 'TTL expiré' };
    }

    /* ⑤ ACL ou session connue */
    const ctx: AclContext = {
      zin,
      zout,
      src: pkt.src,
      dst: pkt.dst,
      proto: pkt.proto,
      sport: pkt.sport,
      dport: pkt.dport,
      flags: pkt.flags,
    };
    let ruleNo = 0;
    if (hit && hit.c.tracked && cfg.stateful) {
      this.syslog(
        'allow',
        fw.name,
        `STATE ALLOW (session ${hit.c.state}) IN=${inIf.name}(${zin}) OUT=${rt.iface.name}(${zout}) ${logTuple(
          pkt
        )}`
      );
      await this.explain(
        'ok',
        "Autorisé par la table d'états (STATEFUL)",
        `Le paquet correspond à une session mémorisée. Il passe <b>sans consulter l'ACL</b> (expiration dans ${cfg.timeout}s).`
      );
      if (hit.dir === 'repl') {
        hit.c.state = pkt.proto === 'tcp' ? 'ESTABLISHED' : 'REPLIED';
      }
    } else {
      const m = evalAcl(cfg, ctx);
      ruleNo = m.idx + 1;
      if (!this.dry) {
        m.rule.hits++;
        cfg.lastHit = m.rule.id;
        this.cb.onStateMutated?.();
      }
      const desc = `Règle n°${ruleNo} « ${esc(m.rule.name || 'sans nom')} »`;
      if (m.rule.act !== 'ALLOW') {
        let extra = '';
        if (pkt.isReply && !cfg.stateful) {
          extra = `<br><b>Piège du mode STATELESS :</b> ce paquet est la réponse légitime à une requête sortie juste avant, mais le pare-feu n'a <u>aucune mémoire</u>. Passez en <b>Stateful</b>, ou ajoutez une règle retour ${esc(
            zin
          )} → ${esc(zout)} avec « Flags = established ».`;
        } else if (!cfg.stateful && m.rule.locked) {
          extra = '<br>En stateless, il faut écrire <b>toutes</b> les règles, aller ET retour.';
        } else if (m.rule.locked) {
          extra =
            "<br><i>Principe « deny by default » : ce qui n'est pas explicitement autorisé est interdit.</i>";
        }
        await this.dropAt(
          fw,
          'drop',
          `Paquet ${m.rule.act === 'REJECT' ? 'REJETÉ' : 'BLOQUÉ'} par ${B(fw.name)}`,
          `${desc} (${esc(m.rule.sz)} → ${esc(m.rule.dz)}, ${esc(m.rule.proto)}${
            anyPort(m.rule.dp) ? '' : ' port ' + esc(m.rule.dp)
          }) → <b class="text-red-400">${m.rule.act}</b>.${extra}`,
          `ACL ${m.rule.act} rule=${ruleNo} IN=${inIf.name}(${zin}) OUT=${rt.iface.name}(${zout}) ${logTuple(
            pkt
          )}`
        );
        return {
          ok: false,
          reason: `bloqué par la règle ${ruleNo} (${m.rule.act})`,
          rule: ruleNo,
        };
      }
      this.syslog(
        'allow',
        fw.name,
        `ACL ALLOW rule=${ruleNo} IN=${inIf.name}(${zin}) OUT=${rt.iface.name}(${zout}) ${logTuple(pkt)}`
      );
      await this.explain(
        'ok',
        "Règle d'ACL : autorisé",
        `${desc} (${esc(m.rule.sz)} → ${esc(m.rule.dz)}, ${esc(m.rule.proto)}${
          anyPort(m.rule.dp) ? '' : ' port ' + esc(m.rule.dp)
        }) → <b class="text-emerald-400">ALLOW</b>.`
      );
      if (hit && hit.dir === 'repl') {
        hit.c.state = pkt.proto === 'tcp' ? 'ESTABLISHED' : 'REPLIED';
      }
    }

    /* ⑥ IPS */
    const ct = CONTENT[pkt.content] || CONTENT.normal;
    if (ct.mal) {
      const tls =
        pkt.proto === 'tcp' &&
        (TLS_PORTS.includes(pkt.dport) || TLS_PORTS.includes(pkt.sport));
      if (!cfg.ips.enabled) {
        if (!this.dry) this.cb.onFlash?.(fw.id, 'fx-ips');
        this.syslog(
          'warn',
          fw.name,
          `IPS OFF : contenu malveillant non inspecté (${ct.name}) ${logTuple(pkt)}`
        );
        await this.explain(
          'warn',
          "L'IPS est désactivé : la charge malveillante passe",
          `Le port est autorisé et l'IPS est éteint : la charge (<i>${esc(
            ct.name
          )}</i>) traverse sans être inspectée.`,
          750
        );
      } else if (tls && !ct.behavior && !cfg.ips.decrypt) {
        this.syslog('warn', fw.name, `IPS aveugle : trafic TLS non déchiffré ${logTuple(pkt)}`);
        await this.explain(
          'warn',
          "Trafic chiffré : l'IPS est aveugle",
          `Le port ${pkt.dport} transporte du <b>TLS</b>. Sans « déchiffrement TLS », l'IPS ne peut pas lire le contenu : l'attaque <i>${esc(
            ct.name
          )}</i> passe !`,
          750
        );
      } else if (ct.key && !cfg.ips.sigs[ct.key]) {
        this.syslog('warn', fw.name, `IPS : signature ${ct.sid} désactivée ${logTuple(pkt)}`);
        await this.explain(
          'warn',
          'Signature IPS désactivée',
          `La signature ${ct.sid} (${esc(ct.name)}) est désactivée dans l'onglet IPS.`,
          650
        );
      } else {
        if (!this.dry && ct.key) {
          cfg.ips.hits[ct.key] = (cfg.ips.hits[ct.key] || 0) + 1;
        }
        await this.dropAt(
          fw,
          'ips',
          `ALERTE IPS : ${B(fw.name)} bloque une attaque`,
          `Le port était autorisé, mais l'inspection profonde (DPI) a reconnu la signature <b>${ct.sid}</b> : <i>${esc(
            ct.name
          )}</i>.<br>Le paquet est détruit.`,
          `IPS ALERT sid=${ct.sid} "${ct.name}" ACTION=BLOCK IN=${inIf.name}(${zin}) ${logTuple(
            pkt
          )}`
        );
        return { ok: false, reason: `bloqué par l'IPS (sid ${ct.sid})`, ips: true };
      }
    } else if (cfg.ips.enabled) {
      this.syslog('info', fw.name, `IPS : contenu sain ${logTuple(pkt)}`);
      await this.explain(
        'ips',
        'IPS : contenu inspecté, sain',
        'Aucune signature ne correspond : le paquet continue.',
        300
      );
    }

    /* ⑦ SNAT */
    let snat: any = null;
    if (!hit) {
      for (const r of cfg.nat) {
        if (!r.en || r.type !== 'SNAT') continue;
        if (r.zone !== 'ANY' && r.zone !== zout) continue;
        if (!cidrMatch(pkt.src, r.match) || (r.proto !== 'any' && r.proto !== pkt.proto)) {
          continue;
        }
        snat = r;
        break;
      }
      if (
        !snat &&
        cfg.vpn.enabled &&
        cfg.vpn.autoNat &&
        zin === (cfg.vpn.tunnelZone || 'VPN') &&
        zout === cfg.vpn.listenZone &&
        validCidr(cfg.vpn.tunnelSubnet) &&
        cidrMatch(pkt.src, cfg.vpn.tunnelSubnet)
      ) {
        snat = { name: 'Auto-NAT VPN (sortie)', toIp: '' };
      }
      if (snat) {
        const was = pStr(pkt);
        pkt.src = validIp(snat.toIp) ? snat.toIp : rt.iface.ip;
        if (pkt.proto !== 'icmp') {
          pkt.sport = 40000 + Math.floor(Math.random() * 20000);
        }
        if (!this.dry) {
          if (typeof snat.hits === 'number') snat.hits += 1;
          this.cb.onFlash?.(fw.id, 'fx-nat');
        }
        this.syslog('nat', fw.name, `SNAT « ${snat.name} » ${was} → ${pStr(pkt)}`);
        await this.explain(
          'nat',
          "SNAT / masquerade : l'adresse privée est masquée",
          `La règle « ${esc(snat.name)} » traduit la source :<br><code>${esc(
            was
          )}</code> → <code>${esc(pStr(pkt))}</code>.`
        );
      }
    }

    /* ⑧ Session conntrack */
    if (!hit && !pkt.isReply) {
      const natted = !!(snat || dnat);
      if (cfg.stateful || natted) {
        cfg.conn.push({
          id: uid('c'),
          proto: pkt.proto,
          orig,
          xlat: { src: pkt.src, sport: pkt.sport, dst: pkt.dst, dport: pkt.dport },
          zin,
          zout,
          tracked: cfg.stateful,
          natted,
          state: pkt.proto === 'tcp' ? 'SYN_SENT' : 'NEW',
          ttl: cfg.timeout,
        });
        this.syslog(
          'info',
          fw.name,
          `STATE NEW ${zin}->${zout} ${pkt.proto.toUpperCase()}/${pkt.dport || '-'} ${
            cfg.stateful ? '(session suivie)' : '(traduction NAT seule)'
          }`
        );
        await this.explain(
          'state',
          cfg.stateful ? 'Nouvelle session mémorisée' : 'Traduction NAT mémorisée',
          cfg.stateful
            ? `Session <b>${esc(zin)} → ${esc(zout)} : ${esc(
                pkt.proto.toUpperCase()
              )}/${pkt.dport || '-'}</b> enregistrée (expiration ${cfg.timeout}s).`
            : `Mode stateless : seule la traduction NAT est mémorisée.`,
          450
        );
      }
    }

    return { ok: true, route: rt };
  }

  public async forward(
    pkt: Packet,
    startDev: Device,
    initialRoute?: RouteDecision
  ): Promise<SimResult> {
    let cur = startDev;
    let route = initialRoute;
    const hopsVisited: string[] = [cur.name];

    // If originating from a PC with an active VPN tunnel, check if traffic should enter the VPN tunnel!
    if (cur.type === 'pc' && !pkt.isReply && !pkt.vpnTunnel && shouldUseVpnTunnel(cur, pkt.dst)) {
      const vpn = cur.vpnClient!;
      const targetFw = devById(this.S, vpn.fwId);
      const physRoute = hostRoute(cur, vpn.serverIp);
      if (!physRoute || !targetFw) {
        await this.dropAt(
          cur,
          'drop',
          `${B(cur.name)} : impossible de joindre le serveur VPN ${esc(vpn.serverIp)}`,
          `Le client VPN tente d'encapsuler le paquet vers <code>${esc(
            vpn.serverIp
          )}</code>, mais aucune route physique n'atteint le serveur VPN.`
        );
        return { delivered: false, reason: 'serveur VPN injoignable', at: cur.name };
      }

      const innerSrc = vpn.tunnelIp;
      const innerDst = pkt.dst;
      pkt.vpnTunnel = {
        protocol: vpn.protocol,
        outerSrc: physRoute.iface.ip,
        outerDst: vpn.serverIp,
        outerPort: vpn.port,
        innerSrc,
        innerDst,
        clientDevId: cur.id,
        fwId: targetFw.id,
      };
      pkt.src = physRoute.iface.ip;
      pkt.dst = vpn.serverIp;

      if (!this.dry) this.cb.onFlash?.(cur.id, 'fx-vpn');
      this.syslog(
        'vpn',
        cur.name,
        `VPN ENCAP (${VPN_PROTO_INFO[vpn.protocol].label}) inner=${innerSrc}→${innerDst} outer=${pkt.src}→${pkt.dst}:${vpn.port}`
      );
      await this.explain(
        'vpn',
        `🔒 ${B(cur.name)} encapsule dans le tunnel VPN (${VPN_PROTO_INFO[vpn.protocol].label})`,
        `La destination <code>${esc(innerDst)}</code> est couverte par le tunnel VPN (${
          vpn.splitTunnel ? 'Split Tunnel' : 'Full Tunnel 0.0.0.0/0'
        }).<br>Paquet interne : <code>${esc(innerSrc)} → ${esc(innerDst)}</code>.<br>Paquet chiffré externe : <code>${esc(
          pkt.src
        )} → ${esc(pkt.dst)} (UDP ${vpn.port})</code>.`,
        600
      );
      route = physRoute;
    }

    for (let guard = 0; guard < 12; guard++) {
      // Handle firewall routing back into an active client VPN tunnel!
      if (route && route.kind === 'vpn' && route.vpnClientDevId) {
        const targetPc = devById(this.S, route.vpnClientDevId);
        const vpnListenIp = fwListenIpForVpn(cur);
        const pcPhysIp = targetPc?.ifaces.find((i) => ifUp(targetPc, i) && validIp(i.ip))?.ip;
        if (!targetPc || !vpnListenIp || !pcPhysIp) {
          await this.dropAt(
            cur,
            'drop',
            `${B(cur.name)} : tunnel VPN client introuvable`,
            `Impossible d'acheminer la réponse dans le tunnel vers ${esc(pkt.dst)}.`
          );
          return { delivered: false, reason: 'tunnel VPN interrompu', at: cur.name };
        }
        const vpnRt = fwRoute(cur, pcPhysIp);
        if (!vpnRt) {
          await this.dropAt(
            cur,
            'drop',
            `${B(cur.name)} : pas de route externe vers le client VPN ${esc(pcPhysIp)}`,
            `Le pare-feu veut renvoyer la réponse chiffrée vers ${esc(pcPhysIp)}, mais n'a pas de route.`
          );
          return { delivered: false, reason: 'pas de route VPN externe', at: cur.name };
        }
        if (!this.dry) this.cb.onFlash?.(cur.id, 'fx-vpn');
        this.syslog(
          'vpn',
          cur.name,
          `VPN ENCAP REPLY inner=${pkt.src}→${pkt.dst} outer=${vpnListenIp}→${pcPhysIp}`
        );
        await this.explain(
          'vpn',
          `🔒 ${B(cur.name)} rechiffre la réponse dans le tunnel VPN`,
          `La réponse destinée à <code>${esc(pkt.dst)}</code> est encapsulée dans le tunnel vers ${B(
            targetPc.name
          )} (<code>${esc(pcPhysIp)}</code>).`,
          500
        );
        pkt.vpnTunnel = {
          protocol: cur.fw!.vpn.protocol,
          outerSrc: vpnListenIp,
          outerDst: pcPhysIp,
          outerPort: cur.fw!.vpn.listenPort,
          innerSrc: pkt.src,
          innerDst: pkt.dst,
          clientDevId: targetPc.id,
          fwId: cur.id,
        };
        const savedDst = pkt.dst;
        pkt.dst = pcPhysIp;
        // Walk from cur to targetPc via vpnRt
        const vpnBack = await this.walkPhysicalHops(cur, vpnRt, pkt, targetPc, savedDst);
        return vpnBack;
      }

      if (!route) {
        route =
          cur.type === 'firewall'
            ? fwRoute(cur, pkt.dst) || undefined
            : hostRoute(cur, pkt.dst, pkt.src === 'auto' ? null : pkt.src) || undefined;
        if (!route) {
          await this.dropAt(
            cur,
            'drop',
            `${B(cur.name)} : pas de route vers ${esc(pkt.dst)}`,
            `${esc(pkt.dst)} n'est pas dans mon réseau et je n'ai ${
              cur.type === 'firewall'
                ? 'aucune route'
                : 'aucune passerelle par défaut valide (elle doit être dans mon sous-réseau)'
            }.<br>Vérifiez l'IP, le masque et la passerelle de ${esc(cur.name)}.${
              cur.ifaces.some((i) => i.dhcp && !validIp(i.ip))
                ? '<br><b>📡 Cet équipement est en DHCP sans bail</b> : cliquez sur « Obtenir (DORA) ».'
                : ''
            }`,
            `no route to host ${pkt.dst}`
          );
          return {
            delivered: false,
            reason: 'aucune route / passerelle invalide',
            at: cur.name,
            hops: hopsVisited,
          };
        }
        if (
          pkt.src === 'auto' ||
          (cur.type !== 'firewall' && cur.type !== 'cloud' && !ownerOf(cur, pkt.src))
        ) {
          pkt.src = route.iface.ip;
        }
        await this.explain(
          'info',
          `${B(cur.name)} décide du chemin`,
          cur.type === 'firewall'
            ? `Table de routage → route ${route.kind}, sortie ${B(route.iface.name)} vers ${esc(
                route.nextHop
              )}.`
            : route.kind === 'direct'
            ? `Destination <code>${esc(pkt.dst)}</code> dans mon réseau ${esc(route.iface.ip)}/${
                route.iface.prefix
              } → <b>envoi direct</b> (ARP).`
            : `Destination <code>${esc(pkt.dst)}</code> hors réseau → envoi vers ma <b>passerelle</b> ${esc(
                route.nextHop
              )}.`,
          450
        );
      }

      const path = l2Find(this.S, cur, route.iface, route.nextHop);
      if (path.error || !path.hops || !path.dest) {
        await this.dropAt(
          cur,
          'drop',
          `ARP sans réponse : ${esc(route.nextHop)} injoignable depuis ${B(cur.name)}`,
          `Impossible de joindre <code>${esc(
            route.nextHop
          )}</code> au niveau 2 :<ul class="list-disc ml-4">${[...new Set(path.diag)]
            .map((x) => `<li>${esc(x)}</li>`)
            .join('')}</ul>`,
          `ARP timeout who-has ${route.nextHop} from ${cur.name}`
        );
        return {
          delivered: false,
          reason: 'ARP / couche 2 : ' + (path.diag[0] || 'pas de réponse'),
          at: cur.name,
          hops: hopsVisited,
        };
      }

      const lines = [
        `ARP : « Qui a ${esc(route.nextHop)} ? » depuis ${esc(route.iface.name)}${
          route.iface.tag ? ` (VLAN ${route.iface.tag})` : ''
        }.`,
      ];
      for (const h of path.hops) {
        if (h.sw) {
          lines.push(
            `🔀 ${esc(h.note)} → ${
              h.outMode === 'trunk'
                ? `trunk ${esc(h.out)} (${
                    h.outTag ? 'étiquette 802.1Q VLAN ' + h.outTag : 'VLAN natif'
                  })`
                : `port d'accès ${esc(h.out)}`
            }.`
          );
        } else if (h.note) {
          lines.push(esc(h.note) + '.');
        }
      }
      lines.push(`${esc(path.dest.dev.name)} répond : « c'est moi, ${esc(route.nextHop)} ».`);
      await this.explain('l2', `Couche 2 : ${B(cur.name)} → ${B(path.dest.dev.name)}`, lines.join('<br>'), 450);

      for (const h of path.hops) {
        const fDev = devById(this.S, h.from)!;
        const tDev = devById(this.S, h.to)!;
        const tagText = pkt.vpnTunnel
          ? ' [VPN 🔒]'
          : h.tag
          ? ` [802.1Q ${h.tag}]`
          : h.vlan && h.vlan !== 1
          ? ` [V${h.vlan}]`
          : '';
        await this.animate(fDev, tDev, pkt, tagText, h.link);
        if (h.sw) this.cb.onFlash?.(h.sw, 'fx-l2');
      }

      const d = path.dest.dev;
      const arrive = path.dest.iface;
      hopsVisited.push(d.name);

      if (d.type === 'firewall') {
        const r = await this.fwProcess(d, arrive, pkt);
        if (!r.ok) {
          return {
            delivered: false,
            reason: r.reason,
            at: d.name,
            ips: !!r.ips,
            rule: r.rule,
            hops: hopsVisited,
          };
        }
        if (r.self && r.selfIf) {
          const sr = await this.selfService(d, r.selfIf, pkt);
          return { ...sr, hops: sr.hops?.length ? sr.hops : hopsVisited };
        }
        cur = d;
        route = r.route;
        continue;
      }

      if (ownerOf(d, pkt.dst)) {
        const dr = await this.deliver(pkt, d, arrive);
        return { ...dr, hops: dr.hops?.length ? dr.hops : hopsVisited };
      }

      if (d.type === 'cloud') {
        // Check if cloud can route further (e.g. Lab 7: cloud acts as ISP bridging 203.0.113.0/30 and 198.18.1.0/24!)
        const cloudRt = hostRoute(d, pkt.dst);
        if (cloudRt && cloudRt.kind === 'direct') {
          cur = d;
          route = cloudRt;
          continue;
        }
        await this.dropAt(
          d,
          'drop',
          `Internet ne sait pas où envoyer ${esc(pkt.dst)}`,
          isPrivate(pkt.dst)
            ? `<code>${esc(pkt.dst)}</code> est une adresse <b>privée (RFC 1918)</b> : non routable sur Internet. Il manquait un <b>NAT</b> ou un <b>tunnel VPN</b>.`
            : `Aucun hôte distant ne porte l'adresse ${esc(pkt.dst)}.`,
          `internet: unreachable ${pkt.dst}`
        );
        return {
          delivered: false,
          reason: 'adresse non routable / hôte inconnu',
          at: d.name,
          hops: hopsVisited,
        };
      }

      await this.dropAt(
        d,
        'drop',
        `${B(d.name)} n'est pas la destination`,
        `${esc(d.name)} a reçu un paquet pour ${esc(pkt.dst)} mais ce n'est pas son adresse.`,
        `not for me ${pkt.dst}`
      );
      return {
        delivered: false,
        reason: 'reçu par un équipement qui ne route pas',
        at: d.name,
        hops: hopsVisited,
      };
    }

    return { delivered: false, reason: 'trop de sauts', hops: hopsVisited };
  }

  private async walkPhysicalHops(
    start: Device,
    firstRoute: RouteDecision,
    pkt: Packet,
    targetPc: Device,
    innerDst: string
  ): Promise<SimResult> {
    let cur = start;
    let rt: RouteDecision | undefined = firstRoute;
    for (let g = 0; g < 8; g++) {
      if (!rt) {
        rt = cur.type === 'firewall' ? fwRoute(cur, pkt.dst) || undefined : hostRoute(cur, pkt.dst) || undefined;
        if (!rt) return { delivered: false, reason: 'pas de route retour VPN', at: cur.name };
      }
      const path = l2Find(this.S, cur, rt.iface, rt.nextHop);
      if (path.error || !path.hops || !path.dest) {
        return { delivered: false, reason: 'retour VPN L2 bloqué', at: cur.name };
      }
      for (const h of path.hops) {
        await this.animate(
          devById(this.S, h.from)!,
          devById(this.S, h.to)!,
          pkt,
          ' [VPN 🔒]',
          h.link
        );
      }
      const nd = path.dest.dev;
      if (nd.id === targetPc.id) {
        pkt.dst = innerDst;
        delete pkt.vpnTunnel;
        if (!this.dry) this.cb.onFlash?.(nd.id, 'fx-vpn');
        await this.explain(
          'vpn',
          `🔓 ${B(nd.name)} déchiffre la réponse VPN`,
          `La réponse arrive par le tunnel sur <code>tun0</code> (${esc(innerDst)}).`,
          400
        );
        return await this.deliver(pkt, nd, path.dest.iface);
      }
      cur = nd;
      rt = undefined;
    }
    return { delivered: false, reason: 'boucle retour VPN' };
  }

  private async deliver(pkt: Packet, d: Device, iface: NetworkInterface): Promise<SimResult> {
    if (!this.dry) this.cb.onFlash?.(d.id, 'fx-ok');
    const sv = servicesOf(d, pkt.dst);
    const ct = CONTENT[pkt.content] || CONTENT.normal;
    this.syslog('info', d.name, `RX ${pStr(pkt)}${pkt.flags ? ' [' + pkt.flags + ']' : ''}`);
    await this.explain(
      'ok',
      `${B(d.name)} reçoit le paquet`,
      `<code>${esc(pStr(pkt))}</code> est arrivé à destination (${esc(pkt.dst)} = ${esc(iface.name)}).`,
      450
    );

    if (pkt.dhcp) return { delivered: true, final: true, dhcpRx: true };

    if (ct.mal && !pkt.isReply) {
      if (!this.dry) this.cb.onFlash?.(d.id, 'fx-drop');
      this.syslog('warn', d.name, `⚠ CHARGE MALVEILLANTE reçue : ${ct.name}`);
      await this.explain(
        'warn',
        'Charge malveillante reçue !',
        `${esc(d.name)} a reçu <i>${esc(ct.name)}</i>. Aucun filtre ne l'a arrêtée.`,
        700
      );
    }

    if (pkt.isReply) {
      const refused = pkt.flags === 'RST';
      await this.explain(
        refused ? 'warn' : 'done',
        refused ? `${B(d.name)} : connexion refusée (RST)` : `${B(d.name)} : réponse reçue`,
        refused
          ? "Le port visé est fermé côté serveur (RST)."
          : pkt.proto === 'tcp'
          ? 'Le SYN-ACK est revenu : connexion TCP établie ✔'
          : pkt.proto === 'icmp'
          ? 'Echo reply reçu : ping OK ✔'
          : 'La réponse UDP est revenue ✔',
        450
      );
      return { delivered: true, final: true, refused };
    }

    if (!pkt.auto) {
      await this.explain(
        'info',
        'Pas de réponse automatique',
        "L'option « réponse automatique » est désactivée.",
        250
      );
      return { delivered: true, replied: null, refused: false };
    }

    let reply: Packet | null = null;
    const mk = (flags: string): Packet => ({
      src: pkt.dst,
      dst: pkt.src,
      proto: pkt.proto,
      sport: pkt.dport,
      dport: pkt.sport,
      flags,
      content: 'normal',
      ttl: 64,
      isReply: true,
      auto: false,
    });

    if (pkt.proto === 'icmp') {
      if (pkt.flags === 'ECHO' && sv.ping) reply = mk('ECHO-REPLY');
      else {
        await this.explain(
          'info',
          `${B(d.name)} ne répond pas au ping`,
          'Les réponses ICMP sont désactivées.',
          350
        );
      }
    } else if (pkt.proto === 'tcp') {
      if (pkt.flags === 'SYN') {
        if (portMatch(sv.tcp || '', pkt.dport) && !anyPort(sv.tcp || '')) {
          reply = mk('SYN-ACK');
          await this.explain(
            'info',
            `${B(d.name)} : service ${svcName(pkt.dport)} ouvert`,
            'Le serveur répond <b>SYN-ACK</b>.',
            400
          );
        } else {
          reply = mk('RST');
          await this.explain(
            'info',
            `${B(d.name)} : port ${pkt.dport} fermé`,
            'Aucun service n’écoute : réponse <b>RST</b>.',
            400
          );
        }
      } else {
        await this.explain(
          'info',
          'Segment hors session',
          `Segment (${esc(pkt.flags)}) sans session ouverte.`,
          350
        );
      }
    } else if (pkt.proto === 'udp') {
      if (!anyPort(sv.udp || '') && portMatch(sv.udp || '', pkt.dport)) {
        reply = mk('');
      } else {
        await this.explain(
          'info',
          `${B(d.name)} : port UDP ${pkt.dport} fermé`,
          'Aucun service UDP sur ce port.',
          350
        );
      }
    }

    if (!reply) return { delivered: true, replied: false, refused: false };
    await this.explain(
      'info',
      'La réponse repart',
      `${esc(d.name)} renvoie <code>${esc(pStr(reply))}${
        reply.flags ? ' [' + reply.flags + ']' : ''
      }</code>. <b>Le retour retraverse le réseau !</b>`,
      450
    );
    const rr = await this.forward(reply, d);
    return {
      delivered: true,
      replied: !!(rr.delivered && rr.final) && !rr.refused,
      refused: !!rr.refused,
      reasonBack: rr.reason,
      atBack: rr.at,
    };
  }

  private async selfService(
    fw: Device,
    selfIf: NetworkInterface,
    pkt: Packet
  ): Promise<SimResult> {
    if (!this.dry) this.cb.onFlash?.(fw.id, 'fx-ok');
    if (pkt.dhcp) return { delivered: true, final: true, dhcpRx: true };
    if (pkt.proto === 'icmp' && pkt.flags === 'ECHO' && pkt.auto) {
      const reply: Packet = {
        src: selfIf.ip,
        dst: pkt.src,
        proto: 'icmp',
        sport: 0,
        dport: 0,
        flags: 'ECHO-REPLY',
        content: 'normal',
        ttl: 64,
        isReply: true,
        auto: false,
      };
      await this.explain(
        'info',
        `${B(fw.name)} répond au ping`,
        `Le pare-feu génère lui-même la réponse ICMP.`,
        400
      );
      const rr = await this.forward(reply, fw);
      return { delivered: true, replied: !!(rr.delivered && rr.final), refused: false };
    }
    if (
      fw.fw?.vpn.enabled &&
      pkt.proto === 'udp' &&
      pkt.dport === fw.fw.vpn.listenPort
    ) {
      return { delivered: true, final: true, replied: true };
    }
    await this.explain(
      'info',
      `${B(fw.name)} : aucun service`,
      `Le pare-feu n'expose aucun service sur ce port.`,
      300
    );
    return { delivered: true, replied: false, refused: false };
  }

  /* ===================== VPN CONNECTION / HANDSHAKE ===================== */

  public async connectVpnClient(pcId: string): Promise<VpnConnectResult> {
    const pc = devById(this.S, pcId);
    if (!pc || pc.type !== 'pc' || !pc.vpnClient) {
      return { ok: false, reason: 'Équipement ou profil VPN invalide' };
    }
    const cfg = pc.vpnClient;
    if (!cfg.assigned || !validIp(cfg.serverIp)) {
      return { ok: false, reason: 'Aucun serveur VPN attribué à ce PC' };
    }

    const r = hostRoute(pc, cfg.serverIp);
    if (!r) {
      await this.dropAt(
        pc,
        'drop',
        `${B(pc.name)} : impossible d'initier le VPN`,
        `Aucune route vers le serveur VPN <code>${esc(cfg.serverIp)}</code>.`
      );
      return { ok: false, reason: 'aucune route vers le serveur VPN' };
    }

    const protoInfo = VPN_PROTO_INFO[cfg.protocol];
    await this.explain(
      'vpn',
      `🔑 Handshake VPN (${protoInfo.label}) depuis ${B(pc.name)}`,
      `${B(pc.name)} initie une négociation chiffrée vers <code>${esc(cfg.serverIp)}:${
        cfg.port
      }</code> (${esc(protoInfo.cipher)}).`,
      500
    );

    const handshakePkt: Packet = {
      src: r.iface.ip,
      dst: cfg.serverIp,
      proto: 'udp',
      sport: ephemeral(),
      dport: cfg.port,
      flags: '',
      content: 'normal',
      ttl: 64,
      isReply: false,
      auto: false,
    };

    const fwRes = await this.forward(handshakePkt, pc, r);
    if (!fwRes.delivered) {
      return { ok: false, reason: fwRes.reason || 'négociation VPN bloquée' };
    }

    // Locate target firewall owning serverIp
    const fw = this.S.devices.find(
      (d) => d.type === 'firewall' && d.ifaces.some((i) => ifUp(d, i) && i.ip === cfg.serverIp)
    );
    if (!fw || !fw.fw?.vpn.enabled) {
      await this.explain(
        'drop',
        'Serveur VPN indisponible',
        `L'équipement ${esc(cfg.serverIp)} n'a pas de serveur VPN actif.`,
        600
      );
      return { ok: false, reason: 'serveur VPN inactif sur le pare-feu' };
    }

    const vpn = fw.fw.vpn;
    if (vpn.protocol !== cfg.protocol || vpn.listenPort !== cfg.port) {
      await this.dropAt(
        fw,
        'drop',
        `Incompatibilité VPN sur ${B(fw.name)}`,
        `Le serveur attend ${VPN_PROTO_INFO[vpn.protocol].label} sur UDP/${vpn.listenPort}, mais le client demande ${protoInfo.label} sur UDP/${cfg.port}.`
      );
      return { ok: false, reason: 'protocole ou port VPN incompatible' };
    }

    const account = vpn.clients.find(
      (c) =>
        c.en &&
        (c.assignedDevId === pc.id || (cfg.psk && c.psk === cfg.psk))
    );
    if (!account) {
      await this.dropAt(
        fw,
        'drop',
        `Authentification VPN refusée sur ${B(fw.name)}`,
        `Aucun client VPN actif ne correspond à ${B(pc.name)} ou à la clé partagée (PSK). Vérifiez l'onglet <b>VPN</b> du pare-feu.`
      );
      return { ok: false, reason: 'authentification VPN refusée (client ou clé invalide)' };
    }

    // Success! Assign tunnel IP and mark connected on both PC and Firewall
    account.assignedDevId = pc.id;
    account.connected = true;
    cfg.connected = true;
    cfg.fwId = fw.id;
    cfg.tunnelIp = account.tunnelIp;
    cfg.splitTunnel = vpn.splitTunnel;
    cfg.routes = vpn.pushedSubnets;

    if (!this.dry) this.cb.onFlash?.(fw.id, 'fx-vpn');
    if (!this.dry) this.cb.onFlash?.(pc.id, 'fx-vpn');
    this.syslog(
      'vpn',
      fw.name,
      `VPN TUNNEL UP client=${pc.name} proto=${vpn.protocol} tun0=${account.tunnelIp} mode=${
        vpn.splitTunnel ? 'split' : 'full'
      }`
    );
    await this.explain(
      'done',
      `🔒 Tunnel VPN établi : ${B(pc.name)} ↔ ${B(fw.name)}`,
      `Interface virtuelle <code>tun0</code> activée avec l'IP <code>${esc(
        account.tunnelIp
      )}</code>.<br>Mode : <b>${
        vpn.splitTunnel
          ? `Split Tunnel (${esc(vpn.pushedSubnets || 'aucun sous-réseau')})`
          : 'Full Tunnel (0.0.0.0/0 — tout le trafic passe par le siège)'
      }</b>.<br>Le trafic interne de ${B(pc.name)} traversera le tunnel chiffré dans la zone <b>${esc(
        vpn.tunnelZone || 'VPN'
      )}</b>.`,
      500
    );
    this.cb.onStateMutated?.();
    return { ok: true, tunnelIp: account.tunnelIp, reason: 'connecté' };
  }

  public disconnectVpnClient(pcId: string) {
    const pc = devById(this.S, pcId);
    if (!pc || !pc.vpnClient) return;
    if (pc.vpnClient.fwId) {
      const fw = devById(this.S, pc.vpnClient.fwId);
      const acct = fw?.fw?.vpn.clients.find((c) => c.assignedDevId === pc.id);
      if (acct) acct.connected = false;
    }
    pc.vpnClient.connected = false;
    this.syslog('vpn', pc.name, `VPN TUNNEL DOWN (${pc.vpnClient.tunnelIp})`);
    this.cb.onStateMutated?.();
  }

  /* ===================== RUN PACKET ===================== */

  public async runPacket(spec: {
    devId: string;
    srcIp?: string | null;
    dst: string;
    proto: Protocol;
    dport?: number;
    sport?: number;
    flags?: string | null;
    content?: Packet['content'];
    auto?: boolean;
    isReply?: boolean;
  }): Promise<SimResult> {
    const d = devById(this.S, spec.devId);
    if (!d) throw new Error('Équipement source introuvable');
    const proto = spec.proto;
    const pkt: Packet = {
      src: spec.srcIp || 'auto',
      dst: spec.dst,
      proto,
      sport: proto === 'icmp' ? 0 : spec.sport || ephemeral(),
      dport: proto === 'icmp' ? 0 : Number(spec.dport) || 0,
      flags:
        proto === 'tcp'
          ? spec.flags || 'SYN'
          : proto === 'icmp'
          ? 'ECHO'
          : '',
      content: spec.content || 'normal',
      ttl: 64,
      isReply: !!spec.isReply,
      auto: spec.auto !== false,
    };

    if (!this.dry) {
      this.syslog(
        'info',
        d.name,
        `TX ${proto.toUpperCase()} → ${pkt.dst}${pkt.dport ? ':' + pkt.dport : ''}${
          pkt.flags ? ' [' + pkt.flags + ']' : ''
        } content=${pkt.content}`
      );
      await this.explain(
        'info',
        `Nouveau paquet depuis ${B(d.name)}`,
        `<code>${esc(proto.toUpperCase())}</code> vers <code>${esc(pkt.dst)}${
          pkt.dport ? ':' + pkt.dport + ' (' + esc(PORTS[pkt.dport] || '?') + ')' : ''
        }</code>${
          pkt.flags && proto === 'tcp' ? ' – flag <b>' + pkt.flags + '</b>' : ''
        } · contenu : <b>${esc(CONTENT[pkt.content].label)}</b>`,
        350
      );
    }

    let res: SimResult;
    try {
      res = await this.forward(pkt, d);
    } catch (e: any) {
      if (e?.message === 'abort') {
        this.cb.onHidePkt?.();
        await this.explain('warn', 'Simulation interrompue', '', 0);
        return { delivered: false, reason: 'interrompu' };
      }
      throw e;
    }

    if (!this.dry) {
      this.cb.onHidePkt?.();
      if (res.delivered && res.replied) {
        await this.explain(
          'done',
          'Résultat : échange réussi ✔',
          "La requête est arrivée <b>et</b> la réponse est revenue à l'émetteur.",
          0
        );
      } else if (res.delivered && res.refused) {
        await this.explain(
          'warn',
          'Résultat : serveur joint, mais port fermé',
          'Le pare-feu a laissé passer, le serveur a répondu RST.',
          0
        );
      } else if (res.delivered && res.final) {
        await this.explain(
          'done',
          'Résultat : paquet livré ✔',
          "Ce paquet isolé est arrivé à destination.",
          0
        );
      } else if (res.delivered && res.replied === null) {
        await this.explain(
          'done',
          'Résultat : paquet livré ✔',
          'Réponse automatique désactivée.',
          0
        );
      } else if (res.delivered && !res.reasonBack) {
        await this.explain(
          'warn',
          'Résultat : paquet livré, mais aucune réponse',
          'Le destinataire n’a pas répondu (service fermé ou ping désactivé).',
          0
        );
      } else if (res.delivered) {
        await this.explain(
          'warn',
          "Résultat : la requête est arrivée mais la réponse n'est PAS revenue",
          `Le retour a été bloqué${
            res.atBack ? ' (au niveau de <b>' + esc(res.atBack) + '</b>)' : ''
          }${res.reasonBack ? ' : ' + esc(res.reasonBack) : ''}.`,
          0
        );
      } else {
        await this.explain(
          'drop',
          'Résultat : paquet NON livré',
          `${esc(res.reason || '')}${res.at ? ' (<b>' + esc(res.at) + '</b>)' : ''}`,
          0
        );
      }
    }

    return res;
  }

  /* ===================== TRACEROUTE ===================== */

  public async runTraceroute(
    devId: string,
    dst: string,
    srcIp?: string | null,
    proto: Protocol = 'icmp',
    dport = 0
  ): Promise<{ reached: boolean; hops: string[]; reason?: string }> {
    const start = devById(this.S, devId);
    if (!start) throw new Error('Équipement source introuvable');
    if (!validIp(dst)) {
      return { reached: false, hops: [], reason: 'IP destination invalide' };
    }

    const clone: NetworkState = JSON.parse(JSON.stringify(this.S));
    wipeConn(clone);
    const probeSim = new NetworkSimulator(clone);
    probeSim.dry = true;
    const dClone = devById(clone, devId)!;
    const r = await probeSim.runPacket({
      devId: dClone.id,
      srcIp: srcIp || null,
      dst,
      proto,
      dport,
      flags: proto === 'tcp' ? 'SYN' : undefined,
      content: 'normal',
      auto: false,
    });

    const hops = r.hops || [start.name];
    if (!this.dry) {
      const lines = hops.map(
        (h, i) =>
          `<code>${i + 1}</code> · <b>${esc(h)}</b>${
            i === hops.length - 1 ? (r.delivered ? ' ✔' : ' ✖') : ''
          }`
      );
      const svc = proto === 'icmp' ? 'ICMP' : `${proto.toUpperCase()}/${dport || '-'}`;
      await this.explain(
        r.delivered ? 'done' : 'drop',
        `Traceroute (${svc}) ${B(start.name)} → ${esc(dst)}`,
        `${lines.join('<br>')}<br><span class="text-slate-400">${
          r.delivered
            ? 'Destination atteinte.'
            : `Arrêt au saut ${esc(r.at || hops[hops.length - 1])} : ${esc(r.reason || 'bloqué')}.`
        }</span>`,
        0
      );
      this.syslog(
        r.delivered ? 'allow' : 'drop',
        start.name,
        `TRACEROUTE ${svc} ${dst} hops=[${hops.join(' -> ')}] ${
          r.delivered ? 'OK' : 'FAIL:' + (r.reason || '')
        }`
      );
    }
    return { reached: !!r.delivered, hops, reason: r.reason };
  }

  /* ===================== DHCP (SERVER, RELAY, DORA, SNOOPING) ===================== */

  private dhcpPoolFor(srv: Device, linkIp: string): DhcpPool | undefined {
    return srv.dhcp?.pools.find(
      (p) =>
        p.en !== false &&
        validIp(p.start) &&
        validIp(p.end) &&
        inNet(linkIp, p.start, p.prefix)
    );
  }

  private dhcpAlloc(srv: Device, pool: DhcpPool, mac: string, reqIp: string) {
    const D = srv.dhcp!;
    const m = lc(mac);
    const used = new Set<string>();
    this.S.devices.forEach((x) =>
      x.ifaces.forEach((i) => {
        if (validIp(i.ip) && !i.dhcp) used.add(i.ip);
      })
    );
    D.leases.forEach((l) => {
      if (lc(l.mac) !== m) used.add(l.ip);
    });
    D.reservations.forEach((r) => {
      if (lc(r.mac) !== m && validIp(r.ip)) used.add(r.ip);
    });
    String(pool.excl || '')
      .split(',')
      .map((x) => x.trim())
      .filter((x) => validIp(x))
      .forEach((x) => used.add(x));
    if (validIp(pool.gw)) used.add(pool.gw);

    const rs = D.reservations.find((r) => lc(r.mac) === m && validIp(r.ip));
    if (rs && !used.has(rs.ip)) {
      return { ip: rs.ip, why: 'réservation liée à son adresse MAC' };
    }
    const ex = D.leases.find(
      (l) => lc(l.mac) === m && !used.has(l.ip) && inNet(l.ip, pool.start, pool.prefix)
    );
    if (ex) return { ip: ex.ip, why: 'il possède déjà un bail : même adresse' };

    const a = ip2int(pool.start);
    const b = ip2int(pool.end);
    if (a === null || b === null || a > b) {
      return { ip: null, why: 'plage IP invalide (début > fin)' };
    }
    if (reqIp && validIp(reqIp)) {
      const r = ip2int(reqIp)!;
      if (r >= a && r <= b && !used.has(reqIp) && inNet(reqIp, pool.start, pool.prefix)) {
        return { ip: reqIp, why: 'adresse demandée par le client, libre' };
      }
    }
    for (let x = a, n = 0; x <= b && n < 70000; x++, n++) {
      const ip = int2ip(x);
      if (!used.has(ip) && inNet(ip, pool.start, pool.prefix)) {
        return { ip, why: 'première adresse libre du pool' };
      }
    }
    return { ip: null, why: 'pool épuisé' };
  }

  private dhcpServe(off: any, ci: NetworkInterface, reqIp: string) {
    const link = off.kind === 'relay' ? off.giaddr : off.srvIface.ip;
    const pool = this.dhcpPoolFor(off.srvDev, link);
    if (!pool) return { err: `aucun pool actif ne couvre le réseau ${link}` };
    const al = this.dhcpAlloc(off.srvDev, pool, ci.mac, reqIp);
    if (!al.ip) {
      return {
        err: `le pool « ${pool.name} » est indisponible (${al.why})`,
        pool,
      };
    }
    return { pool, al };
  }

  private dhcpCommit(
    off: any,
    pool: DhcpPool,
    cl: Device,
    ci: NetworkInterface,
    ip: string
  ) {
    const srv: Device = off.srvDev;
    if (ci.lease && ci.lease.srv !== srv.id) {
      const old = devById(this.S, ci.lease.srv);
      if (old?.dhcp) {
        old.dhcp.leases = old.dhcp.leases.filter((l) => lc(l.mac) !== lc(ci.mac));
      }
    }
    srv.dhcp!.leases = srv.dhcp!.leases.filter((l) => lc(l.mac) !== lc(ci.mac));
    srv.dhcp!.leases.push({
      ip,
      mac: ci.mac,
      host: cl.name,
      t: pool.lease,
      total: pool.lease,
      pool: pool.name,
    });
    ci.dhcp = true;
    ci.ip = ip;
    ci.prefix = pool.prefix;
    if (validIp(pool.gw)) cl.gw = pool.gw;
    cl.dns = pool.dns || '';
    ci.lease = {
      srv: srv.id,
      srvIp: off.srvIface.ip,
      t: pool.lease,
      total: pool.lease,
      pool: pool.name,
      renewed: false,
    };
  }

  public dropClientLease(d: Device, i: NetworkInterface) {
    if (i.lease) {
      const sv = devById(this.S, i.lease.srv);
      if (sv?.dhcp) {
        sv.dhcp.leases = sv.dhcp.leases.filter((l) => lc(l.mac) !== lc(i.mac));
      }
    }
    i.lease = null;
  }

  public dhcpUnbind(cl: Device, ci: NetworkInterface) {
    this.dropClientLease(cl, ci);
    ci.ip = '';
    if (cl.ifaces.every((i) => !validIp(i.ip))) {
      cl.gw = '';
      cl.dns = '';
    }
  }

  private dhcpResponders(cl: Device, ci: NetworkInterface) {
    const w = l2Find(this.S, cl, ci, null);
    if (w.error || !w.found) return { error: true, diag: w.diag, found: [] };
    const out: any[] = [];
    const seen = new Set<string>();
    for (const f of w.found) {
      const d = f.dest.dev;
      const m = f.dest.iface;
      const k = d.id + ':' + m.id;
      if (seen.has(k) || d.id === cl.id) continue;
      seen.add(k);
      const local =
        (d.type === 'server' || d.type === 'firewall') &&
        d.dhcp &&
        d.dhcp.enabled &&
        validIp(m.ip) &&
        this.dhcpPoolFor(d, m.ip);
      if (local) {
        out.push({ kind: 'local', dev: d, iface: m, path: f.hops });
      } else if (d.type === 'firewall' && validIp(m.relay) && validIp(m.ip)) {
        out.push({ kind: 'relay', dev: d, iface: m, path: f.hops, helper: m.relay });
      }
    }
    return { error: false, found: out, diag: w.diag };
  }

  private dhcpIfaceOf(d: Device | undefined, ip: string) {
    return d?.ifaces.find((i) => i.ip === ip && ifUp(d, i));
  }

  private async dhcpLeg(off: any, type: string, up: boolean) {
    const r = off.r;
    const H: L2Hop[] = r.path;
    const hops = up ? H : [...H].reverse();
    const ap: Packet = {
      src: '0.0.0.0',
      dst: '255.255.255.255',
      proto: 'udp',
      sport: up ? 68 : 67,
      dport: up ? 67 : 68,
      flags: '',
      content: 'normal',
      ttl: 64,
      isReply: !up,
      auto: false,
    };

    const k = up
      ? -1
      : H.findIndex((h) => {
          if (!h.sw) return false;
          const sw = devById(this.S, h.sw);
          if (!sw || !sw.snoop) return false;
          const p = sw.ifaces.find((x) => x.name === h.out);
          return !!p && !p.trust;
        });

    const l2 = async () => {
      if (k >= 0) {
        for (let j = H.length - 1; j > k; j--) {
          await this.animate(
            devById(this.S, H[j].to)!,
            devById(this.S, H[j].from)!,
            ap,
            ' ' + type,
            H[j].link
          );
        }
        const sw = devById(this.S, H[k].sw)!;
        await this.dropAt(
          sw,
          'drop',
          `DHCP snooping : ${esc(type)} bloqué par ${B(sw.name)}`,
          `Le message <b>${esc(
            type
          )}</b> d'un serveur DHCP entre sur le port <b>${esc(
            H[k].out
          )}</b>, qui n'est pas « fiable » (<i>trusted</i>).`,
          `DHCP SNOOPING drop ${type} port=${sw.name}/${H[k].out}`
        );
        return false;
      }
      for (const h of hops) {
        await this.animate(
          devById(this.S, up ? h.from : h.to)!,
          devById(this.S, up ? h.to : h.from)!,
          ap,
          ' ' + type,
          h.link
        );
      }
      return true;
    };

    if (r.kind === 'local') {
      const ok = await l2();
      return ok
        ? { ok: true }
        : { ok: false, snoop: true, fr: { reason: 'DHCP snooping : port non fiable' } };
    }
    if (up) {
      await l2();
      const q: Packet = {
        src: off.giaddr,
        dst: r.helper,
        proto: 'udp',
        sport: 67,
        dport: 67,
        flags: '',
        content: 'normal',
        ttl: 64,
        isReply: false,
        auto: false,
        dhcp: { type, giaddr: off.giaddr },
      };
      const fr = await this.forward(q, r.dev);
      return { ok: !!fr.delivered, fr };
    }
    const q: Packet = {
      src: off.srvIface.ip,
      dst: off.giaddr,
      proto: 'udp',
      sport: 67,
      dport: 67,
      flags: '',
      content: 'normal',
      ttl: 64,
      isReply: true,
      auto: false,
      dhcp: { type, giaddr: off.giaddr },
    };
    const fr = await this.forward(q, off.srvDev);
    if (!fr.delivered) return { ok: false, fr };
    const ok = await l2();
    return ok
      ? { ok: true, fr }
      : { ok: false, snoop: true, fr: { reason: 'DHCP snooping : port non fiable' } };
  }

  public async runDhcp(spec: {
    devId: string;
    ifId: string;
    mode?: 'obtain' | 'renew' | 'release';
    commit?: boolean;
  }): Promise<DhcpResult> {
    const cl = devById(this.S, spec.devId);
    const ci = cl && ifaceById(cl, spec.ifId);
    if (!cl || !ci) throw new Error('Client DHCP introuvable');
    const mode = spec.mode || 'obtain';
    const commit = spec.commit !== false;
    const res: DhcpResult = { ok: false, ip: null, reason: '' };

    try {
      if (!this.dry) {
        this.syslog('info', cl.name, `DHCP ${mode.toUpperCase()} sur ${ci.name} MAC=${ci.mac}`);
        await this.explain(
          'info',
          `DHCP : ${B(cl.name)} (${esc(ci.name)})`,
          mode === 'release'
            ? 'Le client rend son adresse au serveur (DHCPRELEASE).'
            : mode === 'renew'
            ? 'Le client demande à prolonger son bail.'
            : 'Le client suit les 4 étapes <b>DORA</b> : Discover, Offer, Request, Acknowledge.',
          350
        );
      }

      if (mode === 'release') {
        const L = ci.lease;
        if (!L) {
          await this.explain('info', 'Aucun bail à libérer', `${B(cl.name)} n'a pas de bail actif.`, 250);
          res.reason = 'aucun bail';
          return res;
        }
        const sv = devById(this.S, L.srv);
        await this.explain(
          'info',
          'DHCPRELEASE (unicast)',
          `${B(cl.name)} rend <code>${esc(ci.ip)}</code> à ${esc(sv?.name || 'son serveur')}.`,
          500
        );
        if (commit) this.dhcpUnbind(cl, ci);
        this.syslog('info', cl.name, `DHCP RELEASE ${ci.name}`);
        res.ok = true;
        return res;
      }

      // DORA / Renew
      const L = ci.lease;
      const renew = mode === 'renew' && !!L;
      const rs = this.dhcpResponders(cl, ci);
      if (rs.error) {
        await this.dropAt(
          cl,
          'drop',
          `DHCP impossible : couche 2 de ${B(cl.name)}`,
          `<ul class="list-disc ml-4">${[...new Set(rs.diag)]
            .map((x) => `<li>${esc(x)}</li>`)
            .join('')}</ul>`,
          `DHCP no-link ${cl.name}`
        );
        res.reason = 'couche 2 : ' + (rs.diag[0] || 'pas de lien');
        return res;
      }

      let list = rs.found;
      if (renew && L) {
        list = list.filter((r) => (r.kind === 'relay' ? r.helper === L.srvIp : r.dev.id === L.srv));
      }

      if (!renew) {
        await this.explain(
          'info',
          '① DHCPDISCOVER – « y a-t-il un serveur DHCP ? »',
          `${B(cl.name)} émet un <b>broadcast</b> <code>UDP 0.0.0.0:68 → 255.255.255.255:67</code>.`,
          450
        );
      }

      if (!list.length) {
        await this.explain(
          'warn',
          'Aucun serveur DHCP ne répond',
          'Vérifiez qu’un serveur DHCP actif est dans le même VLAN ou configuré via un relais DHCP.',
          600
        );
        this.syslog('warn', cl.name, 'DHCP : aucune réponse (timeout)');
        res.reason = 'aucun serveur DHCP ne répond';
        return res;
      }

      const offers: any[] = [];
      for (const r of list) {
        const off: any = {
          r,
          kind: r.kind,
          srvDev: null,
          srvIface: null,
          giaddr: r.kind === 'relay' ? r.iface.ip : null,
        };
        if (r.kind === 'local') {
          off.srvDev = r.dev;
          off.srvIface = r.iface;
        } else {
          await this.explain(
            'info',
            `🔁 ${B(r.dev.name)} : relais DHCP`,
            `${esc(r.dev.name)} retransmet en unicast vers <code>${esc(r.helper)}</code> (giaddr=${esc(
              off.giaddr
            )}).`,
            450
          );
          if (renew && L) {
            off.srvDev = devById(this.S, L.srv);
            off.srvIface = this.dhcpIfaceOf(off.srvDev, L.srvIp);
          }
        }

        const up = await this.dhcpLeg(off, renew ? 'REQUEST' : 'DISCOVER', true);
        if (!up.ok) {
          res.reason = 'demande bloquée : ' + (up.fr?.reason || '');
          continue;
        }

        if (r.kind === 'relay' && !off.srvDev) {
          off.srvDev = this.S.devices.find(
            (x) => x.id !== r.dev.id && this.dhcpIfaceOf(x, r.helper)
          );
          off.srvIface = this.dhcpIfaceOf(off.srvDev, r.helper);
        }

        if (!off.srvDev || !off.srvIface || !off.srvDev.dhcp || !off.srvDev.dhcp.enabled) {
          await this.explain(
            'warn',
            'Le destinataire ne fournit pas de DHCP',
            `${esc(r.helper || '?')} n'a aucun service DHCP actif.`,
            450
          );
          res.reason = 'le serveur DHCP est inactif';
          continue;
        }

        const sv: any = this.dhcpServe(off, ci, renew ? ci.ip : '');
        if (sv.err) {
          await this.explain('warn', `${B(off.srvDev.name)} : impossible de servir`, esc(sv.err), 500);
          res.reason = sv.err;
          continue;
        }
        if (renew && sv.al.ip !== ci.ip) {
          await this.dropAt(
            off.srvDev,
            'drop',
            'DHCPNAK – renouvellement refusé',
            `Le serveur ne peut plus accorder <code>${esc(ci.ip)}</code>.`
          );
          if (commit) this.dhcpUnbind(cl, ci);
          res.reason = 'DHCPNAK';
          return res;
        }

        const dn = await this.dhcpLeg(off, renew ? 'ACK' : 'OFFER', false);
        if (!dn.ok && dn.snoop) {
          res.reason = 'DHCP snooping : réponse de ' + off.srvDev.name + ' bloquée par un port non fiable';
          continue;
        }
        if (!dn.ok) {
          await this.explain(
            'warn',
            "La réponse du serveur n'arrive pas au client",
            `${esc(dn.fr?.reason || 'échec')}`,
            450
          );
          res.reason = 'réponse bloquée : ' + (dn.fr?.reason || '');
          continue;
        }
        offers.push({ off, pool: sv.pool, al: sv.al });
        if (!renew) {
          await this.explain(
            'ok',
            `② DHCPOFFER de ${B(off.srvDev.name)}`,
            `Propose <code>${esc(sv.al.ip)}/${sv.pool.prefix}</code> (${esc(sv.al.why)}), passerelle <code>${esc(
              sv.pool.gw || '—'
            )}</code>.`,
            450
          );
        }
        if (renew) break;
      }

      if (!offers.length) {
        res.reason = res.reason || 'aucune offre reçue';
        return res;
      }

      const best = offers[0];
      if (!renew) {
        if (offers.length > 1) {
          await this.explain(
            'warn',
            'Plusieurs offres reçues',
            `Le client choisit la première offre reçue (${esc(best.off.srvDev.name)}).`,
            550
          );
        }
        await this.explain(
          'info',
          `③ DHCPREQUEST – acceptation de ${esc(best.off.srvDev.name)}`,
          `Le client confirme l'adresse <code>${esc(best.al.ip)}</code>.`,
          400
        );
        const up2 = await this.dhcpLeg(best.off, 'REQUEST', true);
        if (!up2.ok) {
          res.reason = 'REQUEST bloqué : ' + (up2.fr?.reason || '');
          return res;
        }
        const sv2: any = this.dhcpServe(best.off, ci, best.al.ip);
        if (sv2.err || sv2.al.ip !== best.al.ip) {
          res.reason = 'DHCPNAK';
          return res;
        }
        const dn2 = await this.dhcpLeg(best.off, 'ACK', false);
        if (!dn2.ok) {
          res.reason = 'ACK bloqué : ' + (dn2.fr?.reason || '');
          return res;
        }
      }

      const { off, pool, al } = best;
      if (commit) this.dhcpCommit(off, pool, cl, ci, al.ip);
      this.syslog(
        'allow',
        off.srvDev.name,
        `DHCP ACK ${al.ip} → ${ci.mac} (${cl.name}) bail=${pool.lease}s`
      );
      await this.explain(
        'done',
        `④ DHCPACK ✔ ${B(cl.name)} configuré`,
        `IP <code>${esc(al.ip)}/${pool.prefix}</code>, passerelle <code>${esc(
          pool.gw || '—'
        )}</code>, DNS <code>${esc(pool.dns || '—')}</code>.`,
        500
      );
      res.ok = true;
      res.ip = al.ip;
      res.server = off.srvDev.name;
      res.gw = pool.gw;
      return res;
    } catch (e: any) {
      if (e?.message === 'abort') {
        this.cb.onHidePkt?.();
        res.reason = 'interrompu';
        return res;
      }
      throw e;
    } finally {
      if (!this.dry) {
        this.cb.onHidePkt?.();
        this.cb.onStateMutated?.();
      }
    }
  }
}

/* ===================== CLI GENERATOR ===================== */

export function cliText(fw: Device): string {
  const c = fw.fw;
  if (!c) return '';
  let t = `! Configuration générée – ${fw.name}\nhostname ${fw.name}\n`;
  fw.ifaces.forEach((i) => {
    t += `interface ${i.name}\n`;
    if (i.parent) t += ` encapsulation dot1Q ${i.tag}\n`;
    t += ` zone ${i.zone}\n`;
    if (validIp(i.ip)) t += ` ip address ${i.ip}/${i.prefix}\n`;
    if (validIp(i.relay)) t += ` ip helper-address ${i.relay}\n`;
    t += ` ${i.up ? 'no shutdown' : 'shutdown'}\n!\n`;
  });
  t += `firewall mode ${c.stateful ? 'stateful' : 'stateless'}\n`;
  t += `session timeout ${c.timeout}\n`;
  t += `ips ${c.ips.enabled ? 'enable' : 'disable'}${c.ips.decrypt ? ' tls-decrypt' : ''}\n!\n`;
  c.acl.forEach((r, i) => {
    t += `rule ${i + 1} ${r.en ? '' : '(disabled) '}${r.act.toLowerCase()} ${
      r.proto
    } from zone ${r.sz} ${r.sip || 'any'} port ${r.sp || 'any'} to zone ${r.dz} ${
      r.dip || 'any'
    } port ${r.dp || 'any'}${r.fl !== 'any' ? ' flags ' + r.fl : ''}  ! ${r.name}\n`;
  });
  c.nat.forEach((r) => {
    t +=
      r.type === 'SNAT'
        ? `nat source zone ${r.zone} from ${r.match} ${
            r.toIp ? 'to ' + r.toIp : 'masquerade'
          }  ! ${r.name}\n`
        : `nat destination zone ${r.zone} ${r.match} ${r.proto} ${r.dport} to ${
            r.toIp
          }:${r.toPort || 'same'}  ! ${r.name}\n`;
  });
  c.routes.forEach((r) => {
    t += `${r.en ? '' : '! disabled: '}ip route ${r.dest} via ${r.via}\n`;
  });
  if (c.vpn.enabled) {
    t += `!\nvpn server ${c.vpn.protocol}\n listen-zone ${c.vpn.listenZone} port ${c.vpn.listenPort}\n tunnel-subnet ${c.vpn.tunnelSubnet} zone ${c.vpn.tunnelZone}\n mode ${
      c.vpn.splitTunnel ? 'split-tunnel ' + c.vpn.pushedSubnets : 'full-tunnel 0.0.0.0/0'
    }\n`;
    c.vpn.clients.forEach((cl) => {
      t += ` peer "${cl.name}" ip ${cl.tunnelIp} ${cl.en ? 'active' : 'disabled'}\n`;
    });
  }
  if (fw.dhcp?.enabled) {
    fw.dhcp.pools.forEach((p) => {
      t += `!\ndhcp pool ${p.name}${p.en === false ? ' (disabled)' : ''}\n range ${
        p.start
      } ${p.end} /${p.prefix}\n gateway ${p.gw || '-'}  dns ${p.dns || '-'}  lease ${
        p.lease
      }s${p.excl ? '  exclude ' + p.excl : ''}\n`;
    });
  }
  return t;
}

export function computeConnectedNetworks(fw: Device) {
  return fw.ifaces
    .filter((i) => ifUp(fw, i) && validIp(i.ip))
    .map((i) => ({
      id: i.id,
      cidr: `${networkAddress(i.ip, i.prefix)}/${i.prefix}`,
      iface: i.name,
      zone: i.zone,
      ip: i.ip,
    }));
}
