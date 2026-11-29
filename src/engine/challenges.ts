import type {
  Challenge,
  DhcpResult,
  NetworkState,
  Protocol,
  SimResult,
} from '../types/network';
import { curFwOf, devByName, ifaceById, NetworkSimulator, wipeConn } from './simulator';

const okRT = (r: SimResult | undefined) => !!(r && r.delivered && r.replied);
const blocked = (r: SimResult | undefined) => !!(r && !r.delivered);
const okDhcp = (r: DhcpResult | undefined) => !!(r && r.ok);

export interface ProbeHelpers {
  probe: (opts: {
    from: string;
    srcIp?: string;
    dst: string;
    proto?: Protocol;
    dport?: number;
    content?: 'normal' | 'sqli' | 'xss' | 'shellcode' | 'malware' | 'scan' | 'brute';
  }) => Promise<SimResult>;
  dhcpProbe: (from: string, ifName?: string) => Promise<DhcpResult>;
  vpnProbe: (pcName: string) => Promise<{ ok: boolean; tunnelIp?: string; reason: string }>;
  getState: () => NetworkState;
}

export function createHeadlessProbe(getState: () => NetworkState): ProbeHelpers {
  const cloneAndRun = async <T,>(fn: (sim: NetworkSimulator, st: NetworkState) => Promise<T>): Promise<T> => {
    const raw = getState();
    // Deep clone without mutating live UI state during challenge checks!
    const clone: NetworkState = JSON.parse(JSON.stringify(raw));
    wipeConn(clone);
    const sim = new NetworkSimulator(clone);
    sim.dry = true;
    return await fn(sim, clone);
  };

  return {
    getState,
    probe: (o) =>
      cloneAndRun(async (sim, st) => {
        const d = devByName(st, o.from);
        if (!d) throw new Error(`équipement « ${o.from} » introuvable`);
        return sim.runPacket({
          devId: d.id,
          srcIp: o.srcIp || null,
          dst: o.dst,
          proto: o.proto || 'tcp',
          dport: o.dport || 0,
          content: o.content || 'normal',
        });
      }),
    dhcpProbe: (from, ifName) =>
      cloneAndRun(async (sim, st) => {
        const d = devByName(st, from);
        if (!d) throw new Error(`équipement « ${from} » introuvable`);
        const ci = ifName
          ? d.ifaces.find((i) => i.name === ifName)
          : d.ifaces.find((i) => i.dhcp) || d.ifaces[0];
        if (!ci) throw new Error('aucune interface');
        return sim.runDhcp({
          devId: d.id,
          ifId: ci.id,
          mode: 'obtain',
          commit: false,
        });
      }),
    vpnProbe: (pcName) =>
      cloneAndRun(async (sim, st) => {
        const d = devByName(st, pcName);
        if (!d) throw new Error(`équipement « ${pcName} » introuvable`);
        return sim.connectVpnClient(d.id);
      }),
  };
}

