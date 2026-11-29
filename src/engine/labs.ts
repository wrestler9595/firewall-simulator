import type {
  AclRule,
  Device,
  DeviceType,
  DhcpConfig,
  DhcpPool,
  FirewallConfig,
  NatRule,
  NetworkInterface,
  NetworkState,
  PcVpnClientConfig,
  Vlan,
  VpnProtocol,
  VpnServerConfig,
} from '../types/network';
import { genMac, uid } from './ip';

export const VPN_PROTO_INFO: Record<
  VpnProtocol,
  { label: string; defaultPort: number; cipher: string; desc: string }
> = {
  wireguard: {
    label: 'WireGuard',
    defaultPort: 51820,
    cipher: 'ChaCha20-Poly1305 · Curve25519',
    desc: 'Tunnel moderne ultra-rapide en UDP (port 51820)',
  },
  openvpn: {
    label: 'OpenVPN',
    defaultPort: 1194,
    cipher: 'AES-256-GCM · TLS 1.3',
    desc: 'Tunnel SSL/TLS polyvalent sur UDP (port 1194)',
  },
  ipsec: {
    label: 'IPsec IKEv2',
    defaultPort: 500,
    cipher: 'AES-256-GCM · ESP / IKEv2',
    desc: 'Standard entreprise IPsec (IKE UDP 500 / ESP)',
  },
};

export function newIface(
  name: string,
  extra?: Partial<NetworkInterface>
): NetworkInterface {
  return {
    id: uid('if'),
    name,
    ip: '',
    prefix: 24,
    up: true,
    zone: 'LAN',
    mode: 'access',
    vlan: 1,
    allowed: 'all',
    parent: null,
    tag: null,
    mac: genMac(),
    dhcp: false,
    relay: '',
    lease: null,
    trust: false,
    ...extra,
  };
}

export function aclRule(o?: Partial<AclRule>): AclRule {
  return {
    id: uid('r'),
    en: true,
    name: '',
    sz: 'ANY',
    dz: 'ANY',
    sip: 'any',
    dip: 'any',
    proto: 'any',
    sp: 'any',
    dp: 'any',
    fl: 'any',
    act: 'ALLOW',
    hits: 0,
    locked: false,
    ...o,
  };
}

export const implicitRule = (): AclRule =>
  aclRule({
    name: 'Implicite – tout le reste est refusé',
    act: 'DROP',
    locked: true,
  });

export function natRule(o?: Partial<NatRule>): NatRule {
  return {
    id: uid('n'),
    en: true,
    type: 'SNAT',
    name: '',
    zone: 'INTERNET',
    match: 'any',
    proto: 'any',
    dport: 'any',
    toIp: '',
    toPort: '',
    hits: 0,
    ...o,
  };
}

export function newVpnConfig(o?: Partial<VpnServerConfig>): VpnServerConfig {
  return {
    enabled: false,
    protocol: 'wireguard',
    listenZone: 'INTERNET',
    listenPort: 51820,
    tunnelSubnet: '10.8.0.0/24',
    tunnelIp: '10.8.0.1',
    tunnelZone: 'VPN',
    splitTunnel: true,
    pushedSubnets: '192.168.10.0/24',
    dns: '8.8.8.8',
    autoNat: true,
    clients: [],
    s2s: [],
    ...o,
  };
}

export function newPcVpnClient(o?: Partial<PcVpnClientConfig>): PcVpnClientConfig {
  return {
    assigned: false,
    profileName: 'Client VPN',
    serverIp: '',
    protocol: 'wireguard',
    port: 51820,
    psk: 'netsim-vpn-key',
    tunnelIp: '10.8.0.10',
    splitTunnel: true,
    routes: '',
    connected: false,
    fwId: null,
    ...o,
  };
}

export function newFwCfg(): FirewallConfig {
  return {
    stateful: true,
    timeout: 5,
    zones: ['LAN', 'DMZ', 'INTERNET', 'VPN'],
    acl: [implicitRule()],
    nat: [],
    routes: [],
    ips: {
      enabled: false,
      decrypt: true,
      sigs: {
        sqli: true,
        xss: true,
        shellcode: true,
        malware: true,
        scan: true,
        brute: true,
      },
      hits: {},
    },
    vpn: newVpnConfig(),
    conn: [],
    lastHit: null,
  };
}

export const newDhcp = (): DhcpConfig => ({
  enabled: false,
  pools: [],
  reservations: [],
  leases: [],
});

export function dhcpPool(o?: Partial<DhcpPool>): DhcpPool {
  return {
    id: uid('dp'),
    en: true,
    name: 'Pool',
    start: '',
    end: '',
    prefix: 24,
    gw: '',
    dns: '',
    lease: 600,
    excl: '',
    ...o,
  };
}

