import React, { useMemo, useState } from 'react';
import {
  Copy,
  Download,
  Lock,
  Search,
  StepForward,
  Trash2,
} from 'lucide-react';
import type {
  Device,
  ExplainEntry,
  ExplainKind,
  NetworkState,
  SimStats,
  SyslogEntry,
  SyslogKind,
} from '../types/network';
import {
  formatSyslogsCsv,
  formatSyslogsText,
  triggerBlobDownload,
} from '../utils/exportUtils';

interface ConsolePanelsProps {
  state: NetworkState;
  activeFw: Device | null;
  explains: ExplainEntry[];
  syslogs: SyslogEntry[];
  stats: SimStats;
  waitingStep: boolean;
  onNextStep: () => void;
  onClearConn: () => void;
  onClearExplain: () => void;
  onClearLog: () => void;
  onDisconnectVpn: (pcId: string) => void;
  onSelectHost?: (hostName: string) => void;
  onToast?: (msg: string, kind?: 'ok' | 'err' | 'info') => void;
}

const EXPLAIN_ACCENT: Record<ExplainKind, string> = {
  ok: 'border-emerald-500/35 bg-emerald-500/5',
  drop: 'border-rose-500/35 bg-rose-500/5',
  ips: 'border-orange-500/35 bg-orange-500/5',
  nat: 'border-cyan-500/35 bg-cyan-500/5',
  info: 'border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900/50',
  l2: 'border-sky-500/35 bg-sky-500/5',
  warn: 'border-amber-500/35 bg-amber-500/5',
  done: 'border-emerald-500/50 bg-emerald-500/10',
  state: 'border-indigo-500/35 bg-indigo-500/5',
  vpn: 'border-violet-500/40 bg-violet-500/10',
};

const SYSLOG_COLOR: Record<SyslogKind, string> = {
  allow: 'text-emerald-600 dark:text-emerald-400',
  drop: 'text-rose-600 dark:text-rose-400',
  ips: 'text-orange-600 dark:text-orange-400',
  nat: 'text-cyan-600 dark:text-cyan-400',
  info: 'text-sky-600 dark:text-sky-300',
  warn: 'text-amber-600 dark:text-amber-300',
  vpn: 'text-violet-600 dark:text-violet-400',
};

const LOG_LEVELS: { id: 'all' | SyslogKind; label: string }[] = [
  { id: 'all', label: 'Tout' },
  { id: 'allow', label: 'Allow' },
  { id: 'drop', label: 'Drop' },
  { id: 'ips', label: 'IPS' },
  { id: 'nat', label: 'NAT' },
  { id: 'vpn', label: 'VPN' },
  { id: 'warn', label: 'Warn' },
  { id: 'info', label: 'Info' },
];

