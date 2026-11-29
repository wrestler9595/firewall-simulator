import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ConfigTab,
  Device,
  DeviceType,
  ExplainEntry,
  NetworkState,
  Packet,
  ProjectExportBundle,
  SavedProject,
  Selection,
  SimStats,
  SyslogEntry,
  TrafficFormState,
} from './types/network';
import { PORTS, uid } from './engine/ip';
import { LABS, mkDevice, normalizeState } from './engine/labs';
import {
  curFwOf,
  devById,
  devByName,
  hostIps,
  linkAt,
  NetworkSimulator,
  wipeConn,
} from './engine/simulator';
import {
  buildProjectExportBundle,
  exportTopologyPdf,
  exportTopologyPng,
  parseImportedProject,
  triggerBlobDownload,
} from './utils/exportUtils';
import { HeaderBar } from './components/HeaderBar';
import { FirewallConfigPanel } from './components/FirewallConfigPanel';
import { QuickScenarioId, TrafficGenerator } from './components/TrafficGenerator';
import { AnimatedPacket, BoomFx, TopologyCanvas } from './components/TopologyCanvas';
import { DeviceInspector } from './components/DeviceInspector';
import { ConsolePanels } from './components/ConsolePanels';
import { Modals, ModalType } from './components/Modals';

const STORAGE_KEY = 'netsim-fw-lab-v2';
const SAVES_KEY = 'netsim-saved-projects-v1';

function loadSavedProjects(): SavedProject[] {
  try {
    const raw = localStorage.getItem(SAVES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p) => p && typeof p.id === 'string' && typeof p.name === 'string' && p.state
    );
  } catch {
    return [];
  }
}

function loadInitialState(): NetworkState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.devices) && parsed.devices.length) {
        return normalizeState(parsed);
      }
    }
  } catch {
    // ignore corrupted storage
  }
  return normalizeState(LABS[0].build());
}

function defaultFormForState(st: NetworkState): TrafficFormState {
  const pc =
    st.devices.find((d) => d.type === 'pc') ||
    st.devices.find((d) => d.type !== 'switch') ||
    null;
  const ips = pc ? hostIps(pc) : [];
  const srv = st.devices.find((d) => d.type === 'server');
  const srvIp = srv?.ifaces.find((i) => i.ip)?.ip || '93.184.216.34';
  return {
    dev: pc?.id || null,
    srcIp: ips[0]?.ip || '',
    dst: srvIp === '192.168.10.10' ? '192.168.10.10' : '93.184.216.34',
    proto: 'tcp',
    dport: '443',
    flags: 'SYN',
    content: 'normal',
    auto: true,
  };
}

function snapshotWithoutConn(st: NetworkState): string {
  const copy: NetworkState = JSON.parse(JSON.stringify(st));
  wipeConn(copy);
  return JSON.stringify(copy);
}