export function mkDevice(
  type: DeviceType,
  name: string,
  x: number,
  y: number
): Device {
  const d: Device = {
    id: uid('d'),
    type,
    name,
    x,
    y,
    ifaces: [],
    gw: '',
    dns: '',
    tcp: '',
    udp: '',
    ping: true,
    aliases: [],
  };
  if (type === 'pc' || type === 'server') {
    d.ifaces = [newIface('eth0')];
  }
  if (type === 'pc') {
    d.vpnClient = newPcVpnClient();
  }
  if (type === 'server') {
    d.tcp = '22,80,443';
  }
  if (type === 'switch') {
    for (let i = 1; i <= 8; i++) {
      d.ifaces.push(newIface('Fa0/' + i));
    }
  }
  if (type === 'firewall') {
    d.ifaces = [
      newIface('eth0', { zone: 'INTERNET' }),
      newIface('eth1', { zone: 'LAN' }),
      newIface('eth2', { zone: 'DMZ' }),
    ];
    d.fw = newFwCfg();
  }
  if (type === 'cloud') {
    d.ifaces = [newIface('eth0', { prefix: 30, zone: 'INTERNET' })];
  }
  if (type === 'server' || type === 'firewall') {
    d.dhcp = newDhcp();
  }
  return d;
}

function setIf(
  d: Device,
  idx: number,
  ip: string,
  prefix: number,
  extra?: Partial<NetworkInterface>
) {
  Object.assign(d.ifaces[idx], { ip, prefix }, extra || {});
}

function cable(
  state: NetworkState,
  a: Device,
  ia: number,
  b: Device,
  ib: number
) {
  state.links.push({
    id: uid('l'),
    a: { dev: a.id, iface: a.ifaces[ia].id },
    b: { dev: b.id, iface: b.ifaces[ib].id },
  });
}

export const defVlans = (): Vlan[] => [
  { id: 1, name: 'default' },
  { id: 10, name: 'COMPTA' },
  { id: 20, name: 'SERVEURS' },
  { id: 30, name: 'INVITES' },
];

export function inetCloud(x: number, y: number): Device {
  const c = mkDevice('cloud', 'Internet', x, y);
  setIf(c, 0, '203.0.113.1', 30);
  c.gw = '203.0.113.2';
  c.aliases = [
    {
      ip: '93.184.216.34',
      label: 'Site web public',
      tcp: '80,443',
      udp: '',
      ping: true,
    },
    {
      ip: '185.220.101.5',
      label: 'Hacker',
      tcp: '',
      udp: '',
      ping: false,
    },
    {
      ip: '8.8.8.8',
      label: 'DNS public',
      tcp: '53',
      udp: '53',
      ping: true,
    },
  ];
  return c;
}

export interface LabMeta {
  id: string;
  label: string;
  intro: string;
  build: () => NetworkState;
}

function buildLab1(): NetworkState {
  const cloud = inetCloud(130, 330);
  const fw = mkDevice('firewall', 'FW1', 500, 330);
  setIf(fw, 0, '203.0.113.2', 30);
  setIf(fw, 1, '192.168.10.1', 24);
  setIf(fw, 2, '198.51.100.1', 28);
  fw.fw!.acl = [
    aclRule({
      name: 'LAN → Web',
      sz: 'LAN',
      dz: 'INTERNET',
      proto: 'tcp',
      dp: '80,443',
      act: 'ALLOW',
    }),
    aclRule({
      name: 'SSH interdit depuis Internet',
      sz: 'INTERNET',
      dz: 'DMZ',
      proto: 'tcp',
      dp: '22',
      act: 'DROP',
    }),
    implicitRule(),
  ];
  fw.fw!.nat = [
    natRule({
      name: 'Masquerade LAN → Internet',
      zone: 'INTERNET',
      match: '192.168.0.0/16',
    }),
  ];
  fw.fw!.routes = [
    { id: uid('rt'), en: true, dest: '0.0.0.0/0', via: '203.0.113.1' },
  ];
  const srv = mkDevice('server', 'SRV-DMZ', 900, 120);
  setIf(srv, 0, '198.51.100.10', 28);
  srv.gw = '198.51.100.1';
  srv.tcp = '22,80,443';
  const sw = mkDevice('switch', 'SW-LAN', 900, 480);
  const p1 = mkDevice('pc', 'PC-LAN1', 740, 625);
  setIf(p1, 0, '192.168.10.11', 24);
  p1.gw = '192.168.10.1';
  const p2 = mkDevice('pc', 'PC-LAN2', 1060, 625);
  setIf(p2, 0, '192.168.10.12', 24);
  p2.gw = '192.168.10.1';

  const st: NetworkState = {
    devices: [cloud, fw, srv, sw, p1, p2],
    links: [],
    vlans: defVlans(),
    activeFw: fw.id,
  };
  cable(st, cloud, 0, fw, 0);
  cable(st, fw, 2, srv, 0);
  cable(st, fw, 1, sw, 0);
  cable(st, sw, 1, p1, 0);
  cable(st, sw, 2, p2, 0);
  return st;
}

