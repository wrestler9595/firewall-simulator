import React, { useEffect, useMemo, useState } from 'react';
import {
  BookmarkCheck,
  CheckCircle2,
  Copy,
  Download,
  FolderOpen,
  HelpCircle,
  Layers,
  MonitorDown,
  Play,
  Plus,
  RefreshCw,
  Save,
  Table2,
  Terminal,
  Trash2,
  Trophy,
  X,
  XCircle,
} from 'lucide-react';
import type { Challenge, Device, NetworkState, SavedProject } from '../types/network';
import { newIface } from '../engine/labs';
import { buildChallenges, createHeadlessProbe } from '../engine/challenges';
import { cliText, devById, linkAt } from '../engine/simulator';

export type ModalType =
  | null
  | 'challenges'
  | 'matrix'
  | 'vlans'
  | 'cli'
  | 'saves'
  | 'desktop'
  | 'help'
  | { type: 'subiface'; fwId: string }
  | { type: 'cablepick'; devAId: string; devBId: string };

interface ModalsProps {
  modal: ModalType;
  state: NetworkState;
  activeFw: Device | null;
  savedProjects: SavedProject[];
  activeProjectName: string;
  lastSavedAt: string | null;
  onSaveProjectAs: (name: string) => void;
  onUpdateSavedProject: (id: string) => void;
  onLoadSavedProject: (id: string) => void;
  onDeleteSavedProject: (id: string) => void;
  onExportSavedProject: (project: SavedProject) => void;
  onClose: () => void;
  onMutate: (fn: (draft: NetworkState) => void) => void;
  onLoadLab: (labId: string) => void;
  onCreateCable: (devAId: string, ifAId: string, devBId: string, ifBId: string) => void;
  onToast: (msg: string, kind?: 'ok' | 'err' | 'info') => void;
}

