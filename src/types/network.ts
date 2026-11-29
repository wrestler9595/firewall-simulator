export type DeviceType = 'pc' | 'server' | 'switch' | 'firewall' | 'cloud';
export type Protocol = 'tcp' | 'udp' | 'icmp';
export type AclProtocol = 'any' | Protocol;
export type AclAction = 'ALLOW' | 'DROP' | 'REJECT';
export type TcpFlagFilter = 'any' | 'established' | 'syn';
export type VpnProtocol = 'wireguard' | 'openvpn' | 'ipsec';

export type ContentType =
  | 'normal'
  | 'sqli'
  | 'xss'
  | 'shellcode'
  | 'malware'
  | 'scan'
  | 'brute';

export interface ContentSignature {
  label: string;
  mal: boolean;
  key?: Exclude<ContentType, 'normal'>;
  sid?: number;
  behavior?: boolean;
  name?: string;
}

export interface DhcpClientLease {
  srv: string;
  srvIp: string;
  t: number;
  total: number;
  pool: string;
  renewed: boolean;
}

export interface NetworkInterface {
  id: string;
  name: string;
  ip: string;
  prefix: number;
  up: boolean;
  zone: string;
  mode: 'access' | 'trunk';
  vlan: number;
  allowed: string;
  parent: string | null;
  tag: number | null;
  mac: string;
  dhcp: boolean;
  relay: string;
  lease: DhcpClientLease | null;
  trust: boolean;
}

export interface CloudAlias {
  ip: string;
  label: string;
  tcp: string;
  udp: string;
  ping: boolean;
}

export interface AclRule {
  id: string;
  en: boolean;
  name: string;
  sz: string;
  dz: string;
  sip: string;
  dip: string;
  proto: AclProtocol;
  sp: string;
  dp: string;
  fl: TcpFlagFilter;
  act: AclAction;
  hits: number;
  locked: boolean;
}

export interface NatRule {
  id: string;
  en: boolean;
  type: 'SNAT' | 'DNAT';
  name: string;
  zone: string;
  match: string;
  proto: AclProtocol;
  dport: string;
  toIp: string;
  toPort: string;
  hits: number;
}

export interface StaticRoute {
  id: string;
  en: boolean;
  dest: string;
  via: string;
  metric?: number;
  comment?: string;
}

export interface ConnTuple {
  src: string;
  sport: number;
  dst: string;
  dport: number;
}

export interface ConntrackEntry {
  id: string;
  proto: Protocol;
  orig: ConnTuple;
  xlat: ConnTuple;
  zin: string;
  zout: string;
  tracked: boolean;
  natted: boolean;
  state: string;
  ttl: number;
}

export interface IpsConfig {
  enabled: boolean;
  decrypt: boolean;
  sigs: Record<string, boolean>;
  hits: Record<string, number>;
}

export interface VpnClientAccount {
  id: string;
  name: string;
  assignedDevId: string | null;
  tunnelIp: string;
  psk: string;
  en: boolean;
  connected: boolean;
}

export interface SiteToSiteTunnel {
  id: string;
  en: boolean;
  name: string;
  peerIp: string;
  localSubnet: string;
  remoteSubnet: string;
  psk: string;
  zone: string;
}

export interface VpnServerConfig {
  enabled: boolean;
  protocol: VpnProtocol;
  listenZone: string;
  listenPort: number;
  tunnelSubnet: string;
  tunnelIp: string;
  tunnelZone: string;
  splitTunnel: boolean;
  pushedSubnets: string;
  dns: string;
  autoNat: boolean;
  clients: VpnClientAccount[];
  s2s: SiteToSiteTunnel[];
}

export interface PcVpnClientConfig {
  assigned: boolean;
  profileName: string;
  serverIp: string;
  protocol: VpnProtocol;
  port: number;
  psk: string;
  tunnelIp: string;
  splitTunnel: boolean;
  routes: string;
  connected: boolean;
  fwId: string | null;
}

export interface FirewallConfig {
  stateful: boolean;
  timeout: number;
  zones: string[];
  acl: AclRule[];
  nat: NatRule[];
  routes: StaticRoute[];
  ips: IpsConfig;
  vpn: VpnServerConfig;
  conn: ConntrackEntry[];
  lastHit?: string | null;
}

export interface DhcpPool {
  id: string;
  en: boolean;
  name: string;
  start: string;
  end: string;
  prefix: number;
  gw: string;
  dns: string;
  lease: number;
  excl: string;
}

export interface DhcpReservation {
  id: string;
  mac: string;
  ip: string;
  name: string;
}