function buildLab2(broken: boolean): NetworkState {
  const cloud = inetCloud(120, 330);
  const fw = mkDevice('firewall', 'FW-CORE', 450, 330);
  fw.fw!.zones = ['COMPTA', 'SERVEURS', 'INVITES', 'INTERNET', 'VPN'];
  fw.ifaces = [newIface('eth0', { zone: 'INTERNET' }), newIface('eth1', { zone: '-' })];
  setIf(fw, 0, '203.0.113.2', 30);
  const p = fw.ifaces[1].id;
  fw.ifaces.push(
    newIface('eth1.10', {
      parent: p,
      tag: 10,
      zone: 'COMPTA',
      ip: '10.10.10.1',
      prefix: 24,
    })
  );
  fw.ifaces.push(
    newIface('eth1.20', {
      parent: p,
      tag: 20,
      zone: 'SERVEURS',
      ip: '10.10.20.1',
      prefix: 24,
    })
  );
  fw.ifaces.push(
    newIface('eth1.30', {
      parent: p,
      tag: 30,
      zone: 'INVITES',
      ip: '10.10.30.1',
      prefix: 24,
    })
  );
  fw.fw!.acl = [
    aclRule({
      name: 'Ping vers le pare-feu',
      sz: 'ANY',
      dz: 'FIREWALL',
      proto: 'icmp',
      act: 'ALLOW',
    }),
    aclRule({
      name: 'Compta → ERP (HTTPS)',
      sz: 'COMPTA',
      dz: 'SERVEURS',
      proto: 'tcp',
      dp: '443',
      act: 'ALLOW',
    }),
    aclRule({
      name: 'Compta → Web',
      sz: 'COMPTA',
      dz: 'INTERNET',
      proto: 'tcp',
      dp: '80,443',
      act: 'ALLOW',
    }),
    aclRule({
      name: 'Invités → Web',
      sz: 'INVITES',
      dz: 'INTERNET',
      proto: 'tcp',
      dp: '80,443',
      act: 'ALLOW',
    }),
    aclRule({
      name: 'ERP → mises à jour',
      sz: 'SERVEURS',
      dz: 'INTERNET',
      proto: 'tcp',
      dp: '443',
      act: 'ALLOW',
    }),
    aclRule({
      name: 'Publication ERP (DNAT)',
      sz: 'INTERNET',
      dz: 'SERVEURS',
      proto: 'tcp',
      dp: '443',
      act: 'ALLOW',
    }),
    implicitRule(),
  ];
  fw.fw!.nat = [
    natRule({
      name: 'Masquerade interne',
      zone: 'INTERNET',
      match: '10.10.0.0/16',
    }),
    natRule({
      type: 'DNAT',
      name: 'ERP publié sur 8443',
      zone: 'INTERNET',
      match: '203.0.113.2',
      proto: 'tcp',
      dport: '8443',
      toIp: '10.10.20.10',
      toPort: '443',
    }),
  ];
  fw.fw!.routes = [
    { id: uid('rt'), en: true, dest: '0.0.0.0/0', via: '203.0.113.1' },
  ];

  const sw = mkDevice('switch', 'SW-CORE', 790, 330);
  sw.ifaces[0].mode = 'trunk';
  sw.ifaces[0].allowed = broken ? '10,30' : '10,20,30';
  sw.ifaces[1].vlan = 10;
  sw.ifaces[2].vlan = broken ? 30 : 10;
  sw.ifaces[3].vlan = 20;
  sw.ifaces[4].vlan = 30;

  const a = mkDevice('pc', 'PC-COMPTA1', 1060, 140);
  setIf(a, 0, '10.10.10.11', 24);
  a.gw = '10.10.10.1';
  const b = mkDevice('pc', 'PC-COMPTA2', 1090, 270);
  setIf(b, 0, '10.10.10.12', 24);
  b.gw = '10.10.10.1';
  const s = mkDevice('server', 'SRV-ERP', 1090, 410);
  setIf(s, 0, '10.10.20.10', 24);
  s.gw = '10.10.20.1';
  s.tcp = '22,443';
  const g = mkDevice('pc', 'PC-INVITE', 1060, 560);
  setIf(g, 0, '10.10.30.11', 24);
  g.gw = '10.10.30.1';

  const st: NetworkState = {
    devices: [cloud, fw, sw, a, b, s, g],
    links: [],
    vlans: defVlans(),
    activeFw: fw.id,
  };
  cable(st, cloud, 0, fw, 0);
  cable(st, fw, 1, sw, 0);
  cable(st, sw, 1, a, 0);
  cable(st, sw, 2, b, 0);
  cable(st, sw, 3, s, 0);
  cable(st, sw, 4, g, 0);
  return st;
}

