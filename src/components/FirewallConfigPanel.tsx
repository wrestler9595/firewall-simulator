import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  Lock,
  Plus,
  Route,
  Search,
  Shield,
  ShieldAlert,
  Terminal,
  Trash2,
} from 'lucide-react';
import type {
  AclAction,
  AclProtocol,
  ConfigTab,
  Device,
  NetworkState,
  TcpFlagFilter,
  VpnProtocol,
} from '../types/network';
import {
  CONTENT,
  uid,
  validCidr,
  validIp,
  validMac,
  validPortSpec,
} from '../engine/ip';
import {
  aclRule,
  dhcpPool,
  natRule,
  newPcVpnClient,
  VPN_PROTO_INFO,
} from '../engine/labs';
import {
  computeConnectedNetworks,
  diagnoseStaticRoute,
  fwListenIpForVpn,
  fwRoute,
} from '../engine/simulator';

interface FirewallConfigPanelProps {
  state: NetworkState;
  activeFw: Device | null;
  tab: ConfigTab;
  onTabChange: (t: ConfigTab) => void;
  onMutate: (fn: (draft: NetworkState) => void) => void;
  onOpenCli: () => void;
  onToast: (msg: string, kind?: 'ok' | 'err' | 'info') => void;
  onConnectVpn?: (pcId: string) => void;
  onDisconnectVpn?: (pcId: string) => void;
}