export interface DhcpServerLease {
  ip: string;
  mac: string;
  host: string;
  t: number;
  total: number;
  pool: string;
}

export interface DhcpConfig {
  enabled: boolean;
  pools: DhcpPool[];
  reservations: DhcpReservation[];
  leases: DhcpServerLease[];
}

export interface Device {
  id: string;
  type: DeviceType;
  name: string;
  x: number;
  y: number;
  ifaces: NetworkInterface[];
  gw: string;
  dns: string;
  tcp: string;
  udp: string;
  ping: boolean;
  aliases: CloudAlias[];
  snoop?: boolean;
  fw?: FirewallConfig;
  dhcp?: DhcpConfig;
  vpnClient?: PcVpnClientConfig;
}

export interface LinkEndpoint {
  dev: string;
  iface: string;
}

export interface NetworkLink {
  id: string;
  a: LinkEndpoint;
  b: LinkEndpoint;
}

export interface Vlan {
  id: number;
  name: string;
}

export interface NetworkState {
  devices: Device[];
  links: NetworkLink[];
  vlans: Vlan[];
  activeFw: string | null;
}

export interface Packet {
  src: string;
  dst: string;
  proto: Protocol;
  sport: number;
  dport: number;
  flags: string;
  content: ContentType;
  ttl: number;
  isReply: boolean;
  auto: boolean;
  dhcp?: { type: string; giaddr: string };
  vpnTunnel?: {
    protocol: VpnProtocol;
    outerSrc: string;
    outerDst: string;
    outerPort: number;
    innerSrc: string;
    innerDst: string;
    clientDevId: string;
    fwId: string;
  };
  s2sTunnel?: {
    fromFwId: string;
    toFwId: string;
    tunnelName: string;
  };
}

export interface SimResult {
  delivered: boolean;
  replied?: boolean | null;
  refused?: boolean;
  final?: boolean;
  dhcpRx?: boolean;
  reason?: string;
  at?: string;
  reasonBack?: string;
  atBack?: string;
  ips?: boolean;
  rule?: number;
  hops?: string[];
}

export interface DhcpResult {
  ok: boolean;
  ip: string | null;
  reason: string;
  server?: string;
  gw?: string;
}

export interface VpnConnectResult {
  ok: boolean;
  tunnelIp?: string;
  reason: string;
}

export type ExplainKind =
  | 'ok'
  | 'drop'
  | 'ips'
  | 'nat'
  | 'info'
  | 'l2'
  | 'warn'
  | 'done'
  | 'state'
  | 'vpn';

export interface ExplainEntry {
  id: string;
  kind: ExplainKind;
  title: string;
  body: string;
}

export type SyslogKind = 'allow' | 'drop' | 'ips' | 'nat' | 'info' | 'warn' | 'vpn';

export interface SyslogEntry {
  id: string;
  ts: string;
  kind: SyslogKind;
  host: string;
  msg: string;
}

export interface SimStats {
  sent: number;
  ok: number;
  blocked: number;
  ips: number;
}

export interface ChallengeCheck {
  label: string;
  run: () => Promise<boolean>;
}

export interface Challenge {
  id: string;
  lab: string;
  title: string;
  goal: string;
  hint: string;
  checks: ChallengeCheck[];
}

export interface TrafficFormState {
  dev: string | null;
  srcIp: string;
  dst: string;
  proto: Protocol;
  dport: string;
  flags: string;
  content: ContentType;
  auto: boolean;
}

export type ConfigTab = 'acl' | 'nat' | 'routes' | 'vpn' | 'ips' | 'zones' | 'dhcp';

export type Selection =
  | { kind: 'dev'; id: string }
  | { kind: 'link'; id: string }
  | null;

export interface SavedProject {
  id: string;
  name: string;
  savedAt: string;
  selectedLab: string;
  state: NetworkState;
  syslogs?: SyslogEntry[];
  stats?: SimStats;
}

export interface ProjectExportBundle {
  format: 'netsim-project';
  version: 2;
  name: string;
  exportedAt: string;
  selectedLab: string;
  state: NetworkState;
  syslogs?: SyslogEntry[];
  stats?: SimStats;
}

declare global {
  interface Window {
    electronAPI?: {
      platform: string;
      saveJson: (jsonText: string) => Promise<{ saved: boolean; filePath?: string }>;
      openJson: () => Promise<{ canceled: boolean; content?: string }>;
      saveBinary?: (opts: {
        defaultPath: string;
        filters: { name: string; extensions: string[] }[];
        base64: string;
      }) => Promise<{ saved: boolean; filePath?: string }>;
    };
  }
}