function buildLab4(): NetworkState {
  const cloud = inetCloud(110, 330);
  const fe = mkDevice('firewall', 'FW-EXT', 430, 330);
  fe.fw!.zones = ['INTERNET', 'DMZ', 'TRANSIT', 'VPN'];
  setIf(fe, 0, '203.0.113.2', 30, { zone: 'INTERNET' });
  setIf(fe, 1, '172.16.0.1', 24, { zone: 'DMZ' });
  setIf(fe, 2, '10.255.0.1', 30, { zone: 'TRANSIT' });
  fe.fw!.acl = [
    aclRule({
      name: 'Internet → site web de la DMZ',
      sz: 'INTERNET',
      dz: 'DMZ',
      proto: 'tcp',
      dp: '80,443',
      act: 'ALLOW',
    }),
    aclRule({
      name: 'Réseau interne → Web',
      sz: 'TRANSIT',
      dz: 'INTERNET',
      proto: 'tcp',
      dp: '80,443',
      act: 'ALLOW',
    }),
    implicitRule(),
  ];
  fe.fw!.nat = [
    natRule({
      name: 'Masquerade réseau interne',
      zone: 'INTERNET',
      match: '192.168.0.0/16',
    }),
  ];
  fe.fw!.routes = [
    { id: uid('rt'), en: true, dest: '0.0.0.0/0', via: '203.0.113.1' },
    { id: uid('rt'), en: true, dest: '192.168.50.0/24', via: '10.255.0.2' },
  ];

  const fi = mkDevice('firewall', 'FW-INT', 760, 330);
  fi.fw!.zones = ['EXTERNE', 'LAN', 'VPN'];
  fi.ifaces = [
    newIface('eth0', { zone: 'EXTERNE' }),
    newIface('eth1', { zone: 'LAN' }),
  ];
  setIf(fi, 0, '10.255.0.2', 30);
  setIf(fi, 1, '192.168.50.1', 24);
  fi.fw!.acl = [
    aclRule({
      name: 'LAN → Web',
      sz: 'LAN',
      dz: 'EXTERNE',
      proto: 'tcp',
      dp: '80,443',
      act: 'ALLOW',
    }),
    implicitRule(),
  ];
  fi.fw!.routes = [
    { id: uid('rt'), en: true, dest: '0.0.0.0/0', via: '10.255.0.1' },
  ];

  const web = mkDevice('server', 'SRV-WEB', 430, 110);
  setIf(web, 0, '172.16.0.10', 24);
  web.gw = '172.16.0.1';
  web.tcp = '22,80,443';
  const sw = mkDevice('switch', 'SW-LAN', 950, 330);
  const p1 = mkDevice('pc', 'PC-LAN1', 1090, 190);
  setIf(p1, 0, '192.168.50.11', 24);
  p1.gw = '192.168.50.1';
  const p2 = mkDevice('pc', 'PC-LAN2', 1090, 480);
  setIf(p2, 0, '192.168.50.12', 24);
  p2.gw = '192.168.50.1';

  const st: NetworkState = {
    devices: [cloud, fe, web, fi, sw, p1, p2],
    links: [],
    vlans: defVlans(),
    activeFw: fe.id,
  };
  cable(st, cloud, 0, fe, 0);
  cable(st, fe, 1, web, 0);
  cable(st, fe, 2, fi, 0);
  cable(st, fi, 1, sw, 0);
  cable(st, sw, 1, p1, 0);
  cable(st, sw, 2, p2, 0);
  return st;
}