export const FirewallConfigPanel: React.FC<FirewallConfigPanelProps> = ({
  state,
  activeFw,
  tab,
  onTabChange,
  onMutate,
  onOpenCli,
  onToast,
  onConnectVpn,
  onDisconnectVpn,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [aclSearch, setAclSearch] = useState('');
  const [newZoneName, setNewZoneName] = useState('');
  const [routeProbeIp, setRouteProbeIp] = useState('8.8.8.8');

  const firewalls = state.devices.filter((d) => d.type === 'firewall');
  const pcs = state.devices.filter((d) => d.type === 'pc');

  if (!activeFw || !activeFw.fw) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex items-center justify-between">
          <span className="text-sm text-slate-500 dark:text-slate-400">
            Aucun pare-feu dans la topologie. Ajoutez un pare-feu depuis la barre d’outils du schéma.
          </span>
        </div>
      </section>
    );
  }

  const cfg = activeFw.fw;
  const routes = Array.isArray(cfg.routes) ? cfg.routes : [];
  const vpn = cfg.vpn;
  const connectedNets = computeConnectedNetworks(activeFw);
  const routeProbeResult = validIp(routeProbeIp) ? fwRoute(activeFw, routeProbeIp) : null;

  const tabs: { id: ConfigTab; label: string }[] = [
    { id: 'acl', label: `ACL (${cfg.acl.length})` },
    { id: 'nat', label: `NAT (${cfg.nat.length})` },
    { id: 'routes', label: `Routage (${routes.length})` },
    { id: 'vpn', label: `VPN ${vpn.enabled ? '· Actif' : ''}` },
    { id: 'ips', label: `IPS ${cfg.ips.enabled ? '· Actif' : ''}` },
    { id: 'zones', label: 'Zones & Interfaces' },
    { id: 'dhcp', label: 'DHCP' },
  ];

  const inputCls =
    'h-7 w-full min-w-0 rounded border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:border-sky-500 focus:outline-none disabled:opacity-45 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

  const hasVpnAcl = cfg.acl.some(
    (r) =>
      r.en &&
      r.act === 'ALLOW' &&
      (r.sz === 'ANY' || r.sz === vpn.listenZone) &&
      (r.dz === 'ANY' || r.dz === 'FIREWALL') &&
      (r.proto === 'any' || r.proto === 'udp') &&
      (r.dp === 'any' || r.dp.includes(String(vpn.listenPort)))
  );

  return (
    <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
      {/* Control Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-orange-500" />
            <label
              htmlFor="active-fw-sel"
              className="text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              Pare-feu actif
            </label>
            <select
              id="active-fw-sel"
              value={activeFw.id}
              onChange={(e) =>
                onMutate((d) => {
                  d.activeFw = e.target.value;
                })
              }
              className="h-7 rounded-md border border-slate-300 bg-slate-50 px-2 text-xs font-semibold text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              {firewalls.map((fw) => (
                <option key={fw.id} value={fw.id}>
                  {fw.name}
                </option>
              ))}
            </select>
          </div>

          {/* Stateful Toggle */}
          <div className="flex items-center gap-2 text-xs">
            <span
              className={
                !cfg.stateful
                  ? 'font-semibold text-amber-600 dark:text-amber-300'
                  : 'text-slate-400'
              }
            >
              Stateless
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={cfg.stateful}
              aria-label="Basculer Stateful / Stateless"
              onClick={() =>
                onMutate((d) => {
                  const f = d.devices.find((x) => x.id === activeFw.id);
                  if (f?.fw) {
                    f.fw.stateful = !f.fw.stateful;
                    f.fw.conn = [];
                  }
                })
              }
              className={`relative h-5 w-9 rounded-full transition-colors ${
                cfg.stateful ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-700'
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                  cfg.stateful ? 'translate-x-4' : ''
                }`}
              />
            </button>
            <span
              className={
                cfg.stateful
                  ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-400'
              }
            >
              Stateful
            </span>
          </div>

          {/* IPS Toggle */}
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              role="switch"
              aria-checked={cfg.ips.enabled}
              aria-label="Activer / désactiver IPS"
              onClick={() =>
                onMutate((d) => {
                  const f = d.devices.find((x) => x.id === activeFw.id);
                  if (f?.fw) f.fw.ips.enabled = !f.fw.ips.enabled;
                })
              }
              className={`relative h-5 w-9 rounded-full transition-colors ${
                cfg.ips.enabled ? 'bg-orange-500' : 'bg-slate-400 dark:bg-slate-700'
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                  cfg.ips.enabled ? 'translate-x-4' : ''
                }`}
              />
            </button>
            <span
              className={
                cfg.ips.enabled
                  ? 'font-semibold text-orange-600 dark:text-orange-400'
                  : 'text-slate-500 dark:text-slate-400'
              }
            >
              IPS {cfg.ips.enabled ? 'actif' : 'inactif'}
            </span>
          </div>

          {/* Timeout */}
          <label className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            Expiration (s)
            <input
              type="number"
              min={1}
              max={600}
              value={cfg.timeout}
              onChange={(e) =>
                onMutate((d) => {
                  const f = d.devices.find((x) => x.id === activeFw.id);
                  if (f?.fw) {
                    f.fw.timeout = Math.max(1, Math.min(600, Number(e.target.value) || 5));
                  }
                })
              }
              className="h-7 w-16 rounded border border-slate-300 bg-slate-50 px-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </label>
        </div>

        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
        >
          {collapsed ? (
            <>
              Afficher la config <ChevronDown className="h-3.5 w-3.5" />
            </>
          ) : (
            <>
              Réduire <ChevronUp className="h-3.5 w-3.5" />
            </>
          )}
        </button>
      </div>

      {!collapsed && (
        <>
          {/* Tab Strip */}
          <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-slate-50/70 px-4 py-1.5 dark:border-slate-800 dark:bg-slate-900/40">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onTabChange(t.id)}
                className={`h-7 rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  tab === t.id
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Tab Body */}
          <div className="max-h-[340px] overflow-auto p-4">
            {/* ==================== TAB: ACL ==================== */}
            {tab === 'acl' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Lecture de haut en bas : la première règle correspondante s’applique. Syntaxe :{' '}
                    <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] dark:bg-slate-800">
                      80,443
                    </code>
                    ,{' '}
                    <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] dark:bg-slate-800">
                      1024-65535
                    </code>
                    ,{' '}
                    <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] dark:bg-slate-800">
                      10.0.0.0/24
                    </code>
                    .
                  </p>
                  <div className="relative w-52">
                    <Search className="pointer-events-none absolute top-2 left-2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={aclSearch}
                      onChange={(e) => setAclSearch(e.target.value)}
                      placeholder="Filtrer les règles..."
                      className="h-7 w-full rounded-md border border-slate-300 bg-white pr-2 pl-7 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
                        <th className="py-1.5 pr-2">#</th>
                        <th className="py-1.5 px-1">On</th>
                        <th className="py-1.5 px-1 min-w-[130px]">Nom</th>
                        <th className="py-1.5 px-1">Zone src</th>
                        <th className="py-1.5 px-1">Zone dst</th>
                        <th className="py-1.5 px-1 min-w-[95px]">IP src</th>
                        <th className="py-1.5 px-1 min-w-[95px]">IP dst</th>
                        <th className="py-1.5 px-1">Proto</th>
                        <th className="py-1.5 px-1 w-16">Port src</th>
                        <th className="py-1.5 px-1 w-20">Port dst</th>
                        <th className="py-1.5 px-1">Flags TCP</th>
                        <th className="py-1.5 px-1">Action</th>
                        <th className="py-1.5 px-2 text-right">Hits</th>
                        <th className="py-1.5 pl-1 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {cfg.acl.map((r, idx) => {
                        const q = aclSearch.trim().toLowerCase();
                        if (
                          q &&
                          !`${r.name} ${r.sz} ${r.dz} ${r.sip} ${r.dip} ${r.dp} ${r.proto}`
                            .toLowerCase()
                            .includes(q)
                        ) {
                          return null;
                        }
                        const isHit = cfg.lastHit === r.id;
                        const rowBg =
                          r.act === 'ALLOW'
                            ? 'bg-emerald-500/5'
                            : r.act === 'DROP'
                            ? 'bg-rose-500/5'
                            : 'bg-orange-500/5';
                        const sipOk = validCidr(r.sip);
                        const dipOk = validCidr(r.dip);
                        const spOk = validPortSpec(r.sp);
                        const dpOk = validPortSpec(r.dp);

                        return (
                          <tr
                            key={r.id}
                            className={`${rowBg} ${
                              isHit ? 'ring-1 ring-inset ring-sky-500' : ''
                            }`}
                          >
                            <td className="py-1.5 pr-2 font-mono text-slate-500">
                              {idx + 1}
                              {r.locked ? ' ★' : ''}
                            </td>
                            <td className="py-1.5 px-1">
                              <input
                                type="checkbox"
                                checked={r.en}
                                disabled={r.locked}
                                aria-label={`Activer règle ${idx + 1}`}
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const rr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.acl.find((x) => x.id === r.id);
                                    if (rr) rr.en = e.target.checked;
                                  })
                                }
                              />
                            </td>
                            <td className="py-1.5 px-1">
                              <input
                                className={inputCls}
                                value={r.name}
                                disabled={r.locked}
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const rr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.acl.find((x) => x.id === r.id);
                                    if (rr) rr.name = e.target.value;
                                  })
                                }
                              />
                            </td>
                            <td className="py-1.5 px-1">
                              <select
                                className={inputCls}
                                value={r.sz}
                                disabled={r.locked}
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const rr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.acl.find((x) => x.id === r.id);
                                    if (rr) rr.sz = e.target.value;
                                  })
                                }
                              >
                                {['ANY', ...cfg.zones].map((z) => (
                                  <option key={z} value={z}>
                                    {z}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-1.5 px-1">
                              <select
                                className={inputCls}
                                value={r.dz}
                                disabled={r.locked}
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const rr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.acl.find((x) => x.id === r.id);
                                    if (rr) rr.dz = e.target.value;
                                  })
                                }
                              >
                                {['ANY', ...cfg.zones, 'FIREWALL'].map((z) => (
                                  <option key={z} value={z}>
                                    {z}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-1.5 px-1">
                              <input
                                className={`${inputCls} font-mono ${
                                  !sipOk ? 'border-rose-500' : ''
                                }`}
                                value={r.sip}
                                disabled={r.locked}
                                placeholder="any"
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const rr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.acl.find((x) => x.id === r.id);
                                    if (rr) rr.sip = e.target.value;
                                  })
                                }
                              />
                            </td>
                            <td className="py-1.5 px-1">
                              <input
                                className={`${inputCls} font-mono ${
                                  !dipOk ? 'border-rose-500' : ''
                                }`}
                                value={r.dip}
                                disabled={r.locked}
                                placeholder="any"
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const rr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.acl.find((x) => x.id === r.id);
                                    if (rr) rr.dip = e.target.value;
                                  })
                                }
                              />
                            </td>
                            <td className="py-1.5 px-1">
                              <select
                                className={inputCls}
                                value={r.proto}
                                disabled={r.locked}
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const rr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.acl.find((x) => x.id === r.id);
                                    if (rr) rr.proto = e.target.value as AclProtocol;
                                  })
                                }
                              >
                                {['any', 'tcp', 'udp', 'icmp'].map((p) => (
                                  <option key={p} value={p}>
                                    {p}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-1.5 px-1">
                              <input
                                className={`${inputCls} font-mono ${
                                  !spOk ? 'border-rose-500' : ''
                                }`}
                                value={r.sp}
                                disabled={r.locked}
                                placeholder="any"
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const rr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.acl.find((x) => x.id === r.id);
                                    if (rr) rr.sp = e.target.value;
                                  })
                                }
                              />
                            </td>
                            <td className="py-1.5 px-1">
                              <input
                                className={`${inputCls} font-mono ${
                                  !dpOk ? 'border-rose-500' : ''
                                }`}
                                value={r.dp}
                                disabled={r.locked}
                                placeholder="any"
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const rr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.acl.find((x) => x.id === r.id);
                                    if (rr) rr.dp = e.target.value;
                                  })
                                }
                              />
                            </td>
                            <td className="py-1.5 px-1">
                              <select
                                className={inputCls}
                                value={r.fl}
                                disabled={r.locked}
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const rr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.acl.find((x) => x.id === r.id);
                                    if (rr) rr.fl = e.target.value as TcpFlagFilter;
                                  })
                                }
                              >
                                <option value="any">any</option>
                                <option value="established">established</option>
                                <option value="syn">syn</option>
                              </select>
                            </td>
                            <td className="py-1.5 px-1">
                              <select
                                className={`${inputCls} font-semibold`}
                                value={r.act}
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const rr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.acl.find((x) => x.id === r.id);
                                    if (rr) rr.act = e.target.value as AclAction;
                                  })
                                }
                              >
                                <option value="ALLOW">ALLOW</option>
                                <option value="DROP">DROP</option>
                                <option value="REJECT">REJECT</option>
                              </select>
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono text-slate-500">
                              {r.hits}
                            </td>
                            <td className="py-1.5 pl-1 text-right whitespace-nowrap">
                              {!r.locked && (
                                <div className="inline-flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    title="Monter"
                                    onClick={() =>
                                      onMutate((d) => {
                                        const arr = d.devices.find((x) => x.id === activeFw.id)?.fw
                                          ?.acl;
                                        if (!arr) return;
                                        const i = arr.findIndex((x) => x.id === r.id);
                                        if (i > 0) [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
                                      })
                                    }
                                    className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white"
                                  >
                                    <ArrowUp className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Descendre"
                                    onClick={() =>
                                      onMutate((d) => {
                                        const arr = d.devices.find((x) => x.id === activeFw.id)?.fw
                                          ?.acl;
                                        if (!arr) return;
                                        const i = arr.findIndex((x) => x.id === r.id);
                                        if (i >= 0 && i < arr.length - 2) {
                                          [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]];
                                        }
                                      })
                                    }
                                    className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white"
                                  >
                                    <ArrowDown className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Dupliquer"
                                    onClick={() =>
                                      onMutate((d) => {
                                        const arr = d.devices.find((x) => x.id === activeFw.id)?.fw
                                          ?.acl;
                                        if (!arr) return;
                                        const i = arr.findIndex((x) => x.id === r.id);
                                        if (i >= 0) {
                                          arr.splice(i + 1, 0, {
                                            ...r,
                                            id: uid('r'),
                                            name: r.name + ' (copie)',
                                            hits: 0,
                                          });
                                        }
                                      })
                                    }
                                    className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white"
                                  >
                                    <Copy className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Supprimer"
                                    onClick={() =>
                                      onMutate((d) => {
                                        const f = d.devices.find((x) => x.id === activeFw.id);
                                        if (f?.fw) f.fw.acl = f.fw.acl.filter((x) => x.id !== r.id);
                                      })
                                    }
                                    className="rounded p-1 text-rose-500 hover:bg-rose-500/10"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onMutate((d) => {
                        const arr = d.devices.find((x) => x.id === activeFw.id)?.fw?.acl;
                        if (!arr) return;
                        const ix = arr.findIndex((r) => r.locked);
                        arr.splice(
                          ix < 0 ? arr.length : ix,
                          0,
                          aclRule({ name: 'Nouvelle règle', proto: 'tcp', act: 'ALLOW' })
                        );
                      })
                    }
                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-sky-600 px-3 text-xs font-medium text-white hover:bg-sky-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Ajouter une règle
                  </button>
                  <button
                    type="button"
                    onClick={onOpenCli}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <Terminal className="h-3.5 w-3.5" />
                    Vue CLI
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onMutate((d) => {
                        const f = d.devices.find((x) => x.id === activeFw.id);
                        f?.fw?.acl.forEach((r) => (r.hits = 0));
                      })
                    }
                    className="inline-flex h-8 items-center rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    Compteurs à 0
                  </button>
                </div>
              </div>
            )}

            {/* ==================== TAB: NAT ==================== */}
            {tab === 'nat' && (
              <div className="space-y-3">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  <b>SNAT / masquerade</b> : masque l’IP source privée à la sortie. <b>DNAT</b> :
                  publie un serveur interne vers l’extérieur (appliqué avant le routage et l’ACL).
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
                        <th className="py-1.5 pr-2">#</th>
                        <th className="py-1.5 px-1">On</th>
                        <th className="py-1.5 px-1">Type</th>
                        <th className="py-1.5 px-1">Nom</th>
                        <th className="py-1.5 px-1">Zone</th>
                        <th className="py-1.5 px-1">IP filtrée</th>
                        <th className="py-1.5 px-1">Proto</th>
                        <th className="py-1.5 px-1">Port (DNAT)</th>
                        <th className="py-1.5 px-1">Traduire vers IP</th>
                        <th className="py-1.5 px-1">Port cible</th>
                        <th className="py-1.5 px-2 text-right">Hits</th>
                        <th className="py-1.5 pl-1"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {cfg.nat.map((r, i) => {
                        const sn = r.type === 'SNAT';
                        return (
                          <tr key={r.id}>
                            <td className="py-1.5 pr-2 font-mono text-slate-500">{i + 1}</td>
                            <td className="py-1.5 px-1">
                              <input
                                type="checkbox"
                                checked={r.en}
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const nr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.nat.find((x) => x.id === r.id);
                                    if (nr) nr.en = e.target.checked;
                                  })
                                }
                              />
                            </td>
                            <td className="py-1.5 px-1">
                              <select
                                className={inputCls}
                                value={r.type}
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const nr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.nat.find((x) => x.id === r.id);
                                    if (nr) nr.type = e.target.value as 'SNAT' | 'DNAT';
                                  })
                                }
                              >
                                <option value="SNAT">SNAT</option>
                                <option value="DNAT">DNAT</option>
                              </select>
                            </td>
                            <td className="py-1.5 px-1">
                              <input
                                className={inputCls}
                                value={r.name}
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const nr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.nat.find((x) => x.id === r.id);
                                    if (nr) nr.name = e.target.value;
                                  })
                                }
                              />
                            </td>
                            <td className="py-1.5 px-1">
                              <select
                                className={inputCls}
                                value={r.zone}
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const nr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.nat.find((x) => x.id === r.id);
                                    if (nr) nr.zone = e.target.value;
                                  })
                                }
                              >
                                {['ANY', ...cfg.zones].map((z) => (
                                  <option key={z} value={z}>
                                    {z}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-1.5 px-1">
                              <input
                                className={`${inputCls} font-mono`}
                                value={r.match}
                                placeholder={sn ? 'CIDR source' : 'IP publique'}
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const nr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.nat.find((x) => x.id === r.id);
                                    if (nr) nr.match = e.target.value;
                                  })
                                }
                              />
                            </td>
                            <td className="py-1.5 px-1">
                              <select
                                className={inputCls}
                                value={r.proto}
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const nr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.nat.find((x) => x.id === r.id);
                                    if (nr) nr.proto = e.target.value as AclProtocol;
                                  })
                                }
                              >
                                {['any', 'tcp', 'udp', 'icmp'].map((p) => (
                                  <option key={p} value={p}>
                                    {p}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-1.5 px-1">
                              {sn ? (
                                <span className="text-slate-400">—</span>
                              ) : (
                                <input
                                  className={`${inputCls} font-mono`}
                                  value={r.dport}
                                  placeholder="80"
                                  onChange={(e) =>
                                    onMutate((d) => {
                                      const nr = d.devices
                                        .find((x) => x.id === activeFw.id)
                                        ?.fw?.nat.find((x) => x.id === r.id);
                                      if (nr) nr.dport = e.target.value;
                                    })
                                  }
                                />
                              )}
                            </td>
                            <td className="py-1.5 px-1">
                              <input
                                className={`${inputCls} font-mono`}
                                value={r.toIp}
                                placeholder={sn ? 'vide = IP sortie' : 'IP interne'}
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const nr = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.fw?.nat.find((x) => x.id === r.id);
                                    if (nr) nr.toIp = e.target.value;
                                  })
                                }
                              />
                            </td>
                            <td className="py-1.5 px-1">
                              {sn ? (
                                <span className="text-slate-400">—</span>
                              ) : (
                                <input
                                  className={`${inputCls} font-mono`}
                                  value={r.toPort}
                                  placeholder="idem"
                                  onChange={(e) =>
                                    onMutate((d) => {
                                      const nr = d.devices
                                        .find((x) => x.id === activeFw.id)
                                        ?.fw?.nat.find((x) => x.id === r.id);
                                      if (nr) nr.toPort = e.target.value;
                                    })
                                  }
                                />
                              )}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono text-slate-500">
                              {r.hits || 0}
                            </td>
                            <td className="py-1.5 pl-1 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  onMutate((d) => {
                                    const f = d.devices.find((x) => x.id === activeFw.id);
                                    if (f?.fw) f.fw.nat = f.fw.nat.filter((x) => x.id !== r.id);
                                  })
                                }
                                className="rounded p-1 text-rose-500 hover:bg-rose-500/10"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onMutate((d) => {
                      d.devices
                        .find((x) => x.id === activeFw.id)
                        ?.fw?.nat.push(natRule({ name: 'Nouvelle règle NAT' }));
                    })
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-sky-600 px-3 text-xs font-medium text-white hover:bg-sky-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Ajouter une règle NAT
                </button>
              </div>
            )}

            {/* ==================== TAB: ROUTAGE (HARDENED + LPM TESTER) ==================== */}
            {tab === 'routes' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Le routeur sélectionne toujours la route au <b>préfixe le plus long</b> (Longest
                    Prefix Match) puis la plus petite métrique. Les réseaux connectés sont calculés
                    automatiquement.
                  </p>

                  {/* Interactive LPM Route Lookup */}
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900/60">
                    <span className="font-medium text-slate-600 dark:text-slate-300">
                      Test LPM :
                    </span>
                    <input
                      aria-label="Tester une IP dans la table de routage"
                      value={routeProbeIp}
                      onChange={(e) => setRouteProbeIp(e.target.value)}
                      placeholder="ex: 8.8.8.8"
                      className={`h-6 w-28 rounded border bg-white px-2 font-mono text-xs dark:bg-slate-950 ${
                        routeProbeIp && !validIp(routeProbeIp)
                          ? 'border-rose-500'
                          : 'border-slate-300 dark:border-slate-700'
                      }`}
                    />
                    {validIp(routeProbeIp) && (
                      routeProbeResult ? (
                        <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                          → {routeProbeResult.kind} /{routeProbeResult.len ?? 24} via{' '}
                          <b>{routeProbeResult.iface.name}</b> ({routeProbeResult.iface.zone})
                          {routeProbeResult.nextHop !== routeProbeIp
                            ? ` · saut ${routeProbeResult.nextHop}`
                            : ''}
                        </span>
                      ) : (
                        <span className="font-mono text-[11px] text-rose-600 dark:text-rose-400">
                          → Aucune route (paquet jeté)
                        </span>
                      )
                    )}
                  </div>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  {/* Connected networks */}
                  <div>
                    <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                      <Route className="h-3.5 w-3.5 text-sky-500" />
                      Réseaux directement connectés
                    </h4>
                    <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                          <tr>
                            <th className="px-3 py-1.5">Sous-réseau</th>
                            <th className="px-3 py-1.5">Interface</th>
                            <th className="px-3 py-1.5">Zone</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {connectedNets.map((cn) => (
                            <tr key={cn.id}>
                              <td className="px-3 py-1.5 font-mono text-sky-600 dark:text-sky-400">
                                {cn.cidr}
                              </td>
                              <td className="px-3 py-1.5 font-mono">{cn.iface}</td>
                              <td className="px-3 py-1.5 text-slate-500 dark:text-slate-400">
                                {cn.zone}
                              </td>
                            </tr>
                          ))}
                          {vpn.enabled && validCidr(vpn.tunnelSubnet) && (
                            <tr>
                              <td className="px-3 py-1.5 font-mono text-emerald-600 dark:text-emerald-400">
                                {vpn.tunnelSubnet}
                              </td>
                              <td className="px-3 py-1.5 font-mono">tun0 (VPN)</td>
                              <td className="px-3 py-1.5 text-slate-500 dark:text-slate-400">
                                {vpn.tunnelZone}
                              </td>
                            </tr>
                          )}
                          {connectedNets.length === 0 && (
                            <tr>
                              <td colSpan={3} className="px-3 py-3 text-center text-slate-400">
                                Aucune interface active avec IP configurée.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Static routes */}
                  <div>
                    <h4 className="mb-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Routes statiques
                    </h4>
                    <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                          <tr>
                            <th className="px-2 py-1.5">On</th>
                            <th className="px-2 py-1.5">Destination (CIDR)</th>
                            <th className="px-2 py-1.5">Via (prochain saut)</th>
                            <th className="px-2 py-1.5 w-16">Métr.</th>
                            <th className="px-2 py-1.5">État</th>
                            <th className="px-2 py-1.5"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {routes.map((rt) => {
                            const diag = diagnoseStaticRoute(activeFw, rt);
                            const destInvalid = rt.en && (!rt.dest || !validCidr(rt.dest));
                            const viaInvalid = rt.en && (!validIp(rt.via) || !diag.ok);
                            return (
                              <tr key={rt.id}>
                                <td className="px-2 py-1.5">
                                  <input
                                    type="checkbox"
                                    checked={rt.en !== false}
                                    onChange={(e) =>
                                      onMutate((d) => {
                                        const r = d.devices
                                          .find((x) => x.id === activeFw.id)
                                          ?.fw?.routes.find((x) => x.id === rt.id);
                                        if (r) r.en = e.target.checked;
                                      })
                                    }
                                  />
                                </td>
                                <td className="px-2 py-1.5">
                                  <input
                                    className={`${inputCls} font-mono ${
                                      destInvalid ? 'border-rose-500' : ''
                                    }`}
                                    value={rt.dest ?? ''}
                                    placeholder="0.0.0.0/0"
                                    onChange={(e) =>
                                      onMutate((d) => {
                                        const r = d.devices
                                          .find((x) => x.id === activeFw.id)
                                          ?.fw?.routes.find((x) => x.id === rt.id);
                                        if (r) r.dest = e.target.value;
                                      })
                                    }
                                  />
                                </td>
                                <td className="px-2 py-1.5">
                                  <input
                                    className={`${inputCls} font-mono ${
                                      viaInvalid ? 'border-amber-500' : ''
                                    }`}
                                    value={rt.via ?? ''}
                                    placeholder="203.0.113.1"
                                    onChange={(e) =>
                                      onMutate((d) => {
                                        const r = d.devices
                                          .find((x) => x.id === activeFw.id)
                                          ?.fw?.routes.find((x) => x.id === rt.id);
                                        if (r) r.via = e.target.value;
                                      })
                                    }
                                  />
                                </td>
                                <td className="px-2 py-1.5">
                                  <input
                                    type="number"
                                    min={1}
                                    max={255}
                                    className={`${inputCls} font-mono`}
                                    value={rt.metric ?? 1}
                                    onChange={(e) =>
                                      onMutate((d) => {
                                        const r = d.devices
                                          .find((x) => x.id === activeFw.id)
                                          ?.fw?.routes.find((x) => x.id === rt.id);
                                        if (r) {
                                          r.metric = Math.max(
                                            1,
                                            Math.min(255, Number(e.target.value) || 1)
                                          );
                                        }
                                      })
                                    }
                                  />
                                </td>
                                <td className="px-2 py-1.5 whitespace-nowrap">
                                  {diag.disabled ? (
                                    <span className="text-[11px] text-slate-400">Désactivée</span>
                                  ) : diag.ok ? (
                                    <span
                                      title={diag.msg}
                                      className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400"
                                    >
                                      <CheckCircle2 className="h-3.5 w-3.5" />
                                      {diag.viaIface}
                                    </span>
                                  ) : (
                                    <span
                                      title={diag.msg}
                                      className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400"
                                    >
                                      <AlertTriangle className="h-3.5 w-3.5" />
                                      Injoignable
                                    </span>
                                  )}
                                </td>
                                <td className="px-2 py-1.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onMutate((d) => {
                                        const f = d.devices.find((x) => x.id === activeFw.id);
                                        if (f?.fw) {
                                          f.fw.routes = f.fw.routes.filter((x) => x.id !== rt.id);
                                        }
                                      })
                                    }
                                    className="rounded p-1 text-rose-500 hover:bg-rose-500/10"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                          {routes.length === 0 && (
                            <tr>
                              <td colSpan={6} className="px-3 py-3 text-center text-slate-400">
                                Aucune route statique configurée.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          onMutate((d) => {
                            const f = d.devices.find((x) => x.id === activeFw.id);
                            if (!f?.fw) return;
                            if (!Array.isArray(f.fw.routes)) f.fw.routes = [];
                            f.fw.routes.push({
                              id: uid('rt'),
                              en: true,
                              dest: '10.20.0.0/24',
                              via: '',
                              metric: 1,
                            });
                          })
                        }
                        className="inline-flex h-8 items-center gap-1.5 rounded-md bg-sky-600 px-3 text-xs font-medium text-white hover:bg-sky-700"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Route statique
                      </button>
                      {!routes.some((r) => r.dest === '0.0.0.0/0') && (
                        <button
                          type="button"
                          onClick={() =>
                            onMutate((d) => {
                              const f = d.devices.find((x) => x.id === activeFw.id);
                              if (!f?.fw) return;
                              if (!Array.isArray(f.fw.routes)) f.fw.routes = [];
                              f.fw.routes.push({
                                id: uid('rt'),
                                en: true,
                                dest: '0.0.0.0/0',
                                via: '203.0.113.1',
                                metric: 1,
                              });
                            })
                          }
                          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          + Route par défaut (0.0.0.0/0)
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ==================== TAB: VPN ==================== */}
            {tab === 'vpn' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={vpn.enabled}
                      onClick={() =>
                        onMutate((d) => {
                          const f = d.devices.find((x) => x.id === activeFw.id);
                          if (!f?.fw) return;
                          f.fw.vpn.enabled = !f.fw.vpn.enabled;
                          if (!f.fw.zones.includes(f.fw.vpn.tunnelZone || 'VPN')) {
                            f.fw.zones.push(f.fw.vpn.tunnelZone || 'VPN');
                          }
                        })
                      }
                      className={`relative h-5 w-9 rounded-full transition-colors ${
                        vpn.enabled ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                          vpn.enabled ? 'translate-x-4' : ''
                        }`}
                      />
                    </button>
                    <div>
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        <Lock className="h-3.5 w-3.5 text-emerald-500" />
                        Serveur VPN (Accès distant Client-to-Site)
                        <span className="font-normal text-slate-500 dark:text-slate-400">
                          · {VPN_PROTO_INFO[vpn.protocol].cipher}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        IP d’écoute :{' '}
                        <code className="font-mono">
                          {fwListenIpForVpn(activeFw) || 'Aucune interface'}
                        </code>{' '}
                        · Zone tunnel : <code className="font-mono">{vpn.tunnelZone}</code>
                      </p>
                    </div>
                  </div>

                  {vpn.enabled && !hasVpnAcl && (
                    <button
                      type="button"
                      onClick={() =>
                        onMutate((d) => {
                          const f = d.devices.find((x) => x.id === activeFw.id);
                          if (!f?.fw) return;
                          const ix = f.fw.acl.findIndex((r) => r.locked);
                          f.fw.acl.splice(
                            ix < 0 ? f.fw.acl.length : ix,
                            0,
                            aclRule({
                              name: `VPN ${VPN_PROTO_INFO[vpn.protocol].label} → Endpoint`,
                              sz: vpn.listenZone,
                              dz: 'FIREWALL',
                              proto: 'udp',
                              dp: String(vpn.listenPort),
                              act: 'ALLOW',
                            })
                          );
                        })
                      }
                      className="inline-flex h-7 items-center gap-1.5 rounded-md border border-amber-400/60 bg-amber-500/10 px-2.5 text-xs font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                    >
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Autoriser UDP/{vpn.listenPort} ({vpn.listenZone} → FIREWALL) dans l’ACL
                    </button>
                  )}
                </div>

                <div className="grid gap-6 lg:grid-cols-12">
                  {/* Server Settings */}
                  <div className="space-y-2.5 lg:col-span-5">
                    <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Paramètres du serveur VPN
                    </h4>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[11px] text-slate-500 dark:text-slate-400">
                        Protocole VPN
                        <select
                          className={`${inputCls} mt-1`}
                          value={vpn.protocol}
                          onChange={(e) => {
                            const proto = e.target.value as VpnProtocol;
                            onMutate((d) => {
                              const f = d.devices.find((x) => x.id === activeFw.id);
                              if (!f?.fw) return;
                              f.fw.vpn.protocol = proto;
                              f.fw.vpn.listenPort = VPN_PROTO_INFO[proto].defaultPort;
                            });
                          }}
                        >
                          <option value="wireguard">WireGuard (UDP 51820)</option>
                          <option value="openvpn">OpenVPN (UDP 1194)</option>
                          <option value="ipsec">IPsec IKEv2 (UDP 500)</option>
                        </select>
                      </label>
                      <label className="text-[11px] text-slate-500 dark:text-slate-400">
                        Port d’écoute (UDP)
                        <input
                          type="number"
                          className={`${inputCls} mt-1 font-mono`}
                          value={vpn.listenPort}
                          onChange={(e) =>
                            onMutate((d) => {
                              const f = d.devices.find((x) => x.id === activeFw.id);
                              if (f?.fw) {
                                f.fw.vpn.listenPort = Math.max(
                                  1,
                                  Math.min(65535, Number(e.target.value) || 51820)
                                );
                              }
                            })
                          }
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[11px] text-slate-500 dark:text-slate-400">
                        Zone d’écoute
                        <select
                          className={`${inputCls} mt-1`}
                          value={vpn.listenZone}
                          onChange={(e) =>
                            onMutate((d) => {
                              const f = d.devices.find((x) => x.id === activeFw.id);
                              if (f?.fw) f.fw.vpn.listenZone = e.target.value;
                            })
                          }
                        >
                          {cfg.zones.map((z) => (
                            <option key={z} value={z}>
                              {z}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="text-[11px] text-slate-500 dark:text-slate-400">
                        Zone de sécurité du tunnel
                        <select
                          className={`${inputCls} mt-1`}
                          value={vpn.tunnelZone}
                          onChange={(e) =>
                            onMutate((d) => {
                              const f = d.devices.find((x) => x.id === activeFw.id);
                              if (f?.fw) f.fw.vpn.tunnelZone = e.target.value;
                            })
                          }
                        >
                          {cfg.zones.map((z) => (
                            <option key={z} value={z}>
                              {z}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[11px] text-slate-500 dark:text-slate-400">
                        Pool IP du tunnel (CIDR)
                        <input
                          className={`${inputCls} mt-1 font-mono ${
                            !validCidr(vpn.tunnelSubnet) ? 'border-rose-500' : ''
                          }`}
                          value={vpn.tunnelSubnet}
                          onChange={(e) =>
                            onMutate((d) => {
                              const f = d.devices.find((x) => x.id === activeFw.id);
                              if (f?.fw) f.fw.vpn.tunnelSubnet = e.target.value;
                            })
                          }
                        />
                      </label>
                      <label className="text-[11px] text-slate-500 dark:text-slate-400">
                        IP passerelle tunnel (tun0)
                        <input
                          className={`${inputCls} mt-1 font-mono ${
                            !validIp(vpn.tunnelIp) ? 'border-rose-500' : ''
                          }`}
                          value={vpn.tunnelIp}
                          onChange={(e) =>
                            onMutate((d) => {
                              const f = d.devices.find((x) => x.id === activeFw.id);
                              if (f?.fw) f.fw.vpn.tunnelIp = e.target.value;
                            })
                          }
                        />
                      </label>
                    </div>

                    <div className="flex flex-col gap-1.5 pt-1">
                      <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={vpn.splitTunnel}
                          onChange={(e) =>
                            onMutate((d) => {
                              const f = d.devices.find((x) => x.id === activeFw.id);
                              if (f?.fw) f.fw.vpn.splitTunnel = e.target.checked;
                            })
                          }
                        />
                        Split Tunnel (uniquement les réseaux poussés ci-dessous)
                      </label>
                      <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={vpn.autoNat}
                          onChange={(e) =>
                            onMutate((d) => {
                              const f = d.devices.find((x) => x.id === activeFw.id);
                              if (f?.fw) f.fw.vpn.autoNat = e.target.checked;
                            })
                          }
                        />
                        Auto-NAT sortie Internet (Full Tunnel via pare-feu)
                      </label>
                    </div>

                    {vpn.splitTunnel && (
                      <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                        Réseaux routés dans le tunnel (CIDR séparés par virgule)
                        <input
                          className={`${inputCls} mt-1 font-mono`}
                          value={vpn.pushedSubnets}
                          placeholder="192.168.10.0/24, 172.16.20.0/24"
                          onChange={(e) =>
                            onMutate((d) => {
                              const f = d.devices.find((x) => x.id === activeFw.id);
                              if (f?.fw) f.fw.vpn.pushedSubnets = e.target.value;
                            })
                          }
                        />
                      </label>
                    )}
                  </div>

                  {/* Authorized Clients & Direct PC Assignment */}
                  <div className="space-y-2.5 lg:col-span-7">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        Comptes clients VPN &amp; attribution aux PC
                      </h4>
                      <button
                        type="button"
                        onClick={() =>
                          onMutate((d) => {
                            const f = d.devices.find((x) => x.id === activeFw.id);
                            if (!f?.fw) return;
                            const n = f.fw.vpn.clients.length + 10;
                            f.fw.vpn.clients.push({
                              id: uid('vc'),
                              name: `Client-${f.fw.vpn.clients.length + 1}`,
                              assignedDevId: null,
                              tunnelIp: `10.8.0.${n}`,
                              psk: 'vpn-' + Math.random().toString(36).slice(2, 7),
                              en: true,
                              connected: false,
                            });
                          })
                        }
                        className="inline-flex h-7 items-center gap-1 rounded-md bg-sky-600 px-2.5 text-xs font-medium text-white hover:bg-sky-700"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Nouveau client VPN
                      </button>
                    </div>

                    <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                          <tr>
                            <th className="px-2 py-1.5">On</th>
                            <th className="px-2 py-1.5">Profil</th>
                            <th className="px-2 py-1.5">IP Tunnel</th>
                            <th className="px-2 py-1.5">Clé (PSK)</th>
                            <th className="px-2 py-1.5">PC attribué</th>
                            <th className="px-2 py-1.5">État</th>
                            <th className="px-2 py-1.5"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {vpn.clients.map((cl) => (
                            <tr key={cl.id}>
                              <td className="px-2 py-1.5">
                                <input
                                  type="checkbox"
                                  checked={cl.en}
                                  onChange={(e) =>
                                    onMutate((d) => {
                                      const c = d.devices
                                        .find((x) => x.id === activeFw.id)
                                        ?.fw?.vpn.clients.find((x) => x.id === cl.id);
                                      if (c) c.en = e.target.checked;
                                    })
                                  }
                                />
                              </td>
                              <td className="px-2 py-1.5">
                                <input
                                  className={inputCls}
                                  value={cl.name}
                                  onChange={(e) =>
                                    onMutate((d) => {
                                      const c = d.devices
                                        .find((x) => x.id === activeFw.id)
                                        ?.fw?.vpn.clients.find((x) => x.id === cl.id);
                                      if (c) c.name = e.target.value;
                                    })
                                  }
                                />
                              </td>
                              <td className="px-2 py-1.5">
                                <input
                                  className={`${inputCls} w-24 font-mono`}
                                  value={cl.tunnelIp}
                                  onChange={(e) =>
                                    onMutate((d) => {
                                      const c = d.devices
                                        .find((x) => x.id === activeFw.id)
                                        ?.fw?.vpn.clients.find((x) => x.id === cl.id);
                                      if (c) c.tunnelIp = e.target.value;
                                    })
                                  }
                                />
                              </td>
                              <td className="px-2 py-1.5">
                                <input
                                  className={`${inputCls} w-24 font-mono`}
                                  value={cl.psk}
                                  onChange={(e) =>
                                    onMutate((d) => {
                                      const c = d.devices
                                        .find((x) => x.id === activeFw.id)
                                        ?.fw?.vpn.clients.find((x) => x.id === cl.id);
                                      if (c) c.psk = e.target.value;
                                    })
                                  }
                                />
                              </td>
                              <td className="px-2 py-1.5">
                                <select
                                  className={inputCls}
                                  value={cl.assignedDevId || ''}
                                  onChange={(e) => {
                                    const pcId = e.target.value || null;
                                    const listenIp = fwListenIpForVpn(activeFw) || '';
                                    onMutate((d) => {
                                      const f = d.devices.find((x) => x.id === activeFw.id);
                                      const c = f?.fw?.vpn.clients.find((x) => x.id === cl.id);
                                      if (!c || !f?.fw) return;
                                      // Detach previous PC if any
                                      if (c.assignedDevId && c.assignedDevId !== pcId) {
                                        const oldPc = d.devices.find(
                                          (x) => x.id === c.assignedDevId
                                        );
                                        if (oldPc?.vpnClient) {
                                          oldPc.vpnClient.assigned = false;
                                          oldPc.vpnClient.connected = false;
                                        }
                                      }
                                      c.assignedDevId = pcId;
                                      c.connected = false;
                                      if (pcId) {
                                        const targetPc = d.devices.find((x) => x.id === pcId);
                                        if (targetPc) {
                                          targetPc.vpnClient = newPcVpnClient({
                                            assigned: true,
                                            profileName: c.name,
                                            serverIp: listenIp,
                                            protocol: f.fw.vpn.protocol,
                                            port: f.fw.vpn.listenPort,
                                            psk: c.psk,
                                            tunnelIp: c.tunnelIp,
                                            splitTunnel: f.fw.vpn.splitTunnel,
                                            routes: f.fw.vpn.pushedSubnets,
                                            connected: false,
                                            fwId: f.id,
                                          });
                                        }
                                      }
                                    });
                                    if (pcId) {
                                      const pcName = pcs.find((p) => p.id === pcId)?.name;
                                      onToast(`Profil VPN attribué à ${pcName}`, 'ok');
                                    }
                                  }}
                                >
                                  <option value="">— Non attribué —</option>
                                  {pcs.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.name}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="px-2 py-1.5 whitespace-nowrap font-medium">
                                <div className="flex items-center gap-2">
                                  {cl.connected ? (
                                    <span className="text-emerald-600 dark:text-emerald-400">
                                      Connecté
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">Hors ligne</span>
                                  )}
                                  {cl.assignedDevId &&
                                    (cl.connected ? (
                                      onDisconnectVpn && (
                                        <button
                                          type="button"
                                          onClick={() => onDisconnectVpn(cl.assignedDevId!)}
                                          className="rounded border border-rose-500/40 px-1.5 py-0.5 text-[10px] text-rose-500 hover:bg-rose-500/10"
                                        >
                                          Couper
                                        </button>
                                      )
                                    ) : (
                                      onConnectVpn && (
                                        <button
                                          type="button"
                                          onClick={() => onConnectVpn(cl.assignedDevId!)}
                                          className="rounded border border-violet-500/40 bg-violet-500/10 px-1.5 py-0.5 text-[10px] text-violet-600 hover:bg-violet-500/20 dark:text-violet-300"
                                        >
                                          Connecter
                                        </button>
                                      )
                                    ))}
                                </div>
                              </td>
                              <td className="px-2 py-1.5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    onMutate((d) => {
                                      const f = d.devices.find((x) => x.id === activeFw.id);
                                      if (!f?.fw) return;
                                      if (cl.assignedDevId) {
                                        const pc = d.devices.find((x) => x.id === cl.assignedDevId);
                                        if (pc?.vpnClient) {
                                          pc.vpnClient.assigned = false;
                                          pc.vpnClient.connected = false;
                                        }
                                      }
                                      f.fw.vpn.clients = f.fw.vpn.clients.filter(
                                        (x) => x.id !== cl.id
                                      );
                                    })
                                  }
                                  className="rounded p-1 text-rose-500 hover:bg-rose-500/10"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))}
                          {vpn.clients.length === 0 && (
                            <tr>
                              <td colSpan={7} className="px-3 py-3 text-center text-slate-400">
                                Aucun client VPN créé. Cliquez sur « Nouveau client VPN » puis
                                attribuez-le à un PC.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ==================== TAB: IPS ==================== */}
            {tab === 'ips' && (
              <div className="grid gap-6 md:grid-cols-2">
                <div className="space-y-3 text-xs">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={cfg.ips.enabled}
                      onClick={() =>
                        onMutate((d) => {
                          const f = d.devices.find((x) => x.id === activeFw.id);
                          if (f?.fw) f.fw.ips.enabled = !f.fw.ips.enabled;
                        })
                      }
                      className={`relative h-5 w-9 rounded-full transition-colors ${
                        cfg.ips.enabled ? 'bg-orange-500' : 'bg-slate-400 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                          cfg.ips.enabled ? 'translate-x-4' : ''
                        }`}
                      />
                    </button>
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      IPS / Inspection profonde (DPI)
                    </span>
                  </div>
                  <p className="text-slate-500 dark:text-slate-400">
                    Inspecte le contenu des paquets autorisés par l’ACL et bloque les signatures
                    d’attaques (SQLi, XSS, shellcode, C2, scan, brute-force).
                  </p>
                  <div className="flex items-center gap-3 pt-1">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={cfg.ips.decrypt}
                      onClick={() =>
                        onMutate((d) => {
                          const f = d.devices.find((x) => x.id === activeFw.id);
                          if (f?.fw) f.fw.ips.decrypt = !f.fw.ips.decrypt;
                        })
                      }
                      className={`relative h-5 w-9 rounded-full transition-colors ${
                        cfg.ips.decrypt ? 'bg-violet-500' : 'bg-slate-400 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                          cfg.ips.decrypt ? 'translate-x-4' : ''
                        }`}
                      />
                    </button>
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      Déchiffrement TLS (SSL inspection)
                    </span>
                  </div>
                  <p className="text-slate-500 dark:text-slate-400">
                    Indispensable pour détecter les attaques chiffrées dans du HTTPS (port 443).
                  </p>
                </div>

                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                      <tr>
                        <th className="px-2 py-1.5">On</th>
                        <th className="px-2 py-1.5">SID</th>
                        <th className="px-2 py-1.5">Signature</th>
                        <th className="px-2 py-1.5 text-right">Alertes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {Object.entries(CONTENT)
                        .filter(([, v]) => v.mal)
                        .map(([k, v]) => (
                          <tr key={k}>
                            <td className="px-2 py-1.5">
                              <input
                                type="checkbox"
                                checked={!!cfg.ips.sigs[k]}
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const f = d.devices.find((x) => x.id === activeFw.id);
                                    if (f?.fw) f.fw.ips.sigs[k] = e.target.checked;
                                  })
                                }
                              />
                            </td>
                            <td className="px-2 py-1.5 font-mono text-slate-500">{v.sid}</td>
                            <td className="px-2 py-1.5">{v.name}</td>
                            <td className="px-2 py-1.5 text-right font-mono font-semibold text-orange-500">
                              {cfg.ips.hits[k] || 0}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* ==================== TAB: ZONES ==================== */}
            {tab === 'zones' && (
              <div className="grid gap-6 md:grid-cols-2">
                <div className="space-y-3">
                  <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Zones de sécurité
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {cfg.zones.map((z) => (
                      <span
                        key={z}
                        className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
                      >
                        {z}
                        <button
                          type="button"
                          onClick={() => {
                            if (activeFw.ifaces.some((i) => i.zone === z)) {
                              onToast('Zone utilisée par une interface', 'err');
                              return;
                            }
                            onMutate((d) => {
                              const f = d.devices.find((x) => x.id === activeFw.id);
                              if (f?.fw) f.fw.zones = f.fw.zones.filter((x) => x !== z);
                            });
                          }}
                          className="text-rose-500 hover:text-rose-400"
                        >
                          ✕
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={newZoneName}
                      onChange={(e) => setNewZoneName(e.target.value)}
                      placeholder="Nouvelle zone (ex: WIFI)"
                      className={inputCls}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const z = newZoneName.trim().toUpperCase();
                        if (!z || z === 'ANY' || z === 'FIREWALL') {
                          onToast('Nom de zone invalide', 'err');
                          return;
                        }
                        onMutate((d) => {
                          const f = d.devices.find((x) => x.id === activeFw.id);
                          if (f?.fw && !f.fw.zones.includes(z)) f.fw.zones.push(z);
                        });
                        setNewZoneName('');
                      }}
                      className="inline-flex h-7 items-center rounded-md bg-sky-600 px-3 text-xs font-medium text-white hover:bg-sky-700 whitespace-nowrap"
                    >
                      Ajouter
                    </button>
                  </div>
                </div>

                <div>
                  <h4 className="mb-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Attribution des interfaces aux zones
                  </h4>
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                        <tr>
                          <th className="px-3 py-1.5">Interface</th>
                          <th className="px-3 py-1.5">IP</th>
                          <th className="px-3 py-1.5">Zone</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {activeFw.ifaces.map((i) => (
                          <tr key={i.id}>
                            <td className="px-3 py-1.5 font-mono">
                              {i.name}
                              {i.parent ? ` (VLAN ${i.tag})` : ''}
                            </td>
                            <td className="px-3 py-1.5 font-mono text-slate-500">
                              {i.ip ? `${i.ip}/${i.prefix}` : '—'}
                            </td>
                            <td className="px-3 py-1.5">
                              <select
                                className={inputCls}
                                value={i.zone}
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const f = d.devices.find((x) => x.id === activeFw.id);
                                    const iface = f?.ifaces.find((x) => x.id === i.id);
                                    if (iface) iface.zone = e.target.value;
                                  })
                                }
                              >
                                {['-', ...cfg.zones].map((z) => (
                                  <option key={z} value={z}>
                                    {z}
                                  </option>
                                ))}
                              </select>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* ==================== TAB: DHCP ==================== */}
            {tab === 'dhcp' && activeFw.dhcp && (
              <div className="grid gap-6 md:grid-cols-2">
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={activeFw.dhcp.enabled}
                      onClick={() =>
                        onMutate((d) => {
                          const f = d.devices.find((x) => x.id === activeFw.id);
                          if (f?.dhcp) f.dhcp.enabled = !f.dhcp.enabled;
                        })
                      }
                      className={`relative h-5 w-9 rounded-full transition-colors ${
                        activeFw.dhcp.enabled
                          ? 'bg-emerald-500'
                          : 'bg-slate-400 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                          activeFw.dhcp.enabled ? 'translate-x-4' : ''
                        }`}
                      />
                    </button>
                    <span className="text-xs font-semibold">
                      Serveur DHCP local sur {activeFw.name}
                    </span>
                  </div>

                  {activeFw.dhcp.pools.map((p) => (
                    <div
                      key={p.id}
                      className="space-y-2 rounded-lg border border-slate-200 p-2.5 text-xs dark:border-slate-700"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={p.en !== false}
                          onChange={(e) =>
                            onMutate((d) => {
                              const pl = d.devices
                                .find((x) => x.id === activeFw.id)
                                ?.dhcp?.pools.find((x) => x.id === p.id);
                              if (pl) pl.en = e.target.checked;
                            })
                          }
                        />
                        <input
                          className={inputCls}
                          value={p.name}
                          onChange={(e) =>
                            onMutate((d) => {
                              const pl = d.devices
                                .find((x) => x.id === activeFw.id)
                                ?.dhcp?.pools.find((x) => x.id === p.id);
                              if (pl) pl.name = e.target.value;
                            })
                          }
                        />
                        <button
                          type="button"
                          onClick={() =>
                            onMutate((d) => {
                              const f = d.devices.find((x) => x.id === activeFw.id);
                              if (f?.dhcp) {
                                f.dhcp.pools = f.dhcp.pools.filter((x) => x.id !== p.id);
                              }
                            })
                          }
                          className="text-rose-500"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <label className="text-[11px] text-slate-500">
                          Début
                          <input
                            className={`${inputCls} mt-0.5 font-mono`}
                            value={p.start}
                            onChange={(e) =>
                              onMutate((d) => {
                                const pl = d.devices
                                  .find((x) => x.id === activeFw.id)
                                  ?.dhcp?.pools.find((x) => x.id === p.id);
                                if (pl) pl.start = e.target.value;
                              })
                            }
                          />
                        </label>
                        <label className="text-[11px] text-slate-500">
                          Fin
                          <input
                            className={`${inputCls} mt-0.5 font-mono`}
                            value={p.end}
                            onChange={(e) =>
                              onMutate((d) => {
                                const pl = d.devices
                                  .find((x) => x.id === activeFw.id)
                                  ?.dhcp?.pools.find((x) => x.id === p.id);
                                if (pl) pl.end = e.target.value;
                              })
                            }
                          />
                        </label>
                        <label className="text-[11px] text-slate-500">
                          Passerelle
                          <input
                            className={`${inputCls} mt-0.5 font-mono`}
                            value={p.gw}
                            onChange={(e) =>
                              onMutate((d) => {
                                const pl = d.devices
                                  .find((x) => x.id === activeFw.id)
                                  ?.dhcp?.pools.find((x) => x.id === p.id);
                                if (pl) pl.gw = e.target.value;
                              })
                            }
                          />
                        </label>
                      </div>
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={() =>
                      onMutate((d) => {
                        const f = d.devices.find((x) => x.id === activeFw.id);
                        if (!f?.dhcp) return;
                        const iface = f.ifaces.find((x) => validIp(x.ip) && x.zone !== 'INTERNET');
                        const base = iface ? iface.ip.split('.').slice(0, 3).join('.') : '192.168.10';
                        f.dhcp.pools.push(
                          dhcpPool({
                            name: 'Pool ' + (f.dhcp.pools.length + 1),
                            start: base + '.100',
                            end: base + '.150',
                            prefix: iface?.prefix || 24,
                            gw: iface?.ip || '',
                            dns: '8.8.8.8',
                          })
                        );
                      })
                    }
                    className="inline-flex h-8 items-center gap-1 rounded-md bg-sky-600 px-3 text-xs font-medium text-white hover:bg-sky-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Pool DHCP
                  </button>
                </div>

                <div>
                  <h4 className="mb-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Relais DHCP (ip helper-address) par interface
                  </h4>
                  <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                        <tr>
                          <th className="px-3 py-1.5">Interface</th>
                          <th className="px-3 py-1.5">IP</th>
                          <th className="px-3 py-1.5">Relayer vers serveur DHCP</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {activeFw.ifaces.map((i) => (
                          <tr key={i.id}>
                            <td className="px-3 py-1.5 font-mono">{i.name}</td>
                            <td className="px-3 py-1.5 font-mono text-slate-500">
                              {i.ip ? `${i.ip}/${i.prefix}` : '—'}
                            </td>
                            <td className="px-3 py-1.5">
                              <input
                                className={`${inputCls} font-mono ${
                                  i.relay && !validIp(i.relay) ? 'border-rose-500' : ''
                                }`}
                                value={i.relay}
                                placeholder="vide = pas de relais"
                                onChange={(e) =>
                                  onMutate((d) => {
                                    const iface = d.devices
                                      .find((x) => x.id === activeFw.id)
                                      ?.ifaces.find((x) => x.id === i.id);
                                    if (iface) iface.relay = e.target.value;
                                  })
                                }
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
};