export const ConsolePanels: React.FC<ConsolePanelsProps> = ({
  state,
  activeFw,
  explains,
  syslogs,
  stats,
  waitingStep,
  onNextStep,
  onClearConn,
  onClearExplain,
  onClearLog,
  onDisconnectVpn,
  onSelectHost,
  onToast,
}) => {
  const [logFilter, setLogFilter] = useState<'all' | SyslogKind>('all');
  const [hostFilter, setHostFilter] = useState<string>('all');
  const [logQuery, setLogQuery] = useState('');

  const conns = activeFw?.fw?.conn || [];
  const connectedVpns = state.devices.filter(
    (d) => d.type === 'pc' && d.vpnClient?.connected
  );

  const availableHosts = useMemo(() => {
    const set = new Set<string>();
    syslogs.forEach((l) => {
      if (l.host) set.add(l.host);
    });
    return Array.from(set).sort();
  }, [syslogs]);

  const filteredLogs = useMemo(() => {
    const q = logQuery.trim().toLowerCase();
    return syslogs.filter((l) => {
      if (logFilter !== 'all' && l.kind !== logFilter) return false;
      if (hostFilter !== 'all' && l.host !== hostFilter) return false;
      if (q && !`${l.host} ${l.msg} ${l.kind}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [syslogs, logFilter, hostFilter, logQuery]);

  const downloadLogs = (format: 'log' | 'csv') => {
    const target = filteredLogs.length ? filteredLogs : syslogs;
    if (target.length === 0) {
      onToast?.('Aucun log à exporter.', 'info');
      return;
    }
    if (format === 'csv') {
      const csv = '\uFEFF' + formatSyslogsCsv(target);
      triggerBlobDownload(
        new Blob([csv], { type: 'text/csv;charset=utf-8' }),
        `netsim-syslog-${Date.now()}.csv`
      );
      onToast?.('Journaux Syslog exportés en CSV.', 'ok');
    } else {
      const txt = formatSyslogsText(target);
      triggerBlobDownload(
        new Blob([txt], { type: 'text/plain;charset=utf-8' }),
        `netsim-syslog-${Date.now()}.log`
      );
      onToast?.('Journaux Syslog téléchargés (.log).', 'ok');
    }
  };

  const copyLogs = () => {
    const target = filteredLogs.length ? filteredLogs : syslogs;
    if (target.length === 0) {
      onToast?.('Aucun log à copier.', 'info');
      return;
    }
    navigator.clipboard?.writeText(formatSyslogsText(target));
    onToast?.(`${target.length} ligne(s) Syslog copiée(s).`, 'ok');
  };

  const hasActiveFilter = logFilter !== 'all' || hostFilter !== 'all' || logQuery.trim() !== '';

  return (
    <section className="grid gap-4 lg:grid-cols-3">
      {/* Column 1: Conntrack & Active VPN Tunnels */}
      <div className="flex h-[350px] flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <h3 className="font-display text-xs font-bold tracking-wider text-slate-700 uppercase dark:text-slate-200">
              Table d’états & VPN
            </h3>
            <span className="font-mono text-[11px] tabular-nums text-slate-500">
              {conns.length} flux · {connectedVpns.length} VPN
            </span>
          </div>
          <button
            type="button"
            onClick={onClearConn}
            className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Trash2 className="h-3 w-3" />
            Vider
          </button>
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto p-3 text-xs">
          {connectedVpns.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold text-violet-500 uppercase">
                Tunnels VPN actifs
              </div>
              {connectedVpns.map((pc) => (
                <div
                  key={pc.id}
                  className="flex items-center justify-between rounded-md border border-violet-500/35 bg-violet-500/10 px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-semibold text-violet-800 dark:text-violet-200">
                      <Lock className="h-3 w-3" />
                      {pc.name}
                    </div>
                    <div className="font-mono text-[11px] text-violet-600 dark:text-violet-300">
                      tun0: {pc.vpnClient!.tunnelIp} → {pc.vpnClient!.serverIp}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDisconnectVpn(pc.id)}
                    className="rounded px-2 py-0.5 text-[11px] font-medium text-rose-500 hover:bg-rose-500/10"
                  >
                    Couper
                  </button>
                </div>
              ))}
            </div>
          )}

          {conns.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              Aucune session active dans la table conntrack de{' '}
              <b>{activeFw?.name || 'Pare-feu'}</b>.
            </div>
          ) : (
            <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 text-left text-[10px] text-slate-400 dark:border-slate-800">
                  <th className="py-1">Proto</th>
                  <th className="py-1">Flux</th>
                  <th className="py-1">État</th>
                  <th className="py-1 text-right">TTL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {conns.map((c) => (
                  <tr key={c.id}>
                    <td className="py-1.5 pr-1 font-semibold uppercase text-sky-600 dark:text-sky-400">
                      {c.proto}
                    </td>
                    <td className="py-1.5 pr-1 text-slate-700 dark:text-slate-200">
                      <div>
                        {c.orig.src}:{c.orig.sport} → {c.orig.dst}:{c.orig.dport}
                      </div>
                      {c.natted && (
                        <div className="text-[10px] text-cyan-600 dark:text-cyan-400">
                          NAT: {c.xlat.src}:{c.xlat.sport} → {c.xlat.dst}:{c.xlat.dport}
                        </div>
                      )}
                    </td>
                    <td className="py-1.5 pr-1 text-emerald-600 dark:text-emerald-400">
                      {c.state}
                    </td>
                    <td className="py-1.5 text-right text-slate-500">{c.ttl}s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Column 2: Step-by-step Explanation */}
      <div className="flex h-[350px] flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
          <h3 className="font-display text-xs font-bold tracking-wider text-slate-700 uppercase dark:text-slate-200">
            Explication pas à pas
          </h3>
          <div className="flex items-center gap-1">
            {waitingStep && (
              <button
                type="button"
                onClick={onNextStep}
                className="inline-flex h-6 items-center gap-1 rounded bg-emerald-600 px-2 text-[11px] font-semibold text-white hover:bg-emerald-700"
              >
                <StepForward className="h-3 w-3" />
                Suivante
              </button>
            )}
            <button
              type="button"
              onClick={onClearExplain}
              className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Effacer
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto p-3">
          {explains.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              Envoyez un paquet ou lancez un scénario pour suivre le raisonnement du réseau étape par étape.
            </div>
          ) : (
            explains.map((ex) => (
              <div
                key={ex.id}
                className={`rounded-lg border px-3 py-2 text-xs ${EXPLAIN_ACCENT[ex.kind]}`}
              >
                <div
                  className="font-semibold text-slate-900 dark:text-white"
                  dangerouslySetInnerHTML={{ __html: ex.title }}
                />
                {ex.body && (
                  <div
                    className="mt-1 leading-relaxed text-slate-600 dark:text-slate-300"
                    dangerouslySetInnerHTML={{ __html: ex.body }}
                  />
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Column 3: Syslog */}
      <div className="flex h-[350px] flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-2 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <h3 className="font-display text-xs font-bold tracking-wider text-slate-700 uppercase dark:text-slate-200">
              Syslog
            </h3>
            <span className="font-mono text-[10px] tabular-nums text-slate-500">
              {stats.sent} tx · <span className="text-emerald-500">{stats.ok} ok</span> ·{' '}
              <span className="text-rose-500">{stats.blocked} drop</span> ·{' '}
              <span className="text-orange-500">{stats.ips} ips</span>
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={copyLogs}
              title="Copier les logs filtrés"
              className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Copy className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => downloadLogs('log')}
              title="Télécharger les logs (.log)"
              className="inline-flex h-6 items-center gap-1 rounded px-1.5 font-mono text-[10px] font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Download className="h-3 w-3" />
              LOG
            </button>
            <button
              type="button"
              onClick={() => downloadLogs('csv')}
              title="Exporter les logs en tableau CSV"
              className="inline-flex h-6 items-center gap-1 rounded px-1.5 font-mono text-[10px] font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              CSV
            </button>
            <button
              type="button"
              onClick={onClearLog}
              className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Effacer
            </button>
          </div>
        </div>

        {/* Filter bar */}
        <div className="space-y-1.5 border-b border-slate-200 bg-slate-50/70 px-3 py-1.5 dark:border-slate-800 dark:bg-slate-900/40">
          <div className="flex flex-wrap items-center gap-1">
            {LOG_LEVELS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setLogFilter(f.id)}
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase whitespace-nowrap ${
                  logFilter === f.id
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-500 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <select
              aria-label="Filtrer les logs par équipement"
              value={hostFilter}
              onChange={(e) => setHostFilter(e.target.value)}
              className="h-6 max-w-[130px] rounded border border-slate-300 bg-white px-1.5 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <option value="all">Tous les hôtes</option>
              {availableHosts.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1.5 left-1.5 h-3 w-3 text-slate-400" />
              <input
                value={logQuery}
                onChange={(e) => setLogQuery(e.target.value)}
                placeholder="Rechercher IP, port, règle…"
                className="h-6 w-full rounded border border-slate-300 bg-white pr-1.5 pl-5 text-[11px] dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <span className="font-mono text-[10px] tabular-nums text-slate-400 whitespace-nowrap">
              {filteredLogs.length}/{syslogs.length}
            </span>
          </div>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto p-2.5 font-mono text-[11px]">
          {filteredLogs.length === 0 ? (
            <div className="py-8 text-center font-sans text-xs text-slate-400">
              {syslogs.length === 0 ? (
                'Aucun événement journalisé.'
              ) : (
                <div className="space-y-2">
                  <div>Aucun log ne correspond aux filtres actifs.</div>
                  {hasActiveFilter && (
                    <button
                      type="button"
                      onClick={() => {
                        setLogFilter('all');
                        setHostFilter('all');
                        setLogQuery('');
                      }}
                      className="rounded border border-slate-300 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      Réinitialiser les filtres
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            filteredLogs.map((l) => (
              <div
                key={l.id}
                className="flex items-start gap-1.5 rounded px-1 py-0.5 leading-snug text-slate-700 hover:bg-slate-100/70 dark:text-slate-300 dark:hover:bg-slate-800/40"
              >
                <span className="shrink-0 tabular-nums text-slate-400">{l.ts}</span>
                <span className={`shrink-0 font-bold uppercase ${SYSLOG_COLOR[l.kind]}`}>
                  [{l.kind}]
                </span>
                {onSelectHost ? (
                  <button
                    type="button"
                    onClick={() => onSelectHost(l.host)}
                    title={`Sélectionner ${l.host} sur le schéma`}
                    className="shrink-0 font-semibold text-slate-900 underline-offset-2 hover:text-sky-500 hover:underline dark:text-white"
                  >
                    {l.host}
                  </button>
                ) : (
                  <span className="shrink-0 font-semibold text-slate-900 dark:text-white">
                    {l.host}
                  </span>
                )}
                <span className="min-w-0 break-words">{l.msg}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
};