function buildLab5(): NetworkState {
  const cloud = inetCloud(120, 330);
  const fw = mkDevice('firewall', 'FW1', 470, 330);
  setIf(fw, 0, '203.0.113.2', 30);
  setIf(fw, 1, '192.168.10.1', 24);
  setIf(fw, 2, '198.51.100.1', 28);
  fw.ifaces[1].relay = '198.51.100.10';
  fw.fw!.acl = [
    aclRule({
      name: 'LAN → Web',
      sz: 'LAN',
      dz: 'INTERNET',
      proto: 'tcp',
      dp: '80,443',
      act: 'ALLOW',
    }),
    implicitRule(),
  ];
  fw.fw!.nat = [
    natRule({
      name: 'Masquerade LAN → Internet',
      zone: 'INTERNET',
      match: '192.168.0.0/16',
    }),
  ];
  fw.fw!.routes = [
    { id: uid('rt'), en: true, dest: '0.0.0.0/0', via: '203.0.113.1' },
  ];
  const srv = mkDevice('server', 'SRV-DHCP', 860, 110);
  setIf(srv, 0, '198.51.100.10', 28);
  srv.gw = '198.51.100.1';
  srv.tcp = '22';
  srv.udp = '67';
  srv.dhcp!.enabled = true;
  srv.dhcp!.pools = [
    dhcpPool({
      name: 'LAN-POOL',
      start: '192.168.10.100',
      end: '192.168.10.150',
      prefix: 24,
      gw: '192.168.10.1',
      dns: '8.8.8.8',
      lease: 120,
    }),
  ];
  srv.dhcp!.reservations = [
    {
      id: uid('rs'),
      mac: '02:00:5e:00:00:02',
      ip: '192.168.10.50',
      name: 'PC-LAN2 (réservation)',
    },
  ];
  const sw = mkDevice('switch', 'SW-LAN', 860, 480);
  const p1 = mkDevice('pc', 'PC-LAN1', 700, 625);
  const p2 = mkDevice('pc', 'PC-LAN2', 880, 640);
  const p3 = mkDevice('pc', 'PC-LAN3', 1060, 625);
  p1.ifaces[0].mac = '02:00:5e:00:00:01';
  p1.ifaces[0].dhcp = true;
  p2.ifaces[0].mac = '02:00:5e:00:00:02';
  p2.ifaces[0].dhcp = true;
  p3.ifaces[0].mac = '02:00:5e:00:00:03';
  setIf(p3, 0, '192.168.10.120', 24);
  p3.gw = '192.168.10.1';

  const st: NetworkState = {
    devices: [cloud, fw, srv, sw, p1, p2, p3],
    links: [],
    vlans: defVlans(),
    activeFw: fw.id,
  };
  cable(st, cloud, 0, fw, 0);
  cable(st, fw, 2, srv, 0);
  cable(st, fw, 1, sw, 0);
  cable(st, sw, 1, p1, 0);
  cable(st, sw, 2, p2, 0);
  cable(st, sw, 3, p3, 0);
  return st;
}

function buildLab6(): NetworkState {
  const cloud = inetCloud(120, 330);
  const fw = mkDevice('firewall', 'FW1', 450, 330);
  setIf(fw, 0, '203.0.113.2', 30);
  setIf(fw, 1, '192.168.10.1', 24, { zone: 'LAN' });
  fw.ifaces[2].zone = 'DMZ';
  fw.fw!.acl = [
    aclRule({
      name: 'LAN → Web',
      sz: 'LAN',
      dz: 'INTERNET',
      proto: 'tcp',
      dp: '80,443',
      act: 'ALLOW',
    }),
    implicitRule(),
  ];
  fw.fw!.nat = [
    natRule({
      name: 'Masquerade LAN → Internet',
      zone: 'INTERNET',
      match: '192.168.0.0/16',
    }),
  ];
  fw.fw!.routes = [
    { id: uid('rt'), en: true, dest: '0.0.0.0/0', via: '203.0.113.1' },
  ];
  const sw = mkDevice('switch', 'SW-LAN', 760, 330);
  const bad = mkDevice('server', 'FAUX-DHCP', 1010, 110);
  setIf(bad, 0, '192.168.10.66', 24);
  bad.gw = '192.168.10.1';
  bad.tcp = '';
  bad.dhcp!.enabled = true;
  bad.dhcp!.pools = [
    dhcpPool({
      name: 'PIEGE',
      start: '192.168.10.100',
      end: '192.168.10.150',
      prefix: 24,
      gw: '192.168.10.66',
      dns: '6.6.6.6',
      lease: 3600,
    }),
  ];
  const ok = mkDevice('server', 'SRV-DHCP', 1010, 330);
  setIf(ok, 0, '192.168.10.2', 24);
  ok.gw = '192.168.10.1';
  ok.tcp = '';
  ok.dhcp!.enabled = true;
  ok.dhcp!.pools = [
    dhcpPool({
      name: 'LAN',
      start: '192.168.10.100',
      end: '192.168.10.150',
      prefix: 24,
      gw: '192.168.10.1',
      dns: '8.8.8.8',
      lease: 300,
    }),
  ];
  const p1 = mkDevice('pc', 'PC-LAN1', 760, 610);
  const p2 = mkDevice('pc', 'PC-LAN2', 1000, 610);
  p1.ifaces[0].dhcp = true;
  p2.ifaces[0].dhcp = true;

  const st: NetworkState = {
    devices: [cloud, fw, sw, bad, ok, p1, p2],
    links: [],
    vlans: defVlans(),
    activeFw: fw.id,
  };
  cable(st, cloud, 0, fw, 0);
  cable(st, fw, 1, sw, 0);
  cable(st, sw, 1, bad, 0);
  cable(st, sw, 2, ok, 0);
  cable(st, sw, 3, p1, 0);
  cable(st, sw, 4, p2, 0);
  return st;
}