export default function App() {
  const [state, setState] = useState<NetworkState>(loadInitialState);
  const stateRef = useRef<NetworkState>(state);
  stateRef.current = state;

  const [selectedLab, setSelectedLab] = useState<string>('lab1');
  const [tab, setTab] = useState<ConfigTab>('acl');
  const [selection, setSelection] = useState<Selection>(null);
  const [form, setForm] = useState<TrafficFormState>(() => defaultFormForState(state));

  const [cableMode, setCableMode] = useState(false);
  const [cableStartDevId, setCableStartDevId] = useState<string | null>(null);

  const [speed, setSpeed] = useState(1);
  const speedRef = useRef(1);
  speedRef.current = speed;

  const [stepMode, setStepMode] = useState(false);
  const stepModeRef = useRef(false);
  stepModeRef.current = stepMode;

  const [waitingStep, setWaitingStep] = useState(false);
  const stepResolverRef = useRef<(() => void) | null>(null);

  const [simBusy, setSimBusy] = useState(false);
  const simBusyRef = useRef(false);

  const [animatedPkt, setAnimatedPkt] = useState<AnimatedPacket | null>(null);
  const [flashMap, setFlashMap] = useState<Record<string, string>>({});
  const [booms, setBooms] = useState<BoomFx[]>([]);

  const [explains, setExplains] = useState<ExplainEntry[]>([
    {
      id: uid('ex'),
      kind: 'info',
      title: 'Bienvenue dans NetSim Firewall Lab',
      body: LABS[0].intro,
    },
  ]);
  const [syslogs, setSyslogs] = useState<SyslogEntry[]>([]);
  const [stats, setStats] = useState<SimStats>({ sent: 0, ok: 0, blocked: 0, ips: 0 });
  const [modal, setModal] = useState<ModalType>(null);
  const [toast, setToast] = useState<{ msg: string; kind: 'ok' | 'err' | 'info' } | null>(null);

  const [savedProjects, setSavedProjects] = useState<SavedProject[]>(loadSavedProjects);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeProjectName, setActiveProjectName] = useState<string>(LABS[0].label);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('netsim-theme') !== 'light';
    } catch {
      return true;
    }
  });

  // Undo / Redo history
  const undoStackRef = useRef<string[]>([]);
  const redoStackRef = useRef<string[]>([]);
  const [histLen, setHistLen] = useState({ u: 0, r: 0 });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const simRef = useRef<NetworkSimulator | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('netsim-theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore quota error
    }
  }, [state]);

  useEffect(() => {
    try {
      localStorage.setItem(SAVES_KEY, JSON.stringify(savedProjects));
    } catch {
      // ignore quota error
    }
  }, [savedProjects]);

  const showToast = useCallback((msg: string, kind: 'ok' | 'err' | 'info' = 'info') => {
    setToast({ msg, kind });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(id);
  }, [toast]);

  const mutate = useCallback((fn: (draft: NetworkState) => void) => {
    setState((prev) => {
      const snap = snapshotWithoutConn(prev);
      const next: NetworkState = JSON.parse(JSON.stringify(prev));
      fn(next);
      if (snapshotWithoutConn(next) !== snap) {
        undoStackRef.current.push(snap);
        if (undoStackRef.current.length > 60) undoStackRef.current.shift();
        redoStackRef.current = [];
        setHistLen({ u: undoStackRef.current.length, r: 0 });
      }
      return next;
    });
  }, []);

  const handleUndo = useCallback(() => {
    const snap = undoStackRef.current.pop();
    if (!snap) return;
    redoStackRef.current.push(snapshotWithoutConn(stateRef.current));
    setHistLen({ u: undoStackRef.current.length, r: redoStackRef.current.length });
    setState(normalizeState(JSON.parse(snap)));
    showToast('Modification annulée.', 'info');
  }, [showToast]);

  const handleRedo = useCallback(() => {
    const snap = redoStackRef.current.pop();
    if (!snap) return;
    undoStackRef.current.push(snapshotWithoutConn(stateRef.current));
    setHistLen({ u: undoStackRef.current.length, r: redoStackRef.current.length });
    setState(normalizeState(JSON.parse(snap)));
    showToast('Modification rétablie.', 'info');
  }, [showToast]);

  const triggerFlash = useCallback((devId: string, cls: string) => {
    setFlashMap((prev) => ({ ...prev, [devId]: cls }));
    window.setTimeout(() => {
      setFlashMap((prev) => {
        if (prev[devId] !== cls) return prev;
        const n = { ...prev };
        delete n[devId];
        return n;
      });
    }, 650);
  }, []);

  const triggerBoom = useCallback((x: number, y: number, color: string) => {
    const id = uid('bm');
    setBooms((prev) => [...prev, { id, x, y, color }]);
    window.setTimeout(() => {
      setBooms((prev) => prev.filter((b) => b.id !== id));
    }, 700);
  }, []);

  const tickWait = useCallback((ms: number) => {
    if (stepModeRef.current && ms >= 250) {
      return new Promise<void>((resolve) => {
        setWaitingStep(true);
        stepResolverRef.current = () => {
          setWaitingStep(false);
          stepResolverRef.current = null;
          resolve();
        };
      });
    }
    const scaled = Math.max(40, Math.round(ms / speedRef.current));
    return new Promise<void>((resolve) => window.setTimeout(resolve, scaled));
  }, []);

  const nextStep = useCallback(() => {
    stepResolverRef.current?.();
  }, []);

  const animateMove = useCallback(
    (from: Device, to: Device, pkt: Packet, extra: string) => {
      const dur = Math.max(120, Math.round(380 / speedRef.current));
      const color = pkt.vpnTunnel
        ? '#8b5cf6'
        : pkt.content && pkt.content !== 'normal'
        ? '#f97316'
        : pkt.isReply
        ? '#10b981'
        : '#38bdf8';
      const label = `${pkt.proto.toUpperCase()}${
        pkt.dport ? ':' + pkt.dport : ''
      }${extra ? ' ' + extra.trim() : ''}`;

      return new Promise<void>((resolve) => {
        const start = performance.now();
        const step = (now: number) => {
          if (simRef.current?.abort) {
            setAnimatedPkt(null);
            resolve();
            return;
          }
          const t = Math.min(1, (now - start) / dur);
          setAnimatedPkt({
            x: from.x + (to.x - from.x) * t,
            y: from.y + (to.y - from.y) * t,
            label,
            sub: `${pkt.src} → ${pkt.dst}`,
            color,
            encrypted: !!pkt.vpnTunnel,
          });
          if (t < 1) {
            requestAnimationFrame(step);
          } else {
            resolve();
          }
        };
        requestAnimationFrame(step);
      });
    },
    []
  );

  // Sync live state with simulator instance
  const getSim = useCallback((workingState: NetworkState) => {
    const sim = new NetworkSimulator(workingState, {
      onExplain: (entry) => setExplains((prev) => [...prev.slice(-80), entry]),
      onSyslog: (entry) => setSyslogs((prev) => [entry, ...prev.slice(0, 499)]),
      onFlash: triggerFlash,
      onBoom: triggerBoom,
      onMove: animateMove,
      onHidePkt: () => setAnimatedPkt(null),
      onTickWait: tickWait,
      onToast: showToast,
      onStateMutated: () => setState({ ...workingState }),
    });
    simRef.current = sim;
    return sim;
  }, [animateMove, showToast, tickWait, triggerBoom, triggerFlash]);

  const runSimulationTask = useCallback(
    async (task: (sim: NetworkSimulator, working: NetworkState) => Promise<void>) => {
      if (simBusyRef.current) {
        showToast('Une simulation est déjà en cours.', 'info');
        return;
      }
      simBusyRef.current = true;
      setSimBusy(true);
      const working: NetworkState = JSON.parse(JSON.stringify(stateRef.current));
      const sim = getSim(working);
      try {
        await task(sim, working);
        setState({ ...working });
      } finally {
        setAnimatedPkt(null);
        setWaitingStep(false);
        stepResolverRef.current = null;
        simBusyRef.current = false;
        setSimBusy(false);
      }
    },
    [getSim, showToast]
  );

  const sendPacket = useCallback(
    (override?: Partial<TrafficFormState> & { srcDevId?: string }) => {
      const f = { ...form, ...override };
      const devId = override?.srcDevId || f.dev;
      if (!devId) return;
      setExplains([]);
      runSimulationTask(async (sim) => {
        const res = await sim.runPacket({
          devId,
          srcIp: f.srcIp || null,
          dst: f.dst.trim(),
          proto: f.proto,
          dport: Number(f.dport) || 0,
          flags: f.flags,
          content: f.content,
          auto: f.auto,
        });
        setStats((s) => ({
          sent: s.sent + 1,
          ok: s.ok + (res.delivered ? 1 : 0),
          blocked: s.blocked + (!res.delivered ? 1 : 0),
          ips: s.ips + (res.ips ? 1 : 0),
        }));
      });
    },
    [form, runSimulationTask]
  );

  const handleTraceroute = useCallback(() => {
    const srcDevId = form.dev;
    if (!srcDevId) return;
    setExplains([]);
    runSimulationTask(async (sim) => {
      const r = await sim.runTraceroute(
        srcDevId,
        form.dst.trim(),
        form.srcIp || null,
        form.proto,
        Number(form.dport) || 0
      );
      if (r.reached) {
        showToast(`Traceroute terminé (${r.hops.length} sauts).`, 'ok');
      } else {
        showToast('Traceroute bloqué ou destination injoignable.', 'err');
      }
    });
  }, [form.dev, form.dport, form.dst, form.proto, form.srcIp, runSimulationTask, showToast]);

  const handleConnectVpn = useCallback(
    (pcId: string) => {
      setExplains([]);
      runSimulationTask(async (sim) => {
        const r = await sim.connectVpnClient(pcId);
        if (r.ok) {
          showToast(`Tunnel VPN connecté (${r.tunnelIp})`, 'ok');
        } else {
          showToast(`Échec VPN : ${r.reason}`, 'err');
        }
      });
    },
    [runSimulationTask, showToast]
  );

  const handleDisconnectVpn = useCallback(
    (pcId: string) => {
      mutate((draft) => {
        const sim = new NetworkSimulator(draft);
        sim.disconnectVpnClient(pcId);
      });
      showToast('Tunnel VPN déconnecté.', 'info');
    },
    [mutate, showToast]
  );

  const handleRunDhcp = useCallback(
    (devId: string, ifId: string, mode: 'obtain' | 'renew' | 'release') => {
      setExplains([]);
      runSimulationTask(async (sim) => {
        const r = await sim.runDhcp({ devId, ifId, mode, commit: true });
        if (r.ok) {
          if (mode === 'release') {
            setForm((prev) => (prev.dev === devId ? { ...prev, srcIp: '' } : prev));
          } else if (r.ip) {
            setForm((prev) => (prev.dev === devId ? { ...prev, srcIp: r.ip! } : prev));
          }
          showToast(
            mode === 'release' ? 'Bail DHCP libéré.' : `IP DHCP obtenue : ${r.ip}`,
            'ok'
          );
        } else {
          showToast(`DHCP : ${r.reason}`, 'err');
        }
      });
    },
    [runSimulationTask, showToast]
  );

  const handleScenario = useCallback(
    (id: QuickScenarioId) => {
      const st = stateRef.current;
      const firstPc = st.devices.find((d) => d.type === 'pc');
      const internet = devByName(st, 'Internet') || st.devices.find((d) => d.type === 'cloud');
      const dmzSrv = st.devices.find((d) => d.type === 'server');

      if (id === 'vpn') {
        const vpnPc =
          st.devices.find((d) => d.type === 'pc' && d.vpnClient?.assigned) || firstPc;
        if (!vpnPc) {
          showToast('Aucun PC disponible pour le scénario VPN.', 'err');
          return;
        }
        if (!vpnPc.vpnClient?.assigned) {
          showToast('Attribuez d’abord un profil VPN au PC ou chargez le Lab 7.', 'info');
          return;
        }
        const targetIp =
          dmzSrv?.ifaces.find((i) => i.ip)?.ip || '192.168.10.10';
        setExplains([]);
        runSimulationTask(async (sim, working) => {
          const pc = devById(working, vpnPc.id);
          if (pc && !pc.vpnClient?.connected) {
            const cr = await sim.connectVpnClient(pc.id);
            if (!cr.ok) {
              showToast(`Handshake VPN échoué : ${cr.reason}`, 'err');
              return;
            }
          }
          const res = await sim.runPacket({
            devId: vpnPc.id,
            dst: targetIp,
            proto: 'tcp',
            dport: 443,
            flags: 'SYN',
            content: 'normal',
            auto: true,
          });
          setStats((s) => ({
            sent: s.sent + 1,
            ok: s.ok + (res.delivered ? 1 : 0),
            blocked: s.blocked + (!res.delivered ? 1 : 0),
            ips: s.ips + (res.ips ? 1 : 0),
          }));
        });
        return;
      }

      if (id === 'dhcp') {
        const dhcpPc =
          st.devices.find((d) => d.type === 'pc' && d.ifaces.some((i) => i.dhcp)) || firstPc;
        if (!dhcpPc) return;
        const iface = dhcpPc.ifaces.find((i) => i.dhcp) || dhcpPc.ifaces[0];
        if (!iface) return;
        setExplains([]);
        runSimulationTask(async (sim, working) => {
          const pc = devById(working, dhcpPc.id);
          const ii = pc?.ifaces.find((x) => x.id === iface.id);
          if (ii) ii.dhcp = true;
          const r = await sim.runDhcp({
            devId: dhcpPc.id,
            ifId: iface.id,
            mode: 'obtain',
            commit: true,
          });
          if (r.ok && r.ip) {
            setForm((prev) => ({ ...prev, dev: dhcpPc.id, srcIp: r.ip! }));
            showToast(`IP DHCP obtenue : ${r.ip}`, 'ok');
          } else {
            showToast(`DHCP : ${r.reason}`, 'err');
          }
        });
        return;
      }

      if (id === 'web' && firstPc) {
        const patch: Partial<TrafficFormState> = {
          dev: firstPc.id,
          srcIp: firstPc.ifaces[0]?.ip || '',
          dst: '93.184.216.34',
          proto: 'tcp',
          dport: '443',
          flags: 'SYN',
          content: 'normal',
          auto: true,
        };
        setForm((p) => ({ ...p, ...patch }));
        sendPacket({ ...patch, srcDevId: firstPc.id });
      } else if (id === 'dns' && firstPc) {
        const patch: Partial<TrafficFormState> = {
          dev: firstPc.id,
          srcIp: firstPc.ifaces[0]?.ip || '',
          dst: '8.8.8.8',
          proto: 'udp',
          dport: '53',
          content: 'normal',
          auto: true,
        };
        setForm((p) => ({ ...p, ...patch }));
        sendPacket({ ...patch, srcDevId: firstPc.id });
      } else if (id === 'ping' && firstPc) {
        const patch: Partial<TrafficFormState> = {
          dev: firstPc.id,
          srcIp: firstPc.ifaces[0]?.ip || '',
          dst: firstPc.gw || '192.168.10.1',
          proto: 'icmp',
          dport: '',
          content: 'normal',
          auto: true,
        };
        setForm((p) => ({ ...p, ...patch }));
        sendPacket({ ...patch, srcDevId: firstPc.id });
      } else if (id === 'lan2dmz' && firstPc && dmzSrv) {
        const dst = dmzSrv.ifaces[0]?.ip || '198.51.100.10';
        const patch: Partial<TrafficFormState> = {
          dev: firstPc.id,
          srcIp: firstPc.ifaces[0]?.ip || '',
          dst,
          proto: 'tcp',
          dport: '80',
          flags: 'SYN',
          content: 'normal',
          auto: true,
        };
        setForm((p) => ({ ...p, ...patch }));
        sendPacket({ ...patch, srcDevId: firstPc.id });
      } else if ((id === 'ssh' || id === 'sqli' || id === 'scan' || id === 'unsol') && internet) {
        const hackerIp =
          internet.aliases.find((a) => a.label === 'Hacker')?.ip || '185.220.101.5';
        const targetIp =
          id === 'unsol'
            ? firstPc?.ifaces[0]?.ip || '192.168.10.11'
            : dmzSrv?.ifaces[0]?.ip || '198.51.100.10';
        const patch: Partial<TrafficFormState> = {
          dev: internet.id,
          srcIp: hackerIp,
          dst: targetIp,
          proto: 'tcp',
          dport: id === 'ssh' ? '22' : id === 'unsol' ? '443' : '80',
          flags: id === 'unsol' ? 'ACK' : 'SYN',
          content: id === 'sqli' ? 'sqli' : id === 'scan' ? 'scan' : 'normal',
          auto: true,
        };
        setForm((p) => ({ ...p, ...patch }));
        sendPacket({ ...patch, srcDevId: internet.id });
      }
    },
    [mutate, runSimulationTask, sendPacket, showToast]
  );

  const loadLab = useCallback(
    (labId: string) => {
      const meta = LABS.find((l) => l.id === labId);
      if (!meta) return;
      const built = normalizeState(meta.build());
      undoStackRef.current = [];
      redoStackRef.current = [];
      setHistLen({ u: 0, r: 0 });
      setSelectedLab(labId);
      setActiveProjectId(null);
      setActiveProjectName(meta.label);
      setSelection(null);
      setCableMode(false);
      setCableStartDevId(null);
      setState(built);
      setForm(defaultFormForState(built));
      setExplains([{ id: uid('ex'), kind: 'info', title: meta.label, body: meta.intro }]);
      if (labId === 'lab7') {
        setTab('vpn');
      }
      showToast(`Laboratoire chargé : ${meta.label}`, 'ok');
    },
    [showToast]
  );

  // 250ms runtime tick for conntrack expiration & DHCP lease countdown
  useEffect(() => {
    const id = window.setInterval(() => {
      if (simBusyRef.current) return;
      setState((prev) => {
        let changed = false;
        const next: NetworkState = { ...prev };
        next.devices = prev.devices.map((d) => {
          let devCopy = d;
          if (d.fw && d.fw.conn.length > 0) {
            const kept = d.fw.conn
              .map((c) => ({ ...c, ttl: Number((c.ttl - 0.25).toFixed(2)) }))
              .filter((c) => c.ttl > 0);
            if (kept.length !== d.fw.conn.length || kept.length > 0) {
              changed = true;
              devCopy = { ...devCopy, fw: { ...d.fw, conn: kept } };
            }
          }
          if (d.dhcp && d.dhcp.leases.length > 0) {
            const leases = d.dhcp.leases
              .map((l) => ({ ...l, t: Number((l.t - 0.25).toFixed(2)) }))
              .filter((l) => l.t > 0);
            changed = true;
            devCopy = { ...devCopy, dhcp: { ...d.dhcp, leases } };
          }
          return devCopy;
        });
        return changed ? next : prev;
      });
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  const deleteSelected = useCallback(() => {
    if (!selection) return;
    if (selection.kind === 'link') {
      mutate((d) => {
        d.links = d.links.filter((l) => l.id !== selection.id);
      });
    } else {
      mutate((d) => {
        d.devices = d.devices.filter((x) => x.id !== selection.id);
        d.links = d.links.filter(
          (l) => l.a.dev !== selection.id && l.b.dev !== selection.id
        );
        if (d.activeFw === selection.id) {
          d.activeFw = d.devices.find((x) => x.type === 'firewall')?.id || null;
        }
      });
    }
    setSelection(null);
  }, [mutate, selection]);

  const handleQuickSave = useCallback(() => {
    const nowIso = new Date().toISOString();
    const nowLabel = new Date().toLocaleTimeString('fr-FR');
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(stateRef.current));
    } catch {
      showToast('Erreur : espace de stockage local insuffisant.', 'err');
      return;
    }
    setLastSavedAt(nowLabel);

    if (activeProjectId) {
      setSavedProjects((prev) =>
        prev.map((p) =>
          p.id === activeProjectId
            ? {
                ...p,
                savedAt: nowIso,
                selectedLab,
                state: JSON.parse(JSON.stringify(stateRef.current)),
                syslogs: syslogs.slice(0, 500),
                stats: { ...stats },
              }
            : p
        )
      );
      showToast(`Projet « ${activeProjectName} » mis à jour (${nowLabel}).`, 'ok');
    } else {
      showToast(`Configuration sauvegardée localement (${nowLabel}).`, 'ok');
    }
  }, [activeProjectId, activeProjectName, selectedLab, showToast, stats, syslogs]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleQuickSave();
        return;
      }
      if (e.key === 'Escape') {
        setCableMode(false);
        setCableStartDevId(null);
        setModal(null);
      } else if (e.key === ' ' && !inInput && waitingStep) {
        e.preventDefault();
        nextStep();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !inInput && selection) {
        e.preventDefault();
        deleteSelected();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inInput) {
        e.preventDefault();
        handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !inInput) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteSelected, handleQuickSave, handleRedo, handleUndo, nextStep, selection, waitingStep]);

  const handleAddDevice = (type: DeviceType) => {
    const count = state.devices.filter((d) => d.type === type).length + 1;
    const labelMap: Record<DeviceType, string> = {
      pc: `PC-${count}`,
      server: `SRV-${count}`,
      switch: `SW-${count}`,
      firewall: `FW-${count}`,
      cloud: `WAN-${count}`,
    };
    const dev = mkDevice(
      type,
      labelMap[type],
      220 + ((count * 90) % 760),
      180 + ((count * 70) % 340)
    );
    mutate((d) => {
      d.devices.push(dev);
      if (dev.type === 'firewall' && !d.activeFw) d.activeFw = dev.id;
    });
    setSelection({ kind: 'dev', id: dev.id });
    showToast(`${dev.name} ajouté à la topologie.`, 'ok');
  };

  const handleCableDeviceClick = (devId: string) => {
    if (!cableStartDevId) {
      setCableStartDevId(devId);
      return;
    }
    if (cableStartDevId === devId) {
      setCableStartDevId(null);
      return;
    }
    const devA = devById(state, cableStartDevId);
    const devB = devById(state, devId);
    if (!devA || !devB) return;
    const freeA = devA.ifaces.filter((i) => !i.parent && !linkAt(state, devA, i.id));
    const freeB = devB.ifaces.filter((i) => !i.parent && !linkAt(state, devB, i.id));
    if (!freeA.length || !freeB.length) {
      showToast('Aucun port libre sur l’un des équipements.', 'err');
      setCableStartDevId(null);
      return;
    }
    if (freeA.length === 1 && freeB.length === 1) {
      mutate((d) => {
        d.links.push({
          id: uid('l'),
          a: { dev: devA.id, iface: freeA[0].id },
          b: { dev: devB.id, iface: freeB[0].id },
        });
      });
      setCableStartDevId(null);
      setCableMode(false);
      showToast(`${devA.name} ↔ ${devB.name} câblé.`, 'ok');
    } else {
      setModal({ type: 'cablepick', devAId: devA.id, devBId: devB.id });
      setCableStartDevId(null);
      setCableMode(false);
    }
  };

  const activeFw = useMemo(() => curFwOf(state), [state]);

  const handleSaveProjectAs = useCallback(
    (name: string) => {
      const id = uid('proj');
      const nowIso = new Date().toISOString();
      const proj: SavedProject = {
        id,
        name,
        savedAt: nowIso,
        selectedLab,
        state: JSON.parse(JSON.stringify(stateRef.current)),
        syslogs: syslogs.slice(0, 500),
        stats: { ...stats },
      };
      setSavedProjects((prev) => [proj, ...prev]);
      setActiveProjectId(id);
      setActiveProjectName(name);
      setLastSavedAt(new Date().toLocaleTimeString('fr-FR'));
      showToast(`Projet « ${name} » sauvegardé.`, 'ok');
    },
    [selectedLab, showToast, stats, syslogs]
  );

  const handleUpdateSavedProject = useCallback(
    (id: string) => {
      const nowIso = new Date().toISOString();
      const target = savedProjects.find((p) => p.id === id);
      if (!target) return;
      setSavedProjects((prev) =>
        prev.map((p) =>
          p.id === id
            ? {
                ...p,
                savedAt: nowIso,
                selectedLab,
                state: JSON.parse(JSON.stringify(stateRef.current)),
                syslogs: syslogs.slice(0, 500),
                stats: { ...stats },
              }
            : p
        )
      );
      setActiveProjectId(id);
      setActiveProjectName(target.name);
      setLastSavedAt(new Date().toLocaleTimeString('fr-FR'));
      showToast(`Sauvegarde « ${target.name} » mise à jour.`, 'ok');
    },
    [savedProjects, selectedLab, showToast, stats, syslogs]
  );

  const handleLoadSavedProject = useCallback(
    (id: string) => {
      const proj = savedProjects.find((p) => p.id === id);
      if (!proj) return;
      const normalized = normalizeState(JSON.parse(JSON.stringify(proj.state)));
      undoStackRef.current = [];
      redoStackRef.current = [];
      setHistLen({ u: 0, r: 0 });
      setState(normalized);
      setSelectedLab(proj.selectedLab || 'lab1');
      setSyslogs(Array.isArray(proj.syslogs) ? proj.syslogs : []);
      setStats(proj.stats || { sent: 0, ok: 0, blocked: 0, ips: 0 });
      setForm(defaultFormForState(normalized));
      setSelection(null);
      setCableMode(false);
      setCableStartDevId(null);
      setActiveProjectId(proj.id);
      setActiveProjectName(proj.name);
      setExplains([
        {
          id: uid('ex'),
          kind: 'info',
          title: `Projet chargé : ${proj.name}`,
          body: `Sauvegarde du ${new Date(proj.savedAt).toLocaleString('fr-FR')} restaurée (${normalized.devices.length} équipements).`,
        },
      ]);
      showToast(`Projet « ${proj.name} » chargé.`, 'ok');
    },
    [savedProjects, showToast]
  );

  const handleDeleteSavedProject = useCallback(
    (id: string) => {
      setSavedProjects((prev) => prev.filter((p) => p.id !== id));
      if (activeProjectId === id) setActiveProjectId(null);
      showToast('Sauvegarde supprimée.', 'info');
    },
    [activeProjectId, showToast]
  );

  const exportProjectBundleJson = useCallback(
    async (bundle: ProjectExportBundle) => {
      const jsonText = JSON.stringify(bundle, null, 2);
      if (window.electronAPI?.saveJson) {
        const res = await window.electronAPI.saveJson(jsonText);
        if (res.saved) {
          showToast('Projet exporté en JSON.', 'ok');
        }
        return;
      }
      const slug = bundle.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-|-$/g, '');
      triggerBlobDownload(
        new Blob([jsonText], { type: 'application/json' }),
        `netsim-${slug || 'projet'}-${Date.now()}.json`
      );
      showToast('Projet complet exporté en JSON.', 'ok');
    },
    [showToast]
  );

  const handleExportJson = useCallback(() => {
    const bundle = buildProjectExportBundle({
      name: activeProjectName,
      selectedLab,
      state: stateRef.current,
      syslogs,
      stats,
    });
    void exportProjectBundleJson(bundle);
  }, [activeProjectName, exportProjectBundleJson, selectedLab, stats, syslogs]);

  const handleExportSavedProject = useCallback(
    (proj: SavedProject) => {
      const bundle = buildProjectExportBundle({
        name: proj.name,
        selectedLab: proj.selectedLab,
        state: proj.state,
        syslogs: proj.syslogs,
        stats: proj.stats,
      });
      void exportProjectBundleJson(bundle);
    },
    [exportProjectBundleJson]
  );

  const handleExportPng = useCallback(async () => {
    const svg = document.getElementById('netsim-topology-svg') as SVGSVGElement | null;
    if (!svg) {
      showToast('Schéma réseau introuvable.', 'err');
      return;
    }
    try {
      const saved = await exportTopologyPng(svg, darkMode, activeProjectName);
      if (saved) showToast('Schéma exporté en image PNG.', 'ok');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erreur export PNG.', 'err');
    }
  }, [activeProjectName, darkMode, showToast]);

  const handleExportPdf = useCallback(async () => {
    const svg = document.getElementById('netsim-topology-svg') as SVGSVGElement | null;
    try {
      const saved = await exportTopologyPdf({
        svgEl: svg,
        state: stateRef.current,
        syslogs,
        stats,
        darkMode,
        projectTitle: activeProjectName,
      });
      if (saved) showToast('Rapport complet exporté en PDF.', 'ok');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erreur export PDF.', 'err');
    }
  }, [activeProjectName, darkMode, showToast, stats, syslogs]);

  const applyImportedJsonText = useCallback(
    (text: string) => {
      const imported = parseImportedProject(text);
      undoStackRef.current = [];
      redoStackRef.current = [];
      setHistLen({ u: 0, r: 0 });
      setState(imported.state);
      setForm(defaultFormForState(imported.state));
      setSelection(null);
      setCableMode(false);
      setCableStartDevId(null);
      if (imported.selectedLab) setSelectedLab(imported.selectedLab);
      if (imported.syslogs) setSyslogs(imported.syslogs);
      if (imported.stats) setStats(imported.stats);
      setActiveProjectId(null);
      setActiveProjectName(imported.name || 'Projet importé');
      setExplains([
        {
          id: uid('ex'),
          kind: 'info',
          title: `Import réussi : ${imported.name || 'Topologie JSON'}`,
          body: `${imported.state.devices.length} équipements et ${imported.state.links.length} liens chargés.`,
        },
      ]);
      showToast('Projet importé avec succès.', 'ok');
    },
    [showToast]
  );

  const handleImportClick = useCallback(async () => {
    if (window.electronAPI?.openJson) {
      const res = await window.electronAPI.openJson();
      if (res.canceled || !res.content) return;
      try {
        applyImportedJsonText(res.content);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Fichier JSON invalide.', 'err');
      }
      return;
    }
    fileInputRef.current?.click();
  }, [applyImportedJsonText, showToast]);

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        applyImportedJsonText(String(reader.result));
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Fichier JSON invalide.', 'err');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleSelectLogHost = useCallback((hostName: string) => {
    const dev = devByName(stateRef.current, hostName);
    if (!dev) return;
    setSelection({ kind: 'dev', id: dev.id });
    if (dev.type === 'firewall') {
      setState((prev) => ({ ...prev, activeFw: dev.id }));
    }
  }, []);

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 dark:bg-[#080d1a] dark:text-slate-100">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={handleImportFile}
      />

      <HeaderBar
        selectedLab={selectedLab}
        onSelectLab={setSelectedLab}
        onLoadLab={() => loadLab(selectedLab)}
        canUndo={histLen.u > 0}
        canRedo={histLen.r > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onOpenMatrix={() => setModal('matrix')}
        onOpenChallenges={() => setModal('challenges')}
        onOpenSaves={() => setModal('saves')}
        savedCount={savedProjects.length}
        onQuickSave={handleQuickSave}
        onOpenDesktop={() => setModal('desktop')}
        onOpenHelp={() => setModal('help')}
        onExportJson={handleExportJson}
        onExportPng={handleExportPng}
        onExportPdf={handleExportPdf}
        onImportClick={handleImportClick}
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((v) => !v)}
      />

      <main className="mx-auto max-w-[1800px] space-y-4 p-4">
        {/* Top Row: 3-column workbench */}
        <div className="grid items-stretch gap-4 xl:grid-cols-[292px_minmax(0,1fr)_310px]">
          <TrafficGenerator
            state={state}
            form={form}
            onFormChange={(patch) => setForm((prev) => ({ ...prev, ...patch }))}
            onSend={() => sendPacket()}
            onTraceroute={handleTraceroute}
            onScenario={handleScenario}
            simBusy={simBusy}
          />

          <TopologyCanvas
            state={state}
            selection={selection}
            cableMode={cableMode}
            cableStartDevId={cableStartDevId}
            speed={speed}
            stepMode={stepMode}
            waitingStep={waitingStep}
            simBusy={simBusy}
            animatedPkt={animatedPkt}
            flashMap={flashMap}
            booms={booms}
            onSelect={(sel) => {
              setSelection(sel);
              if (sel?.kind === 'dev') {
                const clicked = devById(stateRef.current, sel.id);
                if (clicked?.type === 'firewall' && stateRef.current.activeFw !== sel.id) {
                  setState((prev) => ({ ...prev, activeFw: sel.id }));
                }
              }
            }}
            onMoveDevice={(devId, x, y) =>
              setState((prev) => ({
                ...prev,
                devices: prev.devices.map((d) =>
                  d.id === devId ? { ...d, x, y } : d
                ),
              }))
            }
            onAddDevice={handleAddDevice}
            onToggleCableMode={() => {
              setCableMode((v) => !v);
              setCableStartDevId(null);
            }}
            onCableDeviceClick={handleCableDeviceClick}
            onDeleteSelected={deleteSelected}
            onOpenVlans={() => setModal('vlans')}
            onAutoLayout={() =>
              mutate((d) => {
                const cols = Math.max(2, Math.ceil(Math.sqrt(d.devices.length)));
                d.devices.forEach((dev, idx) => {
                  dev.x = 160 + (idx % cols) * 230;
                  dev.y = 140 + Math.floor(idx / cols) * 190;
                });
              })
            }
            onSpeedChange={setSpeed}
            onStepModeChange={setStepMode}
            onNextStep={nextStep}
            onAbortSim={() => {
              if (simRef.current) simRef.current.abort = true;
              stepResolverRef.current?.();
            }}
            onExportPng={handleExportPng}
            onExportPdf={handleExportPdf}
          />

          <DeviceInspector
            state={state}
            selection={selection}
            onMutate={mutate}
            onDeleteSelected={deleteSelected}
            onRunDhcp={handleRunDhcp}
            onConnectVpn={handleConnectVpn}
            onDisconnectVpn={handleDisconnectVpn}
            onOpenSubIfaceModal={(fwId) => setModal({ type: 'subiface', fwId })}
            onSelectTrafficSource={(devId) => {
              const dev = devById(state, devId);
              const ips = dev ? hostIps(dev) : [];
              setForm((prev) => ({ ...prev, dev: devId, srcIp: ips[0]?.ip || '' }));
              showToast(`${dev?.name} sélectionné comme source de paquet.`, 'info');
            }}
          />
        </div>

        {/* Middle Row: Firewall Configuration (ACL / NAT / Routage / VPN / IPS / Zones / DHCP) */}
        <FirewallConfigPanel
          state={state}
          activeFw={activeFw}
          tab={tab}
          onTabChange={setTab}
          onMutate={mutate}
          onOpenCli={() => setModal('cli')}
          onToast={showToast}
          onConnectVpn={handleConnectVpn}
          onDisconnectVpn={handleDisconnectVpn}
        />

        {/* Bottom Row: Conntrack / Step-by-step Explanation / Syslog */}
        <ConsolePanels
          state={state}
          activeFw={activeFw}
          explains={explains}
          syslogs={syslogs}
          stats={stats}
          waitingStep={waitingStep}
          onNextStep={nextStep}
          onClearConn={() =>
            mutate((d) => {
              wipeConn(d);
            })
          }
          onClearExplain={() => setExplains([])}
          onClearLog={() => {
            setSyslogs([]);
            setStats({ sent: 0, ok: 0, blocked: 0, ips: 0 });
          }}
          onDisconnectVpn={handleDisconnectVpn}
          onSelectHost={handleSelectLogHost}
          onToast={showToast}
        />
      </main>

      <Modals
        modal={modal}
        state={state}
        activeFw={activeFw}
        savedProjects={savedProjects}
        activeProjectName={activeProjectName}
        lastSavedAt={lastSavedAt}
        onSaveProjectAs={handleSaveProjectAs}
        onUpdateSavedProject={handleUpdateSavedProject}
        onLoadSavedProject={handleLoadSavedProject}
        onDeleteSavedProject={handleDeleteSavedProject}
        onExportSavedProject={handleExportSavedProject}
        onClose={() => setModal(null)}
        onMutate={mutate}
        onLoadLab={loadLab}
        onCreateCable={(devAId, ifAId, devBId, ifBId) => {
          mutate((d) => {
            d.links.push({
              id: uid('l'),
              a: { dev: devAId, iface: ifAId },
              b: { dev: devBId, iface: ifBId },
            });
          });
          showToast('Câble raccordé.', 'ok');
        }}
        onToast={showToast}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed right-4 bottom-4 z-50 rounded-lg border px-4 py-2.5 text-xs font-medium shadow-lg ${
            toast.kind === 'ok'
              ? 'border-emerald-500/40 bg-emerald-950/95 text-emerald-200'
              : toast.kind === 'err'
              ? 'border-rose-500/40 bg-rose-950/95 text-rose-200'
              : 'border-slate-700 bg-slate-900/95 text-slate-100'
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
