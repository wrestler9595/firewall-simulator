import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Cable,
  Cloud,
  FileText,
  Image as ImageIcon,
  Laptop,
  Layers,
  Lock,
  Maximize2,
  Network,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Server,
  Shield,
  Square,
  StepForward,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  Device,
  DeviceType,
  NetworkLink,
  NetworkState,
  Selection,
} from '../types/network';
import { clamp, validIp } from '../engine/ip';
import { devById, dupIps, ifaceById } from '../engine/simulator';

export interface AnimatedPacket {
  x: number;
  y: number;
  label: string;
  sub: string;
  color: string;
  encrypted?: boolean;
}

export interface BoomFx {
  id: string;
  x: number;
  y: number;
  color: string;
}

interface TopologyCanvasProps {
  state: NetworkState;
  selection: Selection;
  cableMode: boolean;
  cableStartDevId: string | null;
  speed: number;
  stepMode: boolean;
  waitingStep: boolean;
  simBusy: boolean;
  animatedPkt: AnimatedPacket | null;
  flashMap: Record<string, string>;
  booms: BoomFx[];
  onSelect: (sel: Selection) => void;
  onMoveDevice: (devId: string, x: number, y: number) => void;
  onAddDevice: (type: DeviceType) => void;
  onToggleCableMode: () => void;
  onCableDeviceClick: (devId: string) => void;
  onDeleteSelected: () => void;
  onOpenVlans: () => void;
  onAutoLayout: () => void;
  onSpeedChange: (v: number) => void;
  onStepModeChange: (v: boolean) => void;
  onNextStep: () => void;
  onAbortSim: () => void;
  onExportPng?: () => void;
  onExportPdf?: () => void;
}

const VLAN_COLORS = [
  '#64748b',
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#8b5cf6',
  '#06b6d4',
];

const vlanColor = (id: number) => VLAN_COLORS[id % VLAN_COLORS.length];