function buildLab7(): NetworkState {
  // Lab 7 : VPN Télétravail (WireGuard) : PC-TELE1 (connecté à un routeur/Internet ou FAI) → FW-SIEGE → LAN & DMZ
  const cloud = inetCloud(340, 340);
  // ISP / Remote link on cloud eth1
  cloud.ifaces.push(newIface('eth1', { prefix: 24, zone: 'INTERNET', ip: '198.18.1.1' }));

  const remotePc = mkDevice('pc', 'PC-TELE1', 120, 210);
  setIf(remotePc, 0, '198.18.1.50', 24);
  remotePc.gw = '198.18.1.1';

  const remotePc2 = mkDevice('pc', 'PC-TELE2', 120, 470);
  setIf(remotePc2, 0, '198.18.1.51', 24);
  remotePc2.gw = '198.18.1.1';

  const fw = mkDevice('firewall', 'FW-SIEGE', 630, 340);
  setIf(fw, 0, '203.0.113.2', 30, { zone: 'INTERNET' });
  setIf(fw, 1, '192.168.10.1', 24, { zone: 'LAN' });
  setIf(fw, 2, '172.16.20.1', 24, { zone: 'DMZ' });

  fw.fw!.acl = [
    aclRule({
      name: 'VPN WireGuard → Endpoint Pare-feu',
      sz: 'INTERNET',
      dz: 'FIREWALL',
      proto: 'udp',
      dp: '51820',
      act: 'ALLOW',
    }),
    aclRule({
      name: 'Clients VPN → Serveur interne (HTTPS & SSH)',
      sz: 'VPN',
      dz: 'LAN',
      proto: 'tcp',
      dp: '22,443',
      act: 'ALLOW',
    }),
    aclRule({
      name: 'LAN → Web Internet',
      sz: 'LAN',
      dz: 'INTERNET',
      proto: 'tcp',
      dp: '80,443',
      act: 'ALLOW',
    }),
    implicitRule(),
  ];
  fw.fw!.nat = [
    natRule({
      name: 'Masquerade LAN & VPN → Internet',
      zone: 'INTERNET',
      match: '192.168.0.0/16,10.8.0.0/24',
    }),
  ];
  fw.fw!.routes = [
    { id: uid('rt'), en: true, dest: '0.0.0.0/0', via: '203.0.113.1' },
  ];
  fw.fw!.vpn = newVpnConfig({
    enabled: true,
    protocol: 'wireguard',
    listenZone: 'INTERNET',
    listenPort: 51820,
    tunnelSubnet: '10.8.0.0/24',
    tunnelIp: '10.8.0.1',
    tunnelZone: 'VPN',
    splitTunnel: true,
    pushedSubnets: '192.168.10.0/24, 172.16.20.0/24',
    dns: '192.168.10.10',
    clients: [
      {
        id: uid('vc'),
        name: 'Télétravail – Alice (PC-TELE1)',
        assignedDevId: remotePc.id,
        tunnelIp: '10.8.0.10',
        psk: 'wg-alice-2026',
        en: true,
        connected: false,
      },
      {
        id: uid('vc'),
        name: 'Consultant – Bob (PC-TELE2)',
        assignedDevId: remotePc2.id,
        tunnelIp: '10.8.0.11',
        psk: 'wg-bob-2026',
        en: true,
        connected: false,
      },
    ],
  });

  // Assign VPN client profile to PC-TELE1 (ready to connect!)
  remotePc.vpnClient = newPcVpnClient({
    assigned: true,
    profileName: 'Télétravail Siège (WireGuard)',
    serverIp: '203.0.113.2',
    protocol: 'wireguard',
    port: 51820,
    psk: 'wg-alice-2026',
    tunnelIp: '10.8.0.10',
    splitTunnel: true,
    routes: '192.168.10.0/24, 172.16.20.0/24',
    connected: false,
    fwId: fw.id,
  });

  // PC-TELE2 has profile assigned but not yet connected (for testing/challenges)
  remotePc2.vpnClient = newPcVpnClient({
    assigned: true,
    profileName: 'Accès Consultant',
    serverIp: '203.0.113.2',
    protocol: 'wireguard',
    port: 51820,
    psk: 'wg-bob-2026',
    tunnelIp: '10.8.0.11',
    splitTunnel: true,
    routes: '192.168.10.0/24, 172.16.20.0/24',
    connected: false,
    fwId: fw.id,
  });

  const sw = mkDevice('switch', 'SW-LAN', 870, 480);
  const srvLan = mkDevice('server', 'SRV-INTRANET', 1050, 480);
  setIf(srvLan, 0, '192.168.10.10', 24);
  srvLan.gw = '192.168.10.1';
  srvLan.tcp = '22,80,443';

  const srvDmz = mkDevice('server', 'SRV-APP-DMZ', 890, 140);
  setIf(srvDmz, 0, '172.16.20.10', 24);
  srvDmz.gw = '172.16.20.1';
  srvDmz.tcp = '443,8080';

  // Need a small remote switch to connect both remote PCs to cloud.eth1!
  const swRemote = mkDevice('switch', 'BOX-FAI', 230, 340);

  const st: NetworkState = {
    devices: [cloud, swRemote, remotePc, remotePc2, fw, sw, srvLan, srvDmz],
    links: [],
    vlans: defVlans(),
    activeFw: fw.id,
  };
  cable(st, remotePc, 0, swRemote, 1);
  cable(st, remotePc2, 0, swRemote, 2);
  cable(st, swRemote, 0, cloud, 1);
  cable(st, cloud, 0, fw, 0);
  cable(st, fw, 1, sw, 0);
  cable(st, sw, 1, srvLan, 0);
  cable(st, fw, 2, srvDmz, 0);
  return st;
}

