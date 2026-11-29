import React from 'react';
import {
  Cable,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Server,
  Shield,
  Trash2,
  Unlock,
} from 'lucide-react';
import type {
  Device,
  NetworkState,
  Selection,
  VpnProtocol,
} from '../types/network';
import { uid, validIp, validMac } from '../engine/ip';
import { dhcpPool, newPcVpnClient, VPN_PROTO_INFO } from '../engine/labs';
import { devById, fwListenIpForVpn, ifaceById } from '../engine/simulator';

interface DeviceInspectorProps {
  state: NetworkState;
  selection: Selection;
  onMutate: (fn: (draft: NetworkState) => void) => void;
  onDeleteSelected: () => void;
  onRunDhcp: (devId: string, ifId: string, mode: 'obtain' | 'renew' | 'release') => void;
  onConnectVpn: (pcId: string) => void;
  onDisconnectVpn: (pcId: string) => void;
  onOpenSubIfaceModal: (fwId: string) => void;
  onSelectTrafficSource: (devId: string) => void;
}

export const DeviceInspector: React.FC<DeviceInspectorProps> = ({
  state,
  selection,
  onMutate,
  onDeleteSelected,
  onRunDhcp,
  onConnectVpn,
  onDisconnectVpn,
  onOpenSubIfaceModal,
  onSelectTrafficSource,
}) => {
  const inputCls =
    'h-7 w-full min-w-0 rounded border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

  if (!selection) {
    return (
      <aside className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
        <h2 className="mb-2 font-display text-xs font-bold tracking-wider text-slate-500 uppercase dark:text-slate-400">
          Inspecteur
        </h2>
        <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          Cliquez sur un <b>équipement</b> (PC, pare-feu, switch, serveur, Internet) ou sur un{' '}
          <b>câble</b> du schéma pour modifier ses adresses IP, ses VLAN, ses services DHCP ou son{' '}
          <b>client VPN</b>.
        </p>
      </aside>
    );
  }

  if (selection.kind === 'link') {
    const link = state.links.find((l) => l.id === selection.id);
    if (!link) return null;
    const da = devById(state, link.a.dev);
    const db = devById(state, link.b.dev);
    const ia = ifaceById(da, link.a.iface);
    const ib = ifaceById(db, link.b.iface);
    return (
      <aside className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Cable className="h-4 w-4 text-sky-500" />
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Liaison câble
            </h2>
          </div>
          <button
            type="button"
            onClick={onDeleteSelected}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 text-xs font-medium text-rose-600 hover:bg-rose-500/20 dark:text-rose-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Débrancher
          </button>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
          <div>
            <b>{da?.name}</b> · {ia?.name}
          </div>
          <div className="my-1 text-slate-400">↕</div>
          <div>
            <b>{db?.name}</b> · {ib?.name}
          </div>
        </div>
      </aside>
    );
  }

  const d: Device | undefined = devById(state, selection.id);
  if (!d) return null;

  const firewallsWithVpn = state.devices.filter((x) => x.type === 'firewall');

  return (
    <aside className="max-h-[820px] space-y-4 overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            {d.type}
          </div>
          <input
            aria-label="Nom de l'équipement"
            value={d.name}
            onChange={(e) =>
              onMutate((draft) => {
                const target = devById(draft, d.id);
                if (target) target.name = e.target.value;
              })
            }
            className="mt-0.5 w-full rounded border border-transparent bg-transparent font-display text-sm font-bold text-slate-900 hover:border-slate-300 focus:border-sky-500 focus:bg-white focus:px-1.5 focus:outline-none dark:text-white dark:hover:border-slate-700 dark:focus:bg-slate-900"
          />
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {d.type !== 'switch' && (
            <button
              type="button"
              title="Utiliser comme source de paquet"
              onClick={() => onSelectTrafficSource(d.id)}
              className="h-7 rounded border border-sky-500/40 bg-sky-500/10 px-2 text-[11px] font-medium text-sky-700 hover:bg-sky-500/20 dark:text-sky-300"
            >
              Émettre
            </button>
          )}
          <button
            type="button"
            title="Supprimer cet équipement"
            onClick={onDeleteSelected}
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-rose-500/40 bg-rose-500/10 text-rose-600 hover:bg-rose-500/20 dark:text-rose-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* PC VPN Client Section */}
      {d.type === 'pc' && (
        <div className="space-y-2.5 rounded-lg border border-violet-500/30 bg-violet-500/5 p-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-violet-500" />
              <span className="text-xs font-bold text-slate-900 dark:text-white">
                Client VPN (poste distant)
              </span>
            </div>
            <label className="flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={!!d.vpnClient?.assigned}
                onChange={(e) =>
                  onMutate((draft) => {
                    const pc = devById(draft, d.id);
                    if (!pc) return;
                    if (!pc.vpnClient) pc.vpnClient = newPcVpnClient();
                    pc.vpnClient.assigned = e.target.checked;
                    if (!e.target.checked) pc.vpnClient.connected = false;
                  })
                }
              />
              Profil attribué
            </label>
          </div>

          {d.vpnClient?.assigned ? (
            <div className="space-y-2 text-xs">
              <div>
                <label className="mb-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
                  Pare-feu VPN cible
                </label>
                <select
                  className={inputCls}
                  value={d.vpnClient.fwId || ''}
                  onChange={(e) => {
                    const fwId = e.target.value;
                    onMutate((draft) => {
                      const pc = devById(draft, d.id);
                      const fw = devById(draft, fwId);
                      if (!pc?.vpnClient || !fw?.fw) return;
                      const listenIp = fwListenIpForVpn(fw) || '';
                      pc.vpnClient.fwId = fw.id;
                      pc.vpnClient.serverIp = listenIp;
                      pc.vpnClient.protocol = fw.fw.vpn.protocol;
                      pc.vpnClient.port = fw.fw.vpn.listenPort;
                      pc.vpnClient.splitTunnel = fw.fw.vpn.splitTunnel;
                      pc.vpnClient.routes = fw.fw.vpn.pushedSubnets;
                      pc.vpnClient.connected = false;
                    });
                  }}
                >
                  <option value="">— Sélectionner un pare-feu —</option>
                  {firewallsWithVpn.map((fw) => (
                    <option key={fw.id} value={fw.id}>
                      {fw.name} ({fwListenIpForVpn(fw) || 'sans IP'})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
                    IP serveur VPN
                  </label>
                  <input
                    className={`${inputCls} font-mono`}
                    value={d.vpnClient.serverIp}
                    onChange={(e) =>
                      onMutate((draft) => {
                        const pc = devById(draft, d.id);
                        if (pc?.vpnClient) pc.vpnClient.serverIp = e.target.value;
                      })
                    }
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
                    Protocole
                  </label>
                  <select
                    className={inputCls}
                    value={d.vpnClient.protocol}
                    onChange={(e) =>
                      onMutate((draft) => {
                        const pc = devById(draft, d.id);
                        const p = e.target.value as VpnProtocol;
                        if (pc?.vpnClient) {
                          pc.vpnClient.protocol = p;
                          pc.vpnClient.port = VPN_PROTO_INFO[p].defaultPort;
                        }
                      })
                    }
                  >
                    <option value="wireguard">WireGuard</option>
                    <option value="openvpn">OpenVPN</option>
                    <option value="ipsec">IPsec IKEv2</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
                    Clé (PSK)
                  </label>
                  <input
                    className={`${inputCls} font-mono`}
                    value={d.vpnClient.psk}
                    onChange={(e) =>
                      onMutate((draft) => {
                        const pc = devById(draft, d.id);
                        if (pc?.vpnClient) pc.vpnClient.psk = e.target.value;
                      })
                    }
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] text-slate-500 dark:text-slate-400">
                    IP tunnel (tun0)
                  </label>
                  <input
                    className={`${inputCls} font-mono`}
                    value={d.vpnClient.tunnelIp}
                    readOnly
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {d.vpnClient.connected
                    ? `Connecté · ${d.vpnClient.splitTunnel ? 'Split' : 'Full'}`
                    : 'Tunnel déconnecté'}
                </span>
                {d.vpnClient.connected ? (
                  <button
                    type="button"
                    onClick={() => onDisconnectVpn(d.id)}
                    className="inline-flex h-7 items-center gap-1 rounded-md bg-rose-600 px-2.5 text-[11px] font-semibold text-white hover:bg-rose-700"
                  >
                    <Unlock className="h-3 w-3" />
                    Déconnecter
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onConnectVpn(d.id)}
                    className="inline-flex h-7 items-center gap-1 rounded-md bg-violet-600 px-2.5 text-[11px] font-semibold text-white hover:bg-violet-700"
                  >
                    <Lock className="h-3 w-3" />
                    Connecter le VPN
                  </button>
                )}
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Activez « Profil attribué » ou attribuez ce PC depuis l’onglet <b>VPN</b> d’un pare-feu.
            </p>
          )}
        </div>
      )}

      {/* Switch Ports & Snooping */}
      {d.type === 'switch' && (
        <div className="space-y-3">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-900/60">
            <label className="flex cursor-pointer items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200">
              <span>DHCP Snooping (anti faux serveur)</span>
              <input
                type="checkbox"
                checked={!!d.snoop}
                onChange={(e) =>
                  onMutate((draft) => {
                    const sw = devById(draft, d.id);
                    if (sw) sw.snoop = e.target.checked;
                  })
                }
              />
            </label>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-500 uppercase dark:text-slate-400">
              Ports du switch
            </div>
            {d.ifaces.map((p) => {
              const link = state.links.find(
                (l) =>
                  (l.a.dev === d.id && l.a.iface === p.id) ||
                  (l.b.dev === d.id && l.b.iface === p.id)
              );
              const peerId = link
                ? link.a.dev === d.id
                  ? link.b.dev
                  : link.a.dev
                : null;
              const peer = peerId ? devById(state, peerId) : null;
              return (
                <div
                  key={p.id}
                  className="rounded-md border border-slate-200 p-2 text-xs dark:border-slate-800"
                >
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">
                      {p.name}{' '}
                      <span className="font-sans text-[11px] font-normal text-slate-400">
                        {peer ? `→ ${peer.name}` : '(libre)'}
                      </span>
                    </span>
                    <label className="flex items-center gap-1 text-[11px] text-slate-500">
                      <input
                        type="checkbox"
                        checked={p.up}
                        onChange={(e) =>
                          onMutate((draft) => {
                            const pp = ifaceById(devById(draft, d.id), p.id);
                            if (pp) pp.up = e.target.checked;
                          })
                        }
                      />
                      Up
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      className={inputCls}
                      value={p.mode}
                      onChange={(e) =>
                        onMutate((draft) => {
                          const pp = ifaceById(devById(draft, d.id), p.id);
                          if (pp) pp.mode = e.target.value as 'access' | 'trunk';
                        })
                      }
                    >
                      <option value="access">Access</option>
                      <option value="trunk">Trunk 802.1Q</option>
                    </select>
                    {p.mode === 'access' ? (
                      <select
                        className={inputCls}
                        value={p.vlan}
                        onChange={(e) =>
                          onMutate((draft) => {
                            const pp = ifaceById(devById(draft, d.id), p.id);
                            if (pp) pp.vlan = Number(e.target.value);
                          })
                        }
                      >
                        {state.vlans.map((v) => (
                          <option key={v.id} value={v.id}>
                            VLAN {v.id} ({v.name})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        className={`${inputCls} font-mono`}
                        value={p.allowed}
                        placeholder="10,20,30 ou all"
                        onChange={(e) =>
                          onMutate((draft) => {
                            const pp = ifaceById(devById(draft, d.id), p.id);
                            if (pp) pp.allowed = e.target.value;
                          })
                        }
                      />
                    )}
                  </div>
                  {d.snoop && (
                    <label className="mt-1.5 flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
                      <input
                        type="checkbox"
                        checked={p.trust}
                        onChange={(e) =>
                          onMutate((draft) => {
                            const pp = ifaceById(devById(draft, d.id), p.id);
                            if (pp) pp.trust = e.target.checked;
                          })
                        }
                      />
                      Port fiable (trusted DHCP)
                    </label>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Non-Switch Interfaces */}
      {d.type !== 'switch' && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-500 uppercase dark:text-slate-400">
              Interfaces réseau
            </span>
            {d.type === 'firewall' && (
              <button
                type="button"
                onClick={() => onOpenSubIfaceModal(d.id)}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-sky-600 hover:bg-sky-500/10 dark:text-sky-400"
              >
                <Plus className="h-3 w-3" />
                Sous-interface VLAN
              </button>
            )}
          </div>

          {d.ifaces.map((ifc) => (
            <div
              key={ifc.id}
              className="space-y-2 rounded-lg border border-slate-200 p-2.5 text-xs dark:border-slate-800"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-slate-800 dark:text-slate-100">
                  {ifc.name}
                  {ifc.tag ? ` (VLAN ${ifc.tag})` : ''}
                </span>
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1 text-[11px] text-slate-500">
                    <input
                      type="checkbox"
                      checked={ifc.up}
                      onChange={(e) =>
                        onMutate((draft) => {
                          const targetIf = ifaceById(devById(draft, d.id), ifc.id);
                          if (targetIf) targetIf.up = e.target.checked;
                        })
                      }
                    />
                    Up
                  </label>
                  {ifc.parent && (
                    <button
                      type="button"
                      onClick={() =>
                        onMutate((draft) => {
                          const dev = devById(draft, d.id);
                          if (dev) dev.ifaces = dev.ifaces.filter((x) => x.id !== ifc.id);
                        })
                      }
                      className="text-rose-500 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {d.type === 'pc' && (
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={ifc.dhcp}
                      onChange={(e) =>
                        onMutate((draft) => {
                          const targetIf = ifaceById(devById(draft, d.id), ifc.id);
                          if (targetIf) {
                            targetIf.dhcp = e.target.checked;
                            if (!e.target.checked) targetIf.lease = null;
                          }
                        })
                      }
                    />
                    Client DHCP automatique
                  </label>
                  {ifc.dhcp && (
                    <button
                      type="button"
                      onClick={() => onRunDhcp(d.id, ifc.id, 'obtain')}
                      className="inline-flex h-6 items-center gap-1 rounded bg-teal-600 px-2 text-[11px] font-medium text-white hover:bg-teal-700"
                    >
                      <KeyRound className="h-3 w-3" />
                      Obtenir (DORA)
                    </button>
                  )}
                </div>
              )}

              {ifc.dhcp && ifc.lease && (
                <div className="flex items-center justify-between rounded bg-teal-500/10 px-2 py-1 text-[11px] text-teal-700 dark:text-teal-300">
                  <span className="font-mono">Bail : {ifc.lease.t}s</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onRunDhcp(d.id, ifc.id, 'renew')}
                      className="rounded px-1.5 py-0.5 hover:bg-teal-500/20"
                    >
                      <RefreshCw className="inline h-3 w-3" /> Renouv.
                    </button>
                    <button
                      type="button"
                      onClick={() => onRunDhcp(d.id, ifc.id, 'release')}
                      className="rounded px-1.5 py-0.5 text-rose-500 hover:bg-rose-500/10"
                    >
                      Libérer
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-1.5">
                <div className="col-span-2">
                  <label className="mb-0.5 block text-[10px] text-slate-400">IPv4</label>
                  <input
                    className={`${inputCls} font-mono ${
                      ifc.ip && !validIp(ifc.ip) ? 'border-rose-500' : ''
                    }`}
                    value={ifc.ip}
                    disabled={ifc.dhcp}
                    placeholder="192.168.10.11"
                    onChange={(e) =>
                      onMutate((draft) => {
                        const targetIf = ifaceById(devById(draft, d.id), ifc.id);
                        if (targetIf) targetIf.ip = e.target.value;
                      })
                    }
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[10px] text-slate-400">Masque /</label>
                  <input
                    type="number"
                    min={0}
                    max={32}
                    disabled={ifc.dhcp}
                    className={`${inputCls} font-mono`}
                    value={ifc.prefix}
                    onChange={(e) =>
                      onMutate((draft) => {
                        const targetIf = ifaceById(devById(draft, d.id), ifc.id);
                        if (targetIf) targetIf.prefix = Number(e.target.value) || 24;
                      })
                    }
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="mb-0.5 block text-[10px] text-slate-400">MAC</label>
                  <input
                    className={`${inputCls} font-mono ${
                      !validMac(ifc.mac) ? 'border-rose-500' : ''
                    }`}
                    value={ifc.mac}
                    onChange={(e) =>
                      onMutate((draft) => {
                        const targetIf = ifaceById(devById(draft, d.id), ifc.id);
                        if (targetIf) targetIf.mac = e.target.value;
                      })
                    }
                  />
                </div>
                {d.type === 'firewall' && (
                  <div>
                    <label className="mb-0.5 block text-[10px] text-slate-400">Zone</label>
                    <select
                      className={inputCls}
                      value={ifc.zone}
                      onChange={(e) =>
                        onMutate((draft) => {
                          const targetIf = ifaceById(devById(draft, d.id), ifc.id);
                          if (targetIf) targetIf.zone = e.target.value;
                        })
                      }
                    >
                      {['-', ...(d.fw?.zones || [])].map((z) => (
                        <option key={z} value={z}>
                          {z}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Gateway, DNS, Open Ports (PC/Server/Cloud) */}
      {(d.type === 'pc' || d.type === 'server' || d.type === 'cloud') && (
        <div className="space-y-2 border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-0.5 block text-[10px] text-slate-400">Passerelle par défaut</label>
              <input
                className={`${inputCls} font-mono`}
                value={d.gw}
                placeholder="192.168.10.1"
                onChange={(e) =>
                  onMutate((draft) => {
                    const dev = devById(draft, d.id);
                    if (dev) dev.gw = e.target.value;
                  })
                }
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[10px] text-slate-400">Serveur DNS</label>
              <input
                className={`${inputCls} font-mono`}
                value={d.dns}
                placeholder="8.8.8.8"
                onChange={(e) =>
                  onMutate((draft) => {
                    const dev = devById(draft, d.id);
                    if (dev) dev.dns = e.target.value;
                  })
                }
              />
            </div>
          </div>

          {d.type !== 'cloud' && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-0.5 block text-[10px] text-slate-400">Ports TCP ouverts</label>
                <input
                  className={`${inputCls} font-mono`}
                  value={d.tcp}
                  placeholder="22,80,443"
                  onChange={(e) =>
                    onMutate((draft) => {
                      const dev = devById(draft, d.id);
                      if (dev) dev.tcp = e.target.value;
                    })
                  }
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[10px] text-slate-400">Ports UDP ouverts</label>
                <input
                  className={`${inputCls} font-mono`}
                  value={d.udp}
                  placeholder="53,67"
                  onChange={(e) =>
                    onMutate((draft) => {
                      const dev = devById(draft, d.id);
                      if (dev) dev.udp = e.target.value;
                    })
                  }
                />
              </div>
            </div>
          )}

          <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={d.ping}
              onChange={(e) =>
                onMutate((draft) => {
                  const dev = devById(draft, d.id);
                  if (dev) dev.ping = e.target.checked;
                })
              }
            />
            Répondre au Ping (ICMP Echo Reply)
          </label>
        </div>
      )}

      {/* Server DHCP Quick Config */}
      {d.type === 'server' && d.dhcp && (
        <div className="space-y-2 border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
              <Server className="h-3.5 w-3.5 text-teal-500" />
              Serveur DHCP
            </span>
            <input
              type="checkbox"
              checked={d.dhcp.enabled}
              onChange={(e) =>
                onMutate((draft) => {
                  const dev = devById(draft, d.id);
                  if (dev?.dhcp) dev.dhcp.enabled = e.target.checked;
                })
              }
            />
          </div>
          {d.dhcp.enabled && (
            <div className="space-y-2">
              {d.dhcp.pools.map((p) => (
                <div
                  key={p.id}
                  className="space-y-1.5 rounded border border-slate-200 p-2 dark:border-slate-800"
                >
                  <div className="flex items-center justify-between font-medium">
                    <span>{p.name}</span>
                    <button
                      type="button"
                      onClick={() =>
                        onMutate((draft) => {
                          const dev = devById(draft, d.id);
                          if (dev?.dhcp) {
                            dev.dhcp.pools = dev.dhcp.pools.filter((x) => x.id !== p.id);
                          }
                        })
                      }
                      className="text-rose-500"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    <input
                      className={`${inputCls} font-mono`}
                      value={p.start}
                      placeholder="Début"
                      onChange={(e) =>
                        onMutate((draft) => {
                          const pp = devById(draft, d.id)?.dhcp?.pools.find((x) => x.id === p.id);
                          if (pp) pp.start = e.target.value;
                        })
                      }
                    />
                    <input
                      className={`${inputCls} font-mono`}
                      value={p.end}
                      placeholder="Fin"
                      onChange={(e) =>
                        onMutate((draft) => {
                          const pp = devById(draft, d.id)?.dhcp?.pools.find((x) => x.id === p.id);
                          if (pp) pp.end = e.target.value;
                        })
                      }
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    <input
                      className={`${inputCls} font-mono`}
                      value={p.gw}
                      placeholder="Passerelle"
                      onChange={(e) =>
                        onMutate((draft) => {
                          const pp = devById(draft, d.id)?.dhcp?.pools.find((x) => x.id === p.id);
                          if (pp) pp.gw = e.target.value;
                        })
                      }
                    />
                    <input
                      type="number"
                      className={`${inputCls} font-mono`}
                      value={p.lease}
                      placeholder="Bail (s)"
                      onChange={(e) =>
                        onMutate((draft) => {
                          const pp = devById(draft, d.id)?.dhcp?.pools.find((x) => x.id === p.id);
                          if (pp) pp.lease = Math.max(10, Number(e.target.value) || 300);
                        })
                      }
                    />
                  </div>
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  onMutate((draft) => {
                    const dev = devById(draft, d.id);
                    if (!dev?.dhcp) return;
                    const ip0 = dev.ifaces[0]?.ip || '192.168.10.2';
                    const base = ip0.split('.').slice(0, 3).join('.');
                    dev.dhcp.pools.push(
                      dhcpPool({
                        name: 'LAN-POOL',
                        start: `${base}.100`,
                        end: `${base}.150`,
                        gw: `${base}.1`,
                        dns: '8.8.8.8',
                      })
                    );
                  })
                }
                className="inline-flex h-7 items-center gap-1 rounded bg-teal-600 px-2.5 text-[11px] font-medium text-white hover:bg-teal-700"
              >
                <Plus className="h-3 w-3" />
                Ajouter un pool
              </button>
              {d.dhcp.leases.length > 0 && (
                <div className="space-y-1 pt-1">
                  <div className="text-[10px] font-semibold text-slate-400 uppercase">
                    Baux actifs ({d.dhcp.leases.length})
                  </div>
                  {d.dhcp.leases.map((l) => (
                    <div
                      key={l.mac}
                      className="flex items-center justify-between font-mono text-[11px] text-slate-600 dark:text-slate-300"
                    >
                      <span>
                        {l.ip} ({l.host})
                      </span>
                      <span>{l.t}s</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Cloud Aliases */}
      {d.type === 'cloud' && (
        <div className="space-y-2 border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              Hôtes Internet simulés
            </span>
            <button
              type="button"
              onClick={() =>
                onMutate((draft) => {
                  const dev = devById(draft, d.id);
                  dev?.aliases.push({
                    ip: '1.1.1.1',
                    label: 'Cloudflare',
                    tcp: '80,443',
                    udp: '53',
                    ping: true,
                  });
                })
              }
              className="text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
            >
              + Hôte
            </button>
          </div>
          {d.aliases.map((a, idx) => (
            <div
              key={`${a.ip}-${idx}`}
              className="flex items-center justify-between rounded border border-slate-200 px-2 py-1.5 dark:border-slate-800"
            >
              <div className="min-w-0">
                <div className="truncate font-medium text-slate-800 dark:text-slate-100">
                  {a.label}
                </div>
                <div className="font-mono text-[11px] text-slate-500">{a.ip}</div>
              </div>
              <button
                type="button"
                onClick={() =>
                  onMutate((draft) => {
                    const dev = devById(draft, d.id);
                    if (dev) dev.aliases.splice(idx, 1);
                  })
                }
                className="text-rose-500"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Firewall quick badge */}
      {d.type === 'firewall' && (
        <div className="rounded-lg border border-orange-500/30 bg-orange-500/5 p-2.5 text-xs text-slate-600 dark:text-slate-300">
          <div className="flex items-center gap-1.5 font-semibold text-orange-600 dark:text-orange-400">
            <Shield className="h-3.5 w-3.5" />
            Pare-feu {state.activeFw === d.id ? 'actif dans le panneau' : ''}
          </div>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Configurez ses règles ACL, NAT, Routage, VPN et IPS dans le panneau ci-dessus.
          </p>
        </div>
      )}
    </aside>
  );
};