export const TopologyCanvas: React.FC<TopologyCanvasProps> = ({
  state,
  selection,
  cableMode,
  cableStartDevId,
  speed,
  stepMode,
  waitingStep,
  simBusy,
  animatedPkt,
  flashMap,
  booms,
  onSelect,
  onMoveDevice,
  onAddDevice,
  onToggleCableMode,
  onCableDeviceClick,
  onDeleteSelected,
  onOpenVlans,
  onAutoLayout,
  onSpeedChange,
  onStepModeChange,
  onNextStep,
  onAbortSim,
  onExportPng,
  onExportPdf,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{
    kind: 'dev' | 'pan';
    devId?: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const dups = dupIps(state);

  const toSvgCoords = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const inv = pt.matrixTransform(ctm.inverse());
    return { x: inv.x, y: inv.y };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const dr = dragRef.current;
    if (!dr) return;
    if (dr.kind === 'dev' && dr.devId) {
      const p = toSvgCoords(e.clientX, e.clientY);
      const nx = clamp(Math.round((p.x - dr.origX) / 10) * 10, 48, 1152);
      const ny = clamp(Math.round((p.y - dr.origY) / 10) * 10, 48, 652);
      onMoveDevice(dr.devId, nx, ny);
    } else if (dr.kind === 'pan') {
      const dx = (e.clientX - dr.startX) / zoom;
      const dy = (e.clientY - dr.startY) / zoom;
      setPan({ x: dr.origX - dx, y: dr.origY - dy });
    }
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const fitToView = () => {
    if (state.devices.length === 0) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const xs = state.devices.map((d) => d.x);
    const ys = state.devices.map((d) => d.y);
    const minX = Math.min(...xs) - 90;
    const maxX = Math.max(...xs) + 90;
    const minY = Math.min(...ys) - 80;
    const maxY = Math.max(...ys) + 90;
    const spanW = Math.max(240, maxX - minX);
    const spanH = Math.max(200, maxY - minY);
    const nextZoom = clamp(Number(Math.min(1200 / spanW, 700 / spanH, 1.45).toFixed(2)), 0.6, 1.6);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    setZoom(nextZoom);
    setPan({ x: cx - 600, y: cy - 350 });
  };

  const vw = 1200 / zoom;
  const vh = 700 / zoom;
  const vx = pan.x + (1200 - vw) / 2;
  const vy = pan.y + (700 - vh) / 2;

  const linkStroke = (l: NetworkLink) => {
    const da = devById(state, l.a.dev);
    const db = devById(state, l.b.dev);
    const ia = ifaceById(da, l.a.iface);
    const ib = ifaceById(db, l.b.iface);
    const trunk = ia?.mode === 'trunk' || ib?.mode === 'trunk';
    if (trunk) return { color: '#a855f7', dash: '6,4', width: 2.6 };
    const swPort = da?.type === 'switch' ? ia : db?.type === 'switch' ? ib : null;
    if (swPort && swPort.vlan > 1) {
      return { color: vlanColor(swPort.vlan), dash: undefined, width: 2.5 };
    }
    return { color: '#475569', dash: undefined, width: 2 };
  };

  // Connected VPN tunnels overlay lines
  const activeVpnTunnels = state.devices
    .filter((d) => d.type === 'pc' && d.vpnClient?.connected && d.vpnClient.fwId)
    .map((pc) => {
      const fw = devById(state, pc.vpnClient!.fwId);
      return fw ? { pc, fw, proto: pc.vpnClient!.protocol, ip: pc.vpnClient!.tunnelIp } : null;
    })
    .filter(Boolean) as { pc: Device; fw: Device; proto: string; ip: string }[];

  const renderDeviceGlyph = (d: Device) => {
    if (d.type === 'firewall') {
      const isAct = state.activeFw === d.id;
      return (
        <g>
          <rect
            x={-28}
            y={-22}
            width={56}
            height={44}
            rx={10}
            fill={isAct ? '#7c2d12' : '#1e293b'}
            stroke={isAct ? '#fb923c' : '#f97316'}
            strokeWidth={isAct ? 2.5 : 1.75}
          />
          <path
            d="M-14,-8 L14,-8 M-14,0 L14,0 M-14,8 L14,8 M-5,-15 L-5,-8 M6,-8 L6,0 M-6,0 L-6,8 M5,8 L5,15"
            stroke="#fdba74"
            strokeWidth={1.6}
            strokeLinecap="round"
            opacity={0.85}
          />
          {d.fw?.vpn.enabled && (
            <g transform="translate(22,-18)">
              <circle r={8} fill="#7c3aed" stroke="#ddd6fe" strokeWidth={1.2} />
              <text
                textAnchor="middle"
                dy={3}
                fontSize={8}
                fontWeight="700"
                fill="#ffffff"
              >
                VPN
              </text>
            </g>
          )}
        </g>
      );
    }
    if (d.type === 'switch') {
      return (
        <g>
          <rect
            x={-28}
            y={-18}
            width={56}
            height={36}
            rx={8}
            fill="#0f172a"
            stroke={d.snoop ? '#10b981' : '#38bdf8'}
            strokeWidth={1.75}
          />
          <path
            d="M-16,-5 L16,-5 M8,-9 L16,-5 L8,-1 M16,5 L-16,5 M-8,1 L-16,5 L-8,9"
            stroke="#7dd3fc"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </g>
      );
    }
    if (d.type === 'server') {
      return (
        <g>
          <rect
            x={-22}
            y={-24}
            width={44}
            height={48}
            rx={8}
            fill="#1e293b"
            stroke={d.dhcp?.enabled ? '#14b8a6' : '#34d399'}
            strokeWidth={1.75}
          />
          <line x1={-13} y1={-11} x2={13} y2={-11} stroke="#6ee7b7" strokeWidth={2} />
          <line x1={-13} y1={0} x2={13} y2={0} stroke="#6ee7b7" strokeWidth={2} />
          <line x1={-13} y1={11} x2={13} y2={11} stroke="#6ee7b7" strokeWidth={2} />
          <circle cx={-10} cy={-11} r={1.8} fill="#10b981" />
          <circle cx={-10} cy={0} r={1.8} fill="#10b981" />
        </g>
      );
    }
    if (d.type === 'cloud') {
      return (
        <g>
          <path
            d="M-24,10 C-33,10 -36,-2 -27,-7 C-25,-19 -10,-24 0,-18 C10,-24 25,-18 27,-6 C35,-1 33,10 23,10 Z"
            fill="#0f172a"
            stroke="#60a5fa"
            strokeWidth={1.75}
          />
          <text
            textAnchor="middle"
            dy={2}
            fontSize={9}
            fontWeight="700"
            fill="#93c5fd"
          >
            ISP / WAN
          </text>
        </g>
      );
    }
    // PC
    const vpnOn = !!d.vpnClient?.connected;
    return (
      <g>
        <rect
          x={-22}
          y={-18}
          width={44}
          height={30}
          rx={6}
          fill="#1e293b"
          stroke={vpnOn ? '#a78bfa' : '#38bdf8'}
          strokeWidth={vpnOn ? 2.2 : 1.75}
        />
        <rect x={-16} y={-13} width={32} height={20} rx={2} fill="#0f172a" />
        <path d="M-8,12 L8,12 M-14,18 L14,18" stroke="#94a3b8" strokeWidth={2} strokeLinecap="round" />
        {vpnOn && (
          <g transform="translate(20,-16)">
            <circle r={8} fill="#7c3aed" stroke="#ede9fe" strokeWidth={1.2} />
            <text textAnchor="middle" dy={3} fontSize={7.5} fontWeight="700" fill="#fff">
              VPN
            </text>
          </g>
        )}
      </g>
    );
  };

  const deviceSubLabel = (d: Device) => {
    if (d.type === 'switch') {
      return d.snoop ? 'Switch · Snooping' : 'Switch L2';
    }
    if (d.type === 'firewall') {
      const ips = d.ifaces
        .filter((i) => !i.parent && validIp(i.ip))
        .map((i) => i.ip);
      return ips[0] ? `${ips[0]}${ips.length > 1 ? ` (+${ips.length - 1})` : ''}` : 'Pare-feu';
    }
    if (d.type === 'cloud') {
      return d.ifaces.find((i) => validIp(i.ip))?.ip || 'Internet';
    }
    const i0 = d.ifaces[0];
    if (d.type === 'pc' && d.vpnClient?.connected) {
      return `tun0: ${d.vpnClient.tunnelIp}`;
    }
    if (i0 && validIp(i0.ip)) return `${i0.ip}/${i0.prefix}`;
    if (i0?.dhcp) return 'DHCP (en attente)';
    return 'Sans IP';
  };

  return (
    <div className="flex h-full min-h-[560px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0f172a]">
      {/* Topology Toolbar */}
      <div className="flex flex-col gap-1.5 border-b border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-[#111827]">
        {/* Row 1: Add / Edit Tools */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => onAddDevice('pc')}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Laptop className="h-3 w-3 text-sky-500" />+ PC
          </button>
          <button
            type="button"
            onClick={() => onAddDevice('server')}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Server className="h-3 w-3 text-emerald-500" />+ Serveur
          </button>
          <button
            type="button"
            onClick={() => onAddDevice('switch')}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Network className="h-3 w-3 text-cyan-500" />+ Switch
          </button>
          <button
            type="button"
            onClick={() => onAddDevice('firewall')}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Shield className="h-3 w-3 text-orange-500" />+ Pare-feu
          </button>
          <button
            type="button"
            onClick={() => onAddDevice('cloud')}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Cloud className="h-3 w-3 text-blue-500" />+ Internet
          </button>

          <span className="mx-1 h-4 w-px bg-slate-300 dark:bg-slate-700" />

          <button
            type="button"
            onClick={onToggleCableMode}
            className={`inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium whitespace-nowrap ${
              cableMode
                ? 'border-sky-500 bg-sky-600 text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <Cable className="h-3 w-3" />
            {cableMode ? 'Câblage actif' : 'Câbler'}
          </button>
          <button
            type="button"
            onClick={onOpenVlans}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Layers className="h-3 w-3 text-purple-500" />
            VLAN ({state.vlans.length})
          </button>
          <button
            type="button"
            onClick={onAutoLayout}
            title="Réorganiser les équipements automatiquement"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Plus className="h-3 w-3 rotate-45 hidden" />
            Ranger
          </button>
          {selection && (
            <button
              type="button"
              onClick={onDeleteSelected}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 text-[11px] font-medium text-rose-600 hover:bg-rose-500/20 whitespace-nowrap dark:text-rose-300"
            >
              <Trash2 className="h-3 w-3" />
              Supprimer
            </button>
          )}
        </div>

        {/* Row 2: Simulation Playback & Schema Export Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              Vitesse
              <input
                type="range"
                min={0.4}
                max={2.5}
                step={0.1}
                value={speed}
                onChange={(e) => onSpeedChange(Number(e.target.value))}
                className="w-20 accent-sky-600"
              />
              <span className="font-mono text-[11px] w-7">{speed.toFixed(1)}×</span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={stepMode}
                onChange={(e) => onStepModeChange(e.target.checked)}
              />
              Pas à pas
            </label>

            {waitingStep && (
              <button
                type="button"
                onClick={onNextStep}
                className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
              >
                <StepForward className="h-3.5 w-3.5" />
                Étape (Espace)
              </button>
            )}

            {simBusy && (
              <button
                type="button"
                onClick={onAbortSim}
                className="inline-flex h-7 items-center gap-1 rounded-md bg-rose-600 px-2 text-[11px] font-medium text-white hover:bg-rose-700 whitespace-nowrap"
              >
                <Square className="h-3 w-3" />
                Stop
              </button>
            )}
          </div>

          {(onExportPng || onExportPdf) && (
            <div className="flex items-center gap-1">
              {onExportPng && (
                <button
                  type="button"
                  onClick={onExportPng}
                  title="Exporter le schéma en image PNG"
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <ImageIcon className="h-3 w-3 text-sky-500" />
                  Exporter PNG
                </button>
              )}
              {onExportPdf && (
                <button
                  type="button"
                  onClick={onExportPdf}
                  title="Exporter le schéma et le rapport complet en PDF"
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <FileText className="h-3 w-3 text-rose-500" />
                  Exporter PDF
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Cable Banner */}
      {cableMode && (
        <div className="flex items-center justify-between border-b border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs text-sky-800 dark:text-sky-200">
          <span>
            {cableStartDevId
              ? `Sélectionnez l’équipement de destination pour raccorder ${
                  devById(state, cableStartDevId)?.name || ''
                }…`
              : 'Mode câblage : cliquez sur un premier équipement, puis sur le second.'}
          </span>
          <button
            type="button"
            onClick={onToggleCableMode}
            className="rounded px-2 py-0.5 text-[11px] font-semibold hover:bg-sky-500/20"
          >
            Annuler (Échap)
          </button>
        </div>
      )}

      {/* Duplicate IP Warning */}
      {dups.size > 0 && (
        <div className="flex items-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
          <span>
            Conflit d’adresse IP détecté :{' '}
            {Array.from(dups.entries())
              .map(([ip, who]) => `${ip} (${who.join(', ')})`)
              .join(' · ')}
          </span>
        </div>
      )}

      {/* SVG Canvas */}
      <div className="relative flex-1 min-h-[500px] w-full select-none bg-slate-100/80 dark:bg-[#090f1d]">
        {/* Zoom controls */}
        <div className="absolute top-2.5 right-2.5 z-10 flex items-center gap-1 rounded-lg border border-slate-300/80 bg-white/90 p-1 backdrop-blur dark:border-slate-700 dark:bg-slate-900/90">
          <button
            type="button"
            title="Zoom arrière"
            onClick={() => setZoom((z) => clamp(Number((z - 0.15).toFixed(2)), 0.6, 2))}
            className="rounded p-1 text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="px-1 font-mono text-[10px] tabular-nums text-slate-600 dark:text-slate-300">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            title="Zoom avant"
            onClick={() => setZoom((z) => clamp(Number((z + 0.15).toFixed(2)), 0.6, 2))}
            className="rounded p-1 text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Ajuster le schéma à la fenêtre"
            onClick={fitToView}
            className="rounded p-1 text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Réinitialiser la vue"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            className="rounded p-1 text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Legend bottom-left */}
        <div className="pointer-events-none absolute bottom-2 left-2.5 z-10 flex flex-wrap items-center gap-3 rounded-md bg-white/80 px-2.5 py-1 text-[10px] text-slate-600 backdrop-blur dark:bg-slate-900/80 dark:text-slate-400">
          <span className="inline-flex items-center gap-1">
            <span className="h-0.5 w-3 bg-slate-500" /> Lien accès
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-0.5 w-3 border-t-2 border-dashed border-purple-500" /> Trunk 802.1Q
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-0.5 w-3 border-t-2 border-dashed border-violet-500" /> Tunnel VPN chiffré
          </span>
        </div>

        <svg
          id="netsim-topology-svg"
          ref={svgRef}
          viewBox={`${vx} ${vy} ${vw} ${vh}`}
          className="h-full w-full cursor-grab active:cursor-grabbing"
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          onPointerDown={(e) => {
            if (e.target === svgRef.current) {
              onSelect(null);
              dragRef.current = {
                kind: 'pan',
                startX: e.clientX,
                startY: e.clientY,
                origX: pan.x,
                origY: pan.y,
              };
            }
          }}
        >
          <defs>
            <pattern id="grid-bg" width="30" height="30" patternUnits="userSpaceOnUse">
              <circle cx="1" cy="1" r="1" fill="currentColor" className="text-slate-300 dark:text-slate-800" />
            </pattern>
          </defs>
          <rect x={-1000} y={-1000} width={3600} height={2600} fill="url(#grid-bg)" pointerEvents="none" />

          {/* Links */}
          {state.links.map((l) => {
            const a = devById(state, l.a.dev);
            const b = devById(state, l.b.dev);
            if (!a || !b) return null;
            const st = linkStroke(l);
            const isSel = selection?.kind === 'link' && selection.id === l.id;
            const ia = ifaceById(a, l.a.iface);
            const ib = ifaceById(b, l.b.iface);
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            return (
              <g key={l.id}>
                <line
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={isSel ? '#38bdf8' : st.color}
                  strokeWidth={isSel ? 4 : st.width}
                  strokeDasharray={st.dash}
                  opacity={0.85}
                />
                {/* Invisible wider hit target */}
                <line
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke="transparent"
                  strokeWidth={14}
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelect({ kind: 'link', id: l.id });
                  }}
                />
                {isSel && (
                  <g transform={`translate(${mx},${my})`}>
                    <rect
                      x={-48}
                      y={-11}
                      width={96}
                      height={20}
                      rx={4}
                      fill="#0f172a"
                      stroke="#38bdf8"
                    />
                    <text
                      textAnchor="middle"
                      dy={3}
                      fontSize={9}
                      fill="#e2e8f0"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {ia?.name} ↔ {ib?.name}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Encrypted VPN Tunnel Arcs */}
          {activeVpnTunnels.map((t) => {
            const mx = (t.pc.x + t.fw.x) / 2;
            const my = (t.pc.y + t.fw.y) / 2 - 42;
            const dPath = `M ${t.pc.x} ${t.pc.y} Q ${mx} ${my} ${t.fw.x} ${t.fw.y}`;
            return (
              <g key={`vpn-${t.pc.id}`} pointerEvents="none">
                <path
                  d={dPath}
                  fill="none"
                  stroke="#8b5cf6"
                  strokeWidth={2.5}
                  className="vpn-tunnel-line"
                  opacity={0.9}
                />
                <g transform={`translate(${mx},${my + 14})`}>
                  <rect
                    x={-46}
                    y={-9}
                    width={92}
                    height={16}
                    rx={4}
                    fill="#4c1d95"
                    stroke="#a78bfa"
                    strokeWidth={1}
                  />
                  <text
                    textAnchor="middle"
                    dy={2}
                    fontSize={8.5}
                    fontWeight="600"
                    fill="#f5f3ff"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    🔒 {t.ip}
                  </text>
                </g>
              </g>
            );
          })}

          {/* Devices */}
          {state.devices.map((d) => {
            const isSel = selection?.kind === 'dev' && selection.id === d.id;
            const isCableStart = cableMode && cableStartDevId === d.id;
            const flashCls = flashMap[d.id] || '';
            const hasDup = d.ifaces.some((i) => validIp(i.ip) && dups.has(i.ip));
            return (
              <g
                key={d.id}
                transform={`translate(${d.x},${d.y})`}
                className={`cursor-pointer ${flashCls}`}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (cableMode) {
                    onCableDeviceClick(d.id);
                    return;
                  }
                  onSelect({ kind: 'dev', id: d.id });
                  const p = toSvgCoords(e.clientX, e.clientY);
                  dragRef.current = {
                    kind: 'dev',
                    devId: d.id,
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: p.x - d.x,
                    origY: p.y - d.y,
                  };
                }}
              >
                {(isSel || isCableStart) && (
                  <circle
                    r={38}
                    fill="none"
                    stroke={isCableStart ? '#38bdf8' : '#0ea5e9'}
                    strokeWidth={2}
                    strokeDasharray={isCableStart ? '5,3' : undefined}
                  />
                )}
                {renderDeviceGlyph(d)}
                {hasDup && (
                  <circle cx={-24} cy={-20} r={6} fill="#f59e0b" stroke="#fff" strokeWidth={1.2} />
                )}
                <text
                  y={36}
                  textAnchor="middle"
                  fontSize={11.5}
                  fontWeight="700"
                  className="fill-slate-800 dark:fill-slate-100"
                >
                  {d.name}
                </text>
                <text
                  y={49}
                  textAnchor="middle"
                  fontSize={9.5}
                  fontFamily="JetBrains Mono, monospace"
                  className="fill-slate-500 dark:fill-slate-400"
                >
                  {deviceSubLabel(d)}
                </text>
              </g>
            );
          })}

          {/* Boom / Drop rings */}
          {booms.map((b) => (
            <circle
              key={b.id}
              cx={b.x}
              cy={b.y}
              r={36}
              fill="none"
              stroke={b.color}
              strokeWidth={3.5}
              opacity={0.85}
              pointerEvents="none"
            />
          ))}

          {/* Moving Packet */}
          {animatedPkt && (
            <g transform={`translate(${animatedPkt.x},${animatedPkt.y})`} pointerEvents="none">
              <circle r={11} fill={animatedPkt.color} opacity={0.25} />
              <circle r={6.5} fill={animatedPkt.color} stroke="#ffffff" strokeWidth={1.8} />
              <rect
                x={-68}
                y={-30}
                width={136}
                height={18}
                rx={4}
                fill="#0f172a"
                stroke={animatedPkt.color}
                strokeWidth={1.2}
              />
              <text
                y={-18}
                textAnchor="middle"
                fontSize={9}
                fontWeight="700"
                fill="#f8fafc"
                fontFamily="JetBrains Mono, monospace"
              >
                {animatedPkt.encrypted ? '🔒 ' : ''}
                {animatedPkt.label}
              </text>
            </g>
          )}
        </svg>
      </div>
    </div>
  );
};