function buildSandbox(): NetworkState {
  const c = inetCloud(160, 330);
  // BUG FIX: original labSandbox forgot c.gw = '203.0.113.2', breaking replies!
  return {
    devices: [c],
    links: [],
    vlans: defVlans(),
    activeFw: null,
  };
}

export const LABS: LabMeta[] = [
  {
    id: 'lab1',
    label: 'Lab 1 – LAN / DMZ / Internet (3 règles)',
    intro:
      'Lab 1 : 3 zones (LAN, DMZ, Internet), règles de base et NAT masquerade. Envoyez un paquet pour observer les décisions du pare-feu.',
    build: buildLab1,
  },
  {
    id: 'lab2',
    label: 'Lab 2 – Entreprise : VLAN, trunk, NAT, DNAT',
    intro:
      'Lab 2 : VLAN 10/20/30 sur un trunk, routage inter-VLAN par sous-interfaces (« router on a stick »), NAT et redirection de port (DNAT).',
    build: () => buildLab2(false),
  },
  {
    id: 'lab3',
    label: 'Lab 3 – Dépannage VLAN (réseau cassé)',
    intro:
      'Lab 3 : même topologie que le Lab 2 mais avec 2 erreurs de configuration VLAN. À vous de les diagnostiquer et de les corriger !',
    build: () => buildLab2(true),
  },
  {
    id: 'lab4',
    label: 'Lab 4 – Défense en profondeur (2 pare-feu)',
    intro:
      'Lab 4 : deux pare-feu en cascade. FW-EXT protège la DMZ face à Internet, FW-INT protège le LAN. Sélectionnez chaque pare-feu pour inspecter ses règles.',
    build: buildLab4,
  },
  {
    id: 'lab5',
    label: 'Lab 5 – DHCP : serveur, réservation, relais',
    intro:
      'Lab 5 : SRV-DHCP (DMZ) distribue les adresses du LAN via le relais DHCP de FW1. Testez « Obtenir (DORA) » sur PC-LAN1 pour découvrir le blocage.',
    build: buildLab5,
  },
  {
    id: 'lab6',
    label: 'Lab 6 – Faux serveur DHCP & DHCP snooping',
    intro:
      'Lab 6 : un faux serveur DHCP (FAUX-DHCP) tente d’imposer une passerelle pirate sur le LAN. Neutralisez-le avec le DHCP snooping sur SW-LAN.',
    build: buildLab6,
  },
  {
    id: 'lab7',
    label: 'Lab 7 – VPN Télétravail (WireGuard) & Zones',
    intro:
      'Lab 7 : les postes distants PC-TELE1 et PC-TELE2 accèdent au siège via un tunnel VPN WireGuard chiffré sur FW-SIEGE. Connectez le client VPN depuis l’inspecteur d’un PC puis testez le trafic interne.',
    build: buildLab7,
  },
  {
    id: 'sandbox',
    label: 'Bac à sable vide',
    intro:
      'Bac à sable : ajoutez des équipements depuis la barre d’outils, câblez-les et construisez votre propre architecture réseau.',
    build: buildSandbox,
  },
];

