import React from 'react';
import {
  Activity,
  Flame,
  Globe,
  KeyRound,
  Lock,
  Route,
  Send,
  ShieldAlert,
  Terminal,
  Wifi,
  Zap,
} from 'lucide-react';
import type {
  ContentType,
  Device,
  NetworkState,
  Protocol,
  TrafficFormState,
} from '../types/network';
import { CONTENT, validIp } from '../engine/ip';
import { devById, hostIps } from '../engine/simulator';

export type QuickScenarioId =
  | 'web'
  | 'ssh'
  | 'sqli'
  | 'ping'
  | 'dns'
  | 'lan2dmz'
  | 'scan'
  | 'dhcp'
  | 'unsol'
  | 'vpn';

interface TrafficGeneratorProps {
  state: NetworkState;
  form: TrafficFormState;
  onFormChange: (patch: Partial<TrafficFormState>) => void;
  onSend: () => void;
  onTraceroute?: () => void;
  onScenario: (id: QuickScenarioId) => void;
  simBusy: boolean;
}

const QUICK_SCENARIOS: {
  id: QuickScenarioId;
  label: string;
  title: string;
  icon: React.ReactNode;
  accent?: string;
}[] = [
  {
    id: 'web',
    label: 'LAN → Web',
    title: 'PC-LAN1 consulte un site HTTPS (443) sur Internet',
    icon: <Globe className="h-3.5 w-3.5 text-sky-500" />,
  },
  {
    id: 'vpn',
    label: 'VPN Bureau',
    title: 'Connecte le VPN de PC-TELE1 (si configuré) et accède à l’Intranet (192.168.10.10:443)',
    icon: <Lock className="h-3.5 w-3.5 text-violet-500" />,
    accent: 'border-violet-500/35 text-violet-700 dark:text-violet-300',
  },
  {
    id: 'ssh',
    label: 'Hacker → SSH',
    title: 'Internet tente un accès SSH (22) vers la DMZ',
    icon: <Terminal className="h-3.5 w-3.5 text-rose-500" />,
  },
  {
    id: 'sqli',
    label: 'Attaque SQLi',
    title: 'Injection SQL sur le serveur web de la DMZ (test IPS)',
    icon: <ShieldAlert className="h-3.5 w-3.5 text-orange-500" />,
  },
  {
    id: 'ping',
    label: 'Ping GW',
    title: 'Requête ICMP Echo vers la passerelle du premier PC',
    icon: <Activity className="h-3.5 w-3.5 text-emerald-500" />,
  },
  {
    id: 'dns',
    label: 'LAN → DNS',
    title: 'Requête UDP/53 vers 8.8.8.8',
    icon: <Wifi className="h-3.5 w-3.5 text-cyan-500" />,
  },
  {
    id: 'lan2dmz',
    label: 'LAN → DMZ',
    title: 'Un poste du LAN contacte le serveur DMZ en HTTP (80)',
    icon: <Zap className="h-3.5 w-3.5 text-amber-500" />,
  },
  {
    id: 'scan',
    label: 'Scan Nmap',
    title: 'Scan de ports depuis Internet',
    icon: <Flame className="h-3.5 w-3.5 text-rose-500" />,
  },
  {
    id: 'dhcp',
    label: 'DHCP DORA',
    title: 'Lance une négociation DHCP sur le premier PC configuré en DHCP',
    icon: <KeyRound className="h-3.5 w-3.5 text-teal-500" />,
  },
  {
    id: 'unsol',
    label: 'ACK forgé',
    title: 'Hacker envoie un paquet TCP ACK non sollicité vers le LAN',
    icon: <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />,
  },
];

const PORT_PRESETS = [
  { port: '80', label: '80 (HTTP)' },
  { port: '443', label: '443 (HTTPS)' },
  { port: '22', label: '22 (SSH)' },
  { port: '53', label: '53 (DNS)' },
  { port: '25', label: '25 (SMTP)' },
  { port: '3389', label: '3389 (RDP)' },
  { port: '51820', label: '51820 (WireGuard)' },
  { port: '1194', label: '1194 (OpenVPN)' },
];