export function buildChallenges(h: ProbeHelpers): Challenge[] {
  return [
    {
      id: 'c1',
      lab: 'lab1',
      title: '1. Le DNS ne répond plus',
      goal: 'Les postes du LAN doivent pouvoir interroger le DNS public 8.8.8.8 (UDP/53) sans ouvrir plus que nécessaire.',
      hint: "Onglet ACL → ajoutez : LAN → INTERNET, proto udp, port dst 53, ALLOW (avant la règle implicite).",
      checks: [
        {
          label: 'PC-LAN1 → 8.8.8.8 UDP/53 : aller-retour OK',
          run: async () =>
            okRT(await h.probe({ from: 'PC-LAN1', dst: '8.8.8.8', proto: 'udp', dport: 53 })),
        },
        {
          label: 'PC-LAN1 → 93.184.216.34 TCP/25 (SMTP) toujours bloqué',
          run: async () =>
            blocked(await h.probe({ from: 'PC-LAN1', dst: '93.184.216.34', proto: 'tcp', dport: 25 })),
        },
      ],
    },
    {
      id: 'c2',
      lab: 'lab1',
      title: '2. Publier le site web de la DMZ',
      goal: "Internet doit pouvoir joindre le site web de la DMZ (80/443) mais PAS le SSH. L'IPS doit bloquer les injections SQL.",
      hint: "ACL : INTERNET → DMZ tcp 80,443 ALLOW placée avant l'implicite. Activez l'IPS.",
      checks: [
        {
          label: 'Hacker → 198.51.100.10:80 normal : OK',
          run: async () =>
            okRT(
              await h.probe({
                from: 'Internet',
                srcIp: '185.220.101.5',
                dst: '198.51.100.10',
                dport: 80,
              })
            ),
        },
        {
          label: 'Hacker → 198.51.100.10:22 : bloqué',
          run: async () =>
            blocked(
              await h.probe({
                from: 'Internet',
                srcIp: '185.220.101.5',
                dst: '198.51.100.10',
                dport: 22,
              })
            ),
        },
        {
          label: "Hacker → :80 avec injection SQL : bloquée par l'IPS",
          run: async () => {
            const r = await h.probe({
              from: 'Internet',
              srcIp: '185.220.101.5',
              dst: '198.51.100.10',
              dport: 80,
              content: 'sqli',
            });
            return blocked(r) && !!r.ips;
          },
        },
      ],
    },
    {
      id: 'c3',
      lab: 'lab1',
      title: '3. Stateless, mais ça doit marcher',
      goal: "Passez en mode STATELESS. La navigation web du LAN doit continuer à fonctionner (aller ET retour) sans autoriser Internet à ouvrir des connexions vers le LAN.",
      hint: "En stateless, ajoutez une règle retour : INTERNET → LAN, tcp, port src 80,443, flags « established », ALLOW.",
      checks: [
        {
          label: 'Le pare-feu est en mode STATELESS',
          run: async () => {
            const f = curFwOf(h.getState());
            return !!f && !f.fw?.stateful;
          },
        },
        {
          label: 'PC-LAN1 → 93.184.216.34:443 : aller-retour OK',
          run: async () =>
            okRT(await h.probe({ from: 'PC-LAN1', dst: '93.184.216.34', dport: 443 })),
        },
        {
          label: 'Hacker → DMZ:22 toujours bloqué',
          run: async () =>
            blocked(
              await h.probe({
                from: 'Internet',
                srcIp: '185.220.101.5',
                dst: '198.51.100.10',
                dport: 22,
              })
            ),
        },
      ],
    },
    {
      id: 'c4',
      lab: 'lab1',
      title: "4. L'attaque cachée dans le HTTPS",
      goal: "Publiez le HTTPS de la DMZ (443), activez l'IPS, et faites en sorte qu'une injection SQL dans une session TLS soit détectée.",
      hint: "ACL INTERNET → DMZ tcp 443 ALLOW ; IPS actif ; activez le déchiffrement TLS.",
      checks: [
        {
          label: 'Hacker → :443 normal : OK',
          run: async () =>
            okRT(
              await h.probe({
                from: 'Internet',
                srcIp: '185.220.101.5',
                dst: '198.51.100.10',
                dport: 443,
              })
            ),
        },
        {
          label: "Hacker → :443 avec SQLi : bloquée par l'IPS",
          run: async () => {
            const r = await h.probe({
              from: 'Internet',
              srcIp: '185.220.101.5',
              dst: '198.51.100.10',
              dport: 443,
              content: 'sqli',
            });
            return blocked(r) && !!r.ips;
          },
        },
      ],
    },
    {
      id: 'c5',
      lab: 'lab3',
      title: '5. Dépanner les VLAN',
      goal: "Deux erreurs de configuration empêchent PC-COMPTA2 d'atteindre l'ERP (10.10.20.10:443). Corrigez-les sans casser l'isolation des invités.",
      hint: "Vérifiez le VLAN du port de PC-COMPTA2 sur SW-CORE et les VLAN autorisés sur le trunk.",
      checks: [
        {
          label: 'PC-COMPTA1 → ping 10.10.10.1 (passerelle) OK',
          run: async () =>
            okRT(await h.probe({ from: 'PC-COMPTA1', dst: '10.10.10.1', proto: 'icmp' })),
        },
        {
          label: 'PC-COMPTA2 → 10.10.20.10:443 : OK',
          run: async () => okRT(await h.probe({ from: 'PC-COMPTA2', dst: '10.10.20.10', dport: 443 })),
        },
        {
          label: 'PC-INVITE → 10.10.20.10:443 : bloqué (isolation)',
          run: async () =>
            blocked(await h.probe({ from: 'PC-INVITE', dst: '10.10.20.10', dport: 443 })),
        },
      ],
    },
    {
      id: 'c6',
      lab: 'lab4',
      title: '6. Défense en profondeur : administrer la DMZ',
      goal: "Depuis le LAN, l'administrateur doit pouvoir se connecter en SSH (22) au serveur de la DMZ en traversant DEUX pare-feu.",
      hint: 'FW-INT : LAN → EXTERNE tcp 22 ALLOW ; FW-EXT : TRANSIT → DMZ tcp 22 ALLOW.',
      checks: [
        {
          label: 'PC-LAN1 → 172.16.0.10:22 : aller-retour OK',
          run: async () => okRT(await h.probe({ from: 'PC-LAN1', dst: '172.16.0.10', dport: 22 })),
        },
        {
          label: 'Hacker → 172.16.0.10:22 : bloqué',
          run: async () =>
            blocked(
              await h.probe({
                from: 'Internet',
                srcIp: '185.220.101.5',
                dst: '172.16.0.10',
                dport: 22,
              })
            ),
        },
        {
          label: 'Hacker → 192.168.50.11 : bloqué (LAN invisible)',
          run: async () =>
            blocked(
              await h.probe({
                from: 'Internet',
                srcIp: '185.220.101.5',
                dst: '192.168.50.11',
                dport: 443,
              })
            ),
        },
        {
          label: 'PC-LAN1 → site web 443 : toujours OK',
          run: async () => okRT(await h.probe({ from: 'PC-LAN1', dst: '93.184.216.34', dport: 443 })),
        },
      ],
    },
    {
      id: 'c7',
      lab: 'lab5',
      title: '7. Le DHCP derrière un relais',
      goal: "Les PC du LAN doivent obtenir leur adresse auprès de SRV-DHCP (DMZ) via le relais de FW1, sans ouvrir DHCP à Internet.",
      hint: 'Ajoutez dans l’ACL de FW1 : DMZ → FIREWALL, udp, port dst 67, ALLOW.',
      checks: [
        {
          label: 'PC-LAN1 obtient une adresse DHCP (DORA complet)',
          run: async () => okDhcp(await h.dhcpProbe('PC-LAN1')),
        },
        {
          label: 'PC-LAN2 reçoit sa réservation 192.168.10.50',
          run: async () => {
            const r = await h.dhcpProbe('PC-LAN2');
            return okDhcp(r) && r.ip === '192.168.10.50';
          },
        },
        {
          label: "PC-LAN1 ne reçoit jamais l'IP fixe de PC-LAN3 (.120)",
          run: async () => {
            const r = await h.dhcpProbe('PC-LAN1');
            return okDhcp(r) && r.ip !== '192.168.10.120';
          },
        },
        {
          label: 'Internet → SRV-DHCP udp/67 : bloqué',
          run: async () =>
            blocked(
              await h.probe({
                from: 'Internet',
                srcIp: '185.220.101.5',
                dst: '198.51.100.10',
                proto: 'udp',
                dport: 67,
              })
            ),
        },
      ],
    },
    {
      id: 'c8',
      lab: 'lab6',
      title: '8. Neutraliser le faux serveur DHCP',
      goal: "Sans débrancher FAUX-DHCP, faites en sorte que les PC n'obtiennent leur adresse qu'auprès de SRV-DHCP.",
      hint: 'Activez DHCP snooping sur SW-LAN et marquez uniquement le port de SRV-DHCP comme « fiable ».',
      checks: [
        {
          label: 'PC-LAN1 obtient une adresse auprès de SRV-DHCP',
          run: async () => {
            const r = await h.dhcpProbe('PC-LAN1');
            return okDhcp(r) && r.server === 'SRV-DHCP';
          },
        },
        {
          label: 'La passerelle reçue est la bonne (192.168.10.1)',
          run: async () => {
            const r = await h.dhcpProbe('PC-LAN2');
            return okDhcp(r) && r.gw === '192.168.10.1';
          },
        },
        {
          label: 'FAUX-DHCP reste branché et neutralisé par le snooping',
          run: async () => {
            const st = h.getState();
            const f = devByName(st, 'FAUX-DHCP');
            const sw = devByName(st, 'SW-LAN');
            if (!f || !sw || !f.dhcp?.enabled || !sw.snoop) return false;
            const l = st.links.find((x) => x.a.dev === f.id || x.b.dev === f.id);
            if (!l) return false;
            const e = l.a.dev === sw.id ? l.a : l.b;
            const p = e.dev === sw.id ? ifaceById(sw, e.iface) : undefined;
            return !!p && !p.trust;
          },
        },
      ],
    },
    {
      id: 'c9',
      lab: 'lab7',
      title: '9. Accès VPN Télétravail vers la DMZ',
      goal: "Connectez PC-TELE1 au VPN WireGuard sur FW-SIEGE et autorisez les clients VPN à joindre le serveur applicatif DMZ (172.16.20.10:443) sans ouvrir ce port à Internet.",
      hint: "1) Cliquez sur PC-TELE1 → Connecter le VPN. 2) Dans l'ACL de FW-SIEGE, ajoutez une règle VPN → DMZ, tcp, port 443, ALLOW.",
      checks: [
        {
          label: 'PC-TELE1 est connecté au VPN (tun0 actif)',
          run: async () => {
            const pc = devByName(h.getState(), 'PC-TELE1');
            return !!pc?.vpnClient?.connected;
          },
        },
        {
          label: 'PC-TELE1 → SRV-APP-DMZ (172.16.20.10:443) via VPN : OK',
          run: async () =>
            okRT(await h.probe({ from: 'PC-TELE1', dst: '172.16.20.10', dport: 443 })),
        },
        {
          label: 'Hacker (sans VPN) → 172.16.20.10:443 : toujours bloqué',
          run: async () =>
            blocked(
              await h.probe({
                from: 'Internet',
                srcIp: '185.220.101.5',
                dst: '172.16.20.10',
                dport: 443,
              })
            ),
        },
      ],
    },
  ];
}