export function normalizeState(raw: Partial<NetworkState>): NetworkState {
  const s: NetworkState = {
    devices: Array.isArray(raw.devices) ? raw.devices : [],
    links: Array.isArray(raw.links) ? raw.links : [],
    vlans: Array.isArray(raw.vlans) && raw.vlans.length ? raw.vlans : defVlans(),
    activeFw: raw.activeFw ?? null,
  };

  s.devices.forEach((d) => {
    d.ifaces = d.ifaces || [];
    d.aliases = d.aliases || [];
    d.dns = d.dns || '';
    d.gw = d.gw || '';
    d.tcp = d.tcp || '';
    d.udp = d.udp || '';
    d.ifaces.forEach((i) => {
      if (!i.mac) i.mac = genMac();
      i.dhcp = !!i.dhcp;
      i.relay = i.relay || '';
      i.trust = !!i.trust;
      if (!i.dhcp || !i.lease) i.lease = null;
    });
    if (d.type === 'switch') d.snoop = !!d.snoop;
    if (d.type === 'pc') {
      d.vpnClient = newPcVpnClient(d.vpnClient || {});
    }
    if (d.type === 'server' || d.type === 'firewall') {
      d.dhcp = { ...newDhcp(), ...(d.dhcp || {}) };
      d.dhcp.pools = (d.dhcp.pools || []).map((p) => dhcpPool(p));
      d.dhcp.reservations = d.dhcp.reservations || [];
      d.dhcp.leases = d.dhcp.leases || [];
    } else {
      delete d.dhcp;
    }
    if (d.type === 'firewall') {
      const defFw = newFwCfg();
      const rawFw = (d.fw || {}) as Partial<FirewallConfig>;
      d.fw = {
        ...defFw,
        ...rawFw,
        stateful: rawFw.stateful !== undefined ? !!rawFw.stateful : defFw.stateful,
        timeout: Number(rawFw.timeout) > 0 ? Number(rawFw.timeout) : defFw.timeout,
        zones:
          Array.isArray(rawFw.zones) && rawFw.zones.length > 0
            ? rawFw.zones.filter((z): z is string => typeof z === 'string' && z.trim() !== '')
            : [...defFw.zones],
        routes: Array.isArray(rawFw.routes)
          ? rawFw.routes
              .filter((r) => r && typeof r === 'object')
              .map((r) => ({
                id: r.id || uid('rt'),
                en: r.en !== false,
                dest: String(r.dest ?? ''),
                via: String(r.via ?? ''),
                metric: Number.isFinite(Number(r.metric)) ? Number(r.metric) : 1,
                comment: String(r.comment ?? ''),
              }))
          : [],
        conn: Array.isArray(rawFw.conn) ? rawFw.conn : [],
        lastHit: rawFw.lastHit ?? null,
        ips: {
          ...defFw.ips,
          ...(rawFw.ips || {}),
          sigs: { ...defFw.ips.sigs, ...(rawFw.ips?.sigs || {}) },
          hits: rawFw.ips?.hits || {},
        },
        vpn: {
          ...defFw.vpn,
          ...(rawFw.vpn || {}),
          clients: Array.isArray(rawFw.vpn?.clients) ? rawFw.vpn.clients : [],
          s2s: Array.isArray(rawFw.vpn?.s2s) ? rawFw.vpn.s2s : [],
        },
        nat: Array.isArray(rawFw.nat)
          ? rawFw.nat.map((n) => natRule({ ...n, hits: n?.hits ?? 0 }))
          : [],
        acl: [
          ...(Array.isArray(rawFw.acl)
            ? rawFw.acl.filter((r) => r && !r.locked).map((r) => aclRule(r))
            : []),
          implicitRule(),
        ],
      };
      if (!d.fw.zones.includes(d.fw.vpn.tunnelZone || 'VPN')) {
        d.fw.zones.push(d.fw.vpn.tunnelZone || 'VPN');
      }
    }
  });

  const firstFw = s.devices.find((x) => x.type === 'firewall') || null;
  if (!firstFw) {
    s.activeFw = null;
  } else if (
    !s.activeFw ||
    !s.devices.some((x) => x.id === s.activeFw && x.type === 'firewall')
  ) {
    s.activeFw = firstFw.id;
  }

  return s;
}