export const TrafficGenerator: React.FC<TrafficGeneratorProps> = ({
  state,
  form,
  onFormChange,
  onSend,
  onTraceroute,
  onScenario,
  simBusy,
}) => {
  const senders = state.devices.filter((d) => d.type !== 'switch');
  const srcDev: Device | undefined = devById(state, form.dev) || senders[0];
  const srcIps = srcDev ? hostIps(srcDev) : [];

  const allDestinations: { ip: string; label: string }[] = [];
  state.devices.forEach((d) => {
    hostIps(d).forEach((x) => {
      allDestinations.push({
        ip: x.ip,
        label: `${d.name} (${x.label}) — ${x.ip}`,
      });
    });
    if (d.type === 'pc' && d.vpnClient?.connected && validIp(d.vpnClient.tunnelIp)) {
      allDestinations.push({
        ip: d.vpnClient.tunnelIp,
        label: `${d.name} (tun0 VPN) — ${d.vpnClient.tunnelIp}`,
      });
    }
  });

  const srcHasVpn = srcDev?.type === 'pc' && srcDev.vpnClient?.connected;

  return (
    <aside className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
      {/* Quick Scenarios */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-display text-xs font-bold tracking-wider text-slate-500 uppercase dark:text-slate-400">
            Scénarios rapides
          </h2>
          {simBusy && (
            <span className="font-mono text-[11px] font-medium text-sky-600 dark:text-sky-400">
              En cours…
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {QUICK_SCENARIOS.map((sc) => (
            <button
              key={sc.id}
              type="button"
              title={sc.title}
              onClick={() => onScenario(sc.id)}
              className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left text-[11px] font-medium transition-colors hover:bg-slate-100 dark:hover:bg-slate-800/80 ${
                sc.accent ||
                'border-slate-200 bg-slate-50/70 text-slate-700 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-200'
              }`}
            >
              <span className="shrink-0">{sc.icon}</span>
              <span className="truncate">{sc.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="border-t border-slate-200 dark:border-slate-800" />

      {/* Custom Packet Builder */}
      <form
        className="space-y-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          onSend();
        }}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xs font-bold tracking-wider text-slate-500 uppercase dark:text-slate-400">
            Générateur de trafic
          </h2>
          {srcHasVpn && (
            <span className="inline-flex items-center gap-1 rounded bg-violet-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-violet-600 dark:text-violet-300">
              <Lock className="h-2.5 w-2.5" />
              VPN {srcDev?.vpnClient?.tunnelIp}
            </span>
          )}
        </div>

        {/* Source Device */}
        <div>
          <label
            htmlFor="t-src"
            className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
          >
            Équipement source
          </label>
          <select
            id="t-src"
            value={srcDev?.id || ''}
            onChange={(e) => {
              const nextDev = devById(state, e.target.value);
              const nextIps = nextDev ? hostIps(nextDev) : [];
              onFormChange({
                dev: e.target.value,
                srcIp: nextIps[0]?.ip || '',
              });
            }}
            className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          >
            {senders.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.type})
              </option>
            ))}
          </select>
        </div>

        {/* Source IP (if device has multiple IPs e.g. Internet cloud) */}
        {srcIps.length > 1 && (
          <div>
            <label
              htmlFor="t-src-ip"
              className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
            >
              IP source
            </label>
            <select
              id="t-src-ip"
              value={form.srcIp || srcIps[0]?.ip || ''}
              onChange={(e) => onFormChange({ srcIp: e.target.value })}
              className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              {srcIps.map((x) => (
                <option key={x.ip} value={x.ip}>
                  {x.label} ({x.ip})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Destination IP + Dropdown */}
        <div>
          <label
            htmlFor="t-dst"
            className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
          >
            IP de destination
          </label>
          <select
            aria-label="Choisir une destination connue"
            value={
              allDestinations.some((x) => x.ip === form.dst) ? form.dst : '__custom__'
            }
            onChange={(e) => {
              if (e.target.value !== '__custom__') {
                onFormChange({ dst: e.target.value });
              }
            }}
            className="mb-1.5 h-8 w-full rounded-md border border-slate-300 bg-slate-50 px-2 text-xs text-slate-800 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            {allDestinations.map((d, idx) => (
              <option key={`${d.ip}-${idx}`} value={d.ip}>
                {d.label}
              </option>
            ))}
            <option value="__custom__">— IP personnalisée —</option>
          </select>
          <input
            id="t-dst"
            type="text"
            value={form.dst}
            onChange={(e) => onFormChange({ dst: e.target.value })}
            placeholder="ex: 93.184.216.34"
            className={`h-8 w-full rounded-md border bg-white px-2 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:bg-slate-900 dark:text-slate-100 ${
              form.dst && !validIp(form.dst)
                ? 'border-rose-500'
                : 'border-slate-300 dark:border-slate-700'
            }`}
          />
        </div>

        {/* Protocol + Port */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label
              htmlFor="t-proto"
              className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
            >
              Protocole
            </label>
            <select
              id="t-proto"
              value={form.proto}
              onChange={(e) => onFormChange({ proto: e.target.value as Protocol })}
              className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="tcp">TCP</option>
              <option value="udp">UDP</option>
              <option value="icmp">ICMP (Ping)</option>
            </select>
          </div>
          <div>
            <label
              htmlFor="t-dport"
              className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
            >
              Port dst
            </label>
            <input
              id="t-dport"
              type="number"
              min={1}
              max={65535}
              disabled={form.proto === 'icmp'}
              value={form.proto === 'icmp' ? '' : form.dport}
              onChange={(e) => onFormChange({ dport: e.target.value })}
              placeholder={form.proto === 'icmp' ? '—' : '443'}
              className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none disabled:opacity-45 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        {/* Port preset chips */}
        {form.proto !== 'icmp' && (
          <div className="flex flex-wrap gap-1">
            {PORT_PRESETS.slice(0, 6).map((p) => (
              <button
                key={p.port}
                type="button"
                onClick={() => onFormChange({ dport: p.port })}
                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                  form.dport === p.port
                    ? 'border-sky-500 bg-sky-500/15 font-semibold text-sky-700 dark:text-sky-300'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
                }`}
              >
                {p.port}
              </button>
            ))}
          </div>
        )}

        {/* TCP Flags */}
        {form.proto === 'tcp' && (
          <div>
            <label
              htmlFor="t-flags"
              className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
            >
              Flags TCP
            </label>
            <select
              id="t-flags"
              value={form.flags}
              onChange={(e) => onFormChange({ flags: e.target.value })}
              className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="SYN">SYN (nouvelle connexion)</option>
              <option value="ACK">ACK (session existante)</option>
              <option value="SYN,ACK">SYN,ACK</option>
              <option value="FIN">FIN</option>
              <option value="RST">RST</option>
            </select>
          </div>
        )}

        {/* Payload Content */}
        <div>
          <label
            htmlFor="t-content"
            className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400"
          >
            Contenu (pour test IPS)
          </label>
          <select
            id="t-content"
            value={form.content}
            onChange={(e) => onFormChange({ content: e.target.value as ContentType })}
            className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          >
            {(Object.keys(CONTENT) as ContentType[]).map((k) => (
              <option key={k} value={k}>
                {CONTENT[k].label}
              </option>
            ))}
          </select>
        </div>

        {/* Auto Reply */}
        <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-xs text-slate-600 dark:text-slate-300">
          <input
            type="checkbox"
            checked={form.auto}
            onChange={(e) => onFormChange({ auto: e.target.checked })}
          />
          Simuler la réponse automatique (aller-retour)
        </label>

        {/* Submit & Traceroute */}
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={simBusy}
            aria-label="Envoyer le paquet"
            className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-sky-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-sky-700 focus:outline-none disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5 shrink-0" />
            Envoyer
          </button>
          {onTraceroute && (
            <button
              type="button"
              disabled={simBusy}
              onClick={onTraceroute}
              title="Tracer le chemin saut par saut jusqu'à la destination"
              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Route className="h-3.5 w-3.5 shrink-0 text-sky-500" />
              Traceroute
            </button>
          )}
        </div>
      </form>
    </aside>
  );
};