const Shell: React.FC<{
  title: string;
  icon: React.ReactNode;
  onClose: () => void;
  maxWidth?: string;
  children: React.ReactNode;
}> = ({ title, icon, onClose, maxWidth = 'max-w-3xl', children }) => (
  <div
    className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
    onClick={onClose}
  >
    <div
      className={`flex max-h-[88vh] w-full ${maxWidth} flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
        <div className="flex items-center gap-2 font-display text-sm font-bold text-slate-900 dark:text-white">
          {icon}
          {title}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer"
          className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="overflow-y-auto p-5">{children}</div>
    </div>
  </div>
);

export const Modals: React.FC<ModalsProps> = ({
  modal,
  state,
  activeFw,
  savedProjects,
  activeProjectName,
  lastSavedAt,
  onSaveProjectAs,
  onUpdateSavedProject,
  onLoadSavedProject,
  onDeleteSavedProject,
  onExportSavedProject,
  onClose,
  onMutate,
  onLoadLab,
  onCreateCable,
  onToast,
}) => {
  const [challengeResults, setChallengeResults] = useState<
    Record<string, { label: string; ok: boolean }[]>
  >({});
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [matrixProto, setMatrixProto] = useState<'icmp' | 'http' | 'https' | 'ssh'>('https');
  const [matrixRows, setMatrixRows] = useState<
    { from: string; to: string; ok: boolean; note: string }[] | null
  >(null);
  const [matrixBusy, setMatrixBusy] = useState(false);

  const [newVlanId, setNewVlanId] = useState('40');
  const [newVlanName, setNewVlanName] = useState('VOIP');
  const [saveName, setSaveName] = useState(activeProjectName || 'Mon architecture réseau');

  const [subParent, setSubParent] = useState('');
  const [subVlan, setSubVlan] = useState('10');
  const [subIp, setSubIp] = useState('10.10.10.1');
  const [subPrefix, setSubPrefix] = useState('24');
  const [subZone, setSubZone] = useState('LAN');

  const [pickIfA, setPickIfA] = useState('');
  const [pickIfB, setPickIfB] = useState('');

  useEffect(() => {
    setMatrixRows(null);
    if (modal === 'saves') {
      setSaveName(activeProjectName || `Topologie ${new Date().toLocaleDateString('fr-FR')}`);
    }
  }, [modal, state, activeProjectName]);

  const challenges: Challenge[] = useMemo(
    () => buildChallenges(createHeadlessProbe(() => state)),
    [state]
  );

  if (!modal) return null;

  /* -------------------- CHALLENGES -------------------- */
  if (modal === 'challenges') {
    const verifyChallenge = async (c: Challenge) => {
      setCheckingId(c.id);
      const out: { label: string; ok: boolean }[] = [];
      for (const ck of c.checks) {
        try {
          out.push({ label: ck.label, ok: await ck.run() });
        } catch {
          out.push({ label: ck.label, ok: false });
        }
      }
      setChallengeResults((prev) => ({ ...prev, [c.id]: out }));
      setCheckingId(null);
      if (out.every((x) => x.ok)) {
        onToast(`Défi réussi : ${c.title}`, 'ok');
      } else {
        onToast('Certains tests ont échoué, vérifiez votre configuration.', 'err');
      }
    };

    return (
      <Shell
        title="Défis guidés (Labs 1 à 7)"
        icon={<Trophy className="h-4 w-4 text-amber-500" />}
        onClose={onClose}
        maxWidth="max-w-4xl"
      >
        <div className="space-y-3">
          {challenges.map((c) => {
            const res = challengeResults[c.id];
            const allOk = res && res.every((x) => x.ok);
            return (
              <div
                key={c.id}
                className={`rounded-lg border p-3.5 ${
                  allOk
                    ? 'border-emerald-500/40 bg-emerald-500/5'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {c.title}
                    </div>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{c.goal}</p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      <b>Indice :</b> {c.hint}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onLoadLab(c.lab);
                        onClose();
                      }}
                      className="h-7 rounded border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      Charger {c.lab}
                    </button>
                    <button
                      type="button"
                      disabled={checkingId === c.id}
                      onClick={() => verifyChallenge(c)}
                      className="inline-flex h-7 items-center gap-1 rounded bg-sky-600 px-2.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
                    >
                      <Play className="h-3 w-3" />
                      {checkingId === c.id ? 'Test…' : 'Vérifier'}
                    </button>
                  </div>
                </div>

                {res && (
                  <div className="mt-2.5 space-y-1 border-t border-slate-200 pt-2 dark:border-slate-800">
                    {res.map((r, i) => (
                      <div
                        key={i}
                        className={`flex items-center gap-2 text-xs ${
                          r.ok
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {r.ok ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>{r.label}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Shell>
    );
  }

  /* -------------------- MATRIX -------------------- */
  if (modal === 'matrix') {
    const runMatrix = async () => {
      setMatrixBusy(true);
      const probe = createHeadlessProbe(() => state);
      const sources = state.devices.filter((d) => d.type === 'pc' || d.type === 'server');
      const targets: { name: string; ip: string }[] = [];
      state.devices.forEach((d) => {
        if (d.type === 'cloud') {
          d.aliases.forEach((a) => targets.push({ name: `${a.label}`, ip: a.ip }));
        } else if (d.type === 'pc' || d.type === 'server') {
          const ip = d.ifaces.find((i) => i.ip)?.ip;
          if (ip) targets.push({ name: d.name, ip });
        }
      });

      const cfgMap = {
        icmp: { proto: 'icmp' as const, dport: 0 },
        http: { proto: 'tcp' as const, dport: 80 },
        https: { proto: 'tcp' as const, dport: 443 },
        ssh: { proto: 'tcp' as const, dport: 22 },
      }[matrixProto];

      const rows: { from: string; to: string; ok: boolean; note: string }[] = [];
      for (const s of sources) {
        for (const t of targets) {
          if (s.name === t.name) continue;
          const r = await probe.probe({
            from: s.name,
            dst: t.ip,
            proto: cfgMap.proto,
            dport: cfgMap.dport,
          });
          rows.push({
            from: s.name,
            to: `${t.name} (${t.ip})`,
            ok: !!(r.delivered && r.replied),
            note: r.delivered
              ? r.replied
                ? 'OK (aller-retour)'
                : r.reasonBack || 'Pas de réponse'
              : r.reason || 'Bloqué',
          });
        }
      }
      setMatrixRows(rows);
      setMatrixBusy(false);
    };

    return (
      <Shell
        title="Matrice d'accessibilité (test à sec sans modifier l’état)"
        icon={<Table2 className="h-4 w-4 text-sky-500" />}
        onClose={onClose}
        maxWidth="max-w-4xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400">Protocole testé :</span>
              <select
                value={matrixProto}
                onChange={(e) => setMatrixProto(e.target.value as any)}
                className="h-8 rounded border border-slate-300 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="https">HTTPS (TCP/443)</option>
                <option value="http">HTTP (TCP/80)</option>
                <option value="ssh">SSH (TCP/22)</option>
                <option value="icmp">Ping (ICMP)</option>
              </select>
            </div>
            <button
              type="button"
              disabled={matrixBusy}
              onClick={runMatrix}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-sky-600 px-3 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {matrixBusy ? 'Calcul…' : 'Calculer la matrice'}
            </button>
          </div>

          {matrixRows && (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="py-2 pr-3">Source</th>
                    <th className="py-2 px-3">Destination</th>
                    <th className="py-2 px-3">Statut</th>
                    <th className="py-2 pl-3">Détail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {matrixRows.map((row, idx) => (
                    <tr key={idx}>
                      <td className="py-1.5 pr-3 font-semibold">{row.from}</td>
                      <td className="py-1.5 px-3 font-mono">{row.to}</td>
                      <td className="py-1.5 px-3">
                        <span
                          className={`font-semibold ${
                            row.ok
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {row.ok ? 'AUTORISÉ' : 'BLOQUÉ'}
                        </span>
                      </td>
                      <td className="py-1.5 pl-3 text-slate-500 dark:text-slate-400">{row.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Shell>
    );
  }

  /* -------------------- VLANS -------------------- */
  if (modal === 'vlans') {
    return (
      <Shell
        title="Gestion des VLAN"
        icon={<Layers className="h-4 w-4 text-purple-500" />}
        onClose={onClose}
        maxWidth="max-w-lg"
      >
        <div className="space-y-4 text-xs">
          <div className="space-y-1.5">
            {state.vlans.map((v) => (
              <div
                key={v.id}
                className="flex items-center justify-between gap-2 rounded border border-slate-200 px-3 py-2 dark:border-slate-800"
              >
                <span className="font-mono font-bold">VLAN {v.id}</span>
                <input
                  value={v.name}
                  disabled={v.id === 1}
                  onChange={(e) =>
                    onMutate((d) => {
                      const vv = d.vlans.find((x) => x.id === v.id);
                      if (vv) vv.name = e.target.value;
                    })
                  }
                  className="h-7 flex-1 rounded border border-slate-300 bg-white px-2 text-xs disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900"
                />
                {v.id !== 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      onMutate((d) => {
                        d.vlans = d.vlans.filter((x) => x.id !== v.id);
                      })
                    }
                    className="text-rose-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="flex items-center gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <input
              type="number"
              min={2}
              max={4094}
              value={newVlanId}
              onChange={(e) => setNewVlanId(e.target.value)}
              className="h-8 w-20 rounded border border-slate-300 bg-white px-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
              placeholder="ID"
            />
            <input
              value={newVlanName}
              onChange={(e) => setNewVlanName(e.target.value)}
              className="h-8 flex-1 rounded border border-slate-300 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              placeholder="Nom du VLAN"
            />
            <button
              type="button"
              onClick={() => {
                const id = Number(newVlanId);
                if (!id || id < 2 || id > 4094 || state.vlans.some((x) => x.id === id)) {
                  onToast('ID VLAN invalide ou déjà existant.', 'err');
                  return;
                }
                onMutate((d) => {
                  d.vlans.push({ id, name: newVlanName.trim() || `VLAN${id}` });
                });
                onToast(`VLAN ${id} ajouté.`, 'ok');
              }}
              className="inline-flex h-8 items-center gap-1 rounded bg-sky-600 px-3 font-medium text-white hover:bg-sky-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Ajouter
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  /* -------------------- SUBINTERFACE CREATOR -------------------- */
  if (typeof modal === 'object' && modal.type === 'subiface') {
    const fw = devById(state, modal.fwId);
    if (!fw) return null;
    const physIfs = fw.ifaces.filter((i) => !i.parent);
    const parentId = physIfs.some((i) => i.id === subParent) ? subParent : physIfs[0]?.id || '';
    const parentIf = physIfs.find((i) => i.id === parentId);
    const zonesList = fw.fw?.zones && fw.fw.zones.length > 0 ? fw.fw.zones : ['LAN'];
    const resolvedSubZone = zonesList.includes(subZone) ? subZone : zonesList[0];

    return (
      <Shell
        title={`Ajouter une sous-interface 802.1Q sur ${fw.name}`}
        icon={<Layers className="h-4 w-4 text-purple-500" />}
        onClose={onClose}
        maxWidth="max-w-md"
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block text-[11px] text-slate-500">Interface parente</label>
            <select
              value={parentId}
              onChange={(e) => setSubParent(e.target.value)}
              className="h-8 w-full rounded border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-slate-900"
            >
              {physIfs.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-[11px] text-slate-500">Tag VLAN 802.1Q</label>
              <select
                value={subVlan}
                onChange={(e) => setSubVlan(e.target.value)}
                className="h-8 w-full rounded border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-slate-900"
              >
                {state.vlans.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.id} ({v.name})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-500">Zone pare-feu</label>
              <select
                value={resolvedSubZone}
                onChange={(e) => setSubZone(e.target.value)}
                className="h-8 w-full rounded border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-slate-900"
              >
                {zonesList.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label className="mb-1 block text-[11px] text-slate-500">Adresse IPv4</label>
              <input
                value={subIp}
                onChange={(e) => setSubIp(e.target.value)}
                className="h-8 w-full rounded border border-slate-300 bg-white px-2 font-mono dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-500">Préfixe /</label>
              <input
                type="number"
                value={subPrefix}
                onChange={(e) => setSubPrefix(e.target.value)}
                className="h-8 w-full rounded border border-slate-300 bg-white px-2 font-mono dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!parentIf) return;
              const tag = Number(subVlan);
              onMutate((draft) => {
                const f = devById(draft, fw.id);
                if (!f) return;
                f.ifaces.push(
                  newIface(`${parentIf.name}.${tag}`, {
                    parent: parentIf.id,
                    tag,
                    ip: subIp.trim(),
                    prefix: Number(subPrefix) || 24,
                    zone: resolvedSubZone,
                  })
                );
              });
              onToast(`Sous-interface ${parentIf.name}.${tag} créée.`, 'ok');
              onClose();
            }}
            className="h-8 w-full rounded-md bg-sky-600 font-semibold text-white hover:bg-sky-700"
          >
            Créer la sous-interface
          </button>
        </div>
      </Shell>
    );
  }

  /* -------------------- CABLE PORT PICKER -------------------- */
  if (typeof modal === 'object' && modal.type === 'cablepick') {
    const devA = devById(state, modal.devAId);
    const devB = devById(state, modal.devBId);
    if (!devA || !devB) return null;
    const freeA = devA.ifaces.filter((i) => !i.parent && !linkAt(state, devA, i.id));
    const freeB = devB.ifaces.filter((i) => !i.parent && !linkAt(state, devB, i.id));
    const selA = freeA.some((i) => i.id === pickIfA) ? pickIfA : freeA[0]?.id || '';
    const selB = freeB.some((i) => i.id === pickIfB) ? pickIfB : freeB[0]?.id || '';

    return (
      <Shell
        title={`Câbler ${devA.name} ↔ ${devB.name}`}
        icon={<Plus className="h-4 w-4 text-sky-500" />}
        onClose={onClose}
        maxWidth="max-w-md"
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-medium">Port sur {devA.name}</label>
            <select
              value={selA}
              onChange={(e) => setPickIfA(e.target.value)}
              className="h-8 w-full rounded border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-slate-900"
            >
              {freeA.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} {i.ip ? `(${i.ip})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block font-medium">Port sur {devB.name}</label>
            <select
              value={selB}
              onChange={(e) => setPickIfB(e.target.value)}
              className="h-8 w-full rounded border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-slate-900"
            >
              {freeB.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} {i.ip ? `(${i.ip})` : ''}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            disabled={!selA || !selB}
            onClick={() => {
              onCreateCable(devA.id, selA, devB.id, selB);
              onClose();
            }}
            className="h-8 w-full rounded-md bg-sky-600 font-semibold text-white hover:bg-sky-700 disabled:opacity-45"
          >
            Raccorder le câble
          </button>
        </div>
      </Shell>
    );
  }

  /* -------------------- CLI -------------------- */
  if (modal === 'cli') {
    const txt = activeFw ? cliText(activeFw) : 'Aucun pare-feu sélectionné.';
    return (
      <Shell
        title={`Configuration CLI – ${activeFw?.name || ''}`}
        icon={<Terminal className="h-4 w-4 text-sky-500" />}
        onClose={onClose}
      >
        <div className="space-y-3">
          <pre className="max-h-[55vh] overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-emerald-300">
            {txt}
          </pre>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(txt);
              onToast('Configuration CLI copiée.', 'ok');
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-sky-600 px-3 text-xs font-semibold text-white hover:bg-sky-700"
          >
            <Copy className="h-3.5 w-3.5" />
            Copier dans le presse-papiers
          </button>
        </div>
      </Shell>
    );
  }

  /* -------------------- SAVED PROJECTS -------------------- */
  if (modal === 'saves') {
    return (
      <Shell
        title="Mes sauvegardes & Projets locaux"
        icon={<BookmarkCheck className="h-4 w-4 text-indigo-400" />}
        onClose={onClose}
      >
        <div className="space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
            <span>
              Sauvegarde automatique active dans le navigateur (
              <b>{state.devices.length}</b> équipements, <b>{state.links.length}</b> câbles).
            </span>
            {lastSavedAt && (
              <span className="font-mono text-emerald-600 dark:text-emerald-400">
                Dernier enregistrement : {lastSavedAt}
              </span>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!saveName.trim()) {
                onToast('Donnez un nom à votre sauvegarde.', 'err');
                return;
              }
              onSaveProjectAs(saveName.trim());
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              placeholder="Nom de la sauvegarde (ex: Lab DMZ + VPN)"
              className="h-8 min-w-[220px] flex-1 rounded-md border border-slate-300 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
            />
            <button
              type="submit"
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-sky-600 px-3 text-xs font-semibold text-white hover:bg-sky-700 whitespace-nowrap"
            >
              <Save className="h-3.5 w-3.5" />
              Enregistrer un nouveau projet
            </button>
          </form>

          {savedProjects.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 py-8 text-center text-slate-400 dark:border-slate-700">
              Aucun projet nommé pour l’instant. Enregistrez votre configuration ci-dessus pour
              pouvoir la recharger à tout moment.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {savedProjects.map((p) => {
                const fws = p.state.devices.filter((d) => d.type === 'firewall').length;
                return (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-3 bg-white px-3.5 py-2.5 dark:bg-slate-900/50"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-white">{p.name}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                        {new Date(p.savedAt).toLocaleString('fr-FR')} · {p.state.devices.length}{' '}
                        équip. · {p.state.links.length} liens · {fws} pare-feu
                        {p.syslogs?.length ? ` · ${p.syslogs.length} logs` : ''}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onLoadSavedProject(p.id);
                          onClose();
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded bg-sky-600 px-2.5 text-[11px] font-semibold text-white hover:bg-sky-700"
                      >
                        <FolderOpen className="h-3 w-3" />
                        Charger
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateSavedProject(p.id)}
                        title="Écraser cette sauvegarde avec l'état actuel"
                        className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 px-2 text-[11px] text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Mettre à jour
                      </button>
                      <button
                        type="button"
                        onClick={() => onExportSavedProject(p)}
                        title="Exporter ce projet en .json"
                        className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 px-2 text-[11px] text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <Download className="h-3 w-3" />
                        JSON
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSavedProject(p.id)}
                        aria-label={`Supprimer ${p.name}`}
                        className="inline-flex h-7 items-center rounded border border-rose-500/30 px-2 text-rose-500 hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Shell>
    );
  }

  /* -------------------- DESKTOP ELECTRON -------------------- */
  if (modal === 'desktop') {
    return (
      <Shell
        title="Application Desktop Native (.exe Windows / macOS / Linux)"
        icon={<MonitorDown className="h-4 w-4 text-emerald-500" />}
        onClose={onClose}
      >
        <div className="space-y-4 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-200">
            <b>Note importante :</b> l’aperçu en ligne fonctionne dans un conteneur Linux sans
            environnement Windows/Wine : un binaire <code>.exe</code> ne peut pas être compilé
            directement sur ce serveur cloud, mais tout le projet Electron prêt à compiler est inclus.
          </div>

          <p>
            Le dépôt inclut la configuration complète <b>Electron + electron-builder</b> (
            <code>electron/main.cjs</code>, <code>electron/preload.cjs</code>,{' '}
            <code>electron-builder.yml</code>), un script 1-clic <code>build-windows.bat</code> et
            un workflow GitHub Actions <code>.github/workflows/build-desktop.yml</code>.
          </p>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-2 font-semibold text-slate-900 dark:text-white">
              Option 1 — Sur votre PC Windows (script automatique ou commandes) :
            </div>
            <pre className="overflow-x-auto font-mono text-[11px] text-sky-700 dark:text-sky-300">
{`# Double-cliquez sur build-windows.bat, ou exécutez :
npm install
npm install -D electron electron-builder
npm run dist:win     # Génère release/NetSim Firewall Lab Setup.exe + portable`}
            </pre>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-1.5 font-semibold text-slate-900 dark:text-white">
              Option 2 — Compilation automatique dans le cloud (GitHub Actions) :
            </div>
            <p className="text-[11px]">
              Poussez ce projet sur un dépôt GitHub puis lancez l’action{' '}
              <b>Build Desktop Executables</b> dans l’onglet <b>Actions</b> : GitHub compile et
              fournit en téléchargement le véritable <code>.exe</code> Windows, le <code>.dmg</code>{' '}
              macOS et l’<code>.AppImage</code> Linux.
            </p>
          </div>
        </div>
      </Shell>
    );
  }

  /* -------------------- HELP -------------------- */
  return (
    <Shell
      title="Guide rapide – NetSim Firewall Lab"
      icon={<HelpCircle className="h-4 w-4 text-sky-500" />}
      onClose={onClose}
    >
      <div className="space-y-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
        <div>
          <b className="text-slate-900 dark:text-white">1. Pare-feu à zones & ACL :</b> Chaque
          interface appartient à une zone (<code>LAN</code>, <code>DMZ</code>, <code>INTERNET</code>,{' '}
          <code>VPN</code>…). Les règles sont évaluées de haut en bas jusqu’à la règle implicite finale.
        </div>
        <div>
          <b className="text-slate-900 dark:text-white">2. Stateful vs Stateless :</b> En mode{' '}
          <b>Stateful</b>, la table d’états mémorise la session aller et autorise automatiquement la
          réponse retour. En <b>Stateless</b>, il faut écrire une règle aller et une règle retour.
        </div>
        <div>
          <b className="text-slate-900 dark:text-white">3. VPN Client-to-Site :</b> Activez le serveur
          VPN dans l’onglet <b>VPN</b> du pare-feu (WireGuard, OpenVPN ou IPsec), attribuez un client à
          un PC, puis connectez le tunnel depuis l’inspecteur du PC. Les paquets chiffrés entrent dans la
          zone <b>VPN</b>.
        </div>
        <div>
          <b className="text-slate-900 dark:text-white">4. Routage & Longest Prefix Match :</b>{' '}
          L’onglet <b>Routage</b> affiche les réseaux directement connectés et diagnostique la
          joignabilité du prochain saut de chaque route statique.
        </div>
        <div>
          <b className="text-slate-900 dark:text-white">5. Raccourcis clavier :</b>{' '}
          <code>Espace</code> (étape suivante), <code>Échap</code> (annuler câblage),{' '}
          <code>Suppr</code> (supprimer l’élément sélectionné), <code>Ctrl+Z / Ctrl+Y</code>{' '}
          (annuler/rétablir).
        </div>
      </div>
    </Shell>
  );
};
