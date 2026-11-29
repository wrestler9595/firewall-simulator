import { jsPDF } from 'jspdf';
import type {
  NetworkState,
  ProjectExportBundle,
  SimStats,
  SyslogEntry,
} from '../types/network';
import { normalizeState } from '../engine/labs';
import { diagnoseStaticRoute } from '../engine/simulator';

export function buildProjectExportBundle(opts: {
  name: string;
  selectedLab: string;
  state: NetworkState;
  syslogs?: SyslogEntry[];
  stats?: SimStats;
}): ProjectExportBundle {
  return {
    format: 'netsim-project',
    version: 2,
    name: opts.name.trim() || 'Topologie NetSim',
    exportedAt: new Date().toISOString(),
    selectedLab: opts.selectedLab,
    state: JSON.parse(JSON.stringify(opts.state)),
    syslogs: opts.syslogs ? opts.syslogs.slice(0, 500) : [],
    stats: opts.stats ? { ...opts.stats } : undefined,
  };
}

export function parseImportedProject(jsonText: string): {
  state: NetworkState;
  selectedLab?: string;
  syslogs?: SyslogEntry[];
  stats?: SimStats;
  name?: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Le fichier ne contient pas un JSON valide.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Structure JSON invalide.');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.format === 'netsim-project' && obj.state && typeof obj.state === 'object') {
    const rawState = obj.state as Partial<NetworkState>;
    if (!Array.isArray(rawState.devices)) {
      throw new Error('Le projet importé ne contient aucun équipement.');
    }
    return {
      state: normalizeState(rawState),
      selectedLab: typeof obj.selectedLab === 'string' ? obj.selectedLab : undefined,
      syslogs: Array.isArray(obj.syslogs) ? (obj.syslogs as SyslogEntry[]) : undefined,
      stats:
        obj.stats && typeof obj.stats === 'object' ? (obj.stats as SimStats) : undefined,
      name: typeof obj.name === 'string' ? obj.name : undefined,
    };
  }

  const legacy = obj as Partial<NetworkState>;
  if (!Array.isArray(legacy.devices)) {
    throw new Error('Topologie JSON non reconnue (champ "devices" manquant).');
  }
  return {
    state: normalizeState(legacy),
  };
}

export function formatSyslogsText(logs: SyslogEntry[]): string {
  return logs
    .map((l) => `${l.ts} [${l.kind.toUpperCase()}] ${l.host}: ${l.msg}`)
    .join('\n');
}

function csvCell(val: string): string {
  const s = String(val ?? '');
  return `"${s.replace(/"/g, '""')}"`;
}

export function formatSyslogsCsv(logs: SyslogEntry[]): string {
  const header = ['Horodatage', 'Niveau', 'Équipement', 'Message'].map(csvCell).join(';');
  const rows = logs.map((l) =>
    [l.ts, l.kind.toUpperCase(), l.host, l.msg].map(csvCell).join(';')
  );
  return [header, ...rows].join('\n');
}

export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export async function saveBinaryArtifact(
  bytes: Uint8Array,
  filename: string,
  mimeType: string,
  filterLabel: string,
  ext: string
): Promise<boolean> {
  if (window.electronAPI?.saveBinary) {
    const res = await window.electronAPI.saveBinary({
      defaultPath: filename,
      filters: [{ name: filterLabel, extensions: [ext] }],
      base64: uint8ToBase64(bytes),
    });
    return !!res.saved;
  }
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  triggerBlobDownload(new Blob([ab], { type: mimeType }), filename);
  return true;
}

export function serializeTopologySvg(
  svgEl: SVGSVGElement,
  darkMode: boolean
): { svgString: string; width: number; height: number } {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  const vb = svgEl.getAttribute('viewBox') || '0 0 1200 700';
  const parts = vb.split(/\s+/).map(Number);
  const vx = Number.isFinite(parts[0]) ? parts[0] : 0;
  const vy = Number.isFinite(parts[1]) ? parts[1] : 0;
  const vw = Number.isFinite(parts[2]) && parts[2] > 0 ? parts[2] : 1200;
  const vh = Number.isFinite(parts[3]) && parts[3] > 0 ? parts[3] : 700;

  const outW = 1920;
  const outH = Math.round((outW * vh) / vw);

  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('viewBox', `${vx} ${vy} ${vw} ${vh}`);
  clone.setAttribute('width', String(outW));
  clone.setAttribute('height', String(outH));

  // Inline fill/stroke styles that depend on Tailwind classes so standalone SVG renders cleanly
  const bgColor = darkMode ? '#090f1d' : '#f8fafc';
  const titleFill = darkMode ? '#f1f5f9' : '#0f172a';
  const subFill = darkMode ? '#94a3b8' : '#475569';
  const dotFill = darkMode ? '#1e293b' : '#cbd5e1';

  clone.querySelectorAll('circle[fill="currentColor"]').forEach((c) => {
    c.setAttribute('fill', dotFill);
  });

  clone.querySelectorAll('text').forEach((t) => {
    const cls = t.getAttribute('class') || '';
    if (cls.includes('fill-slate-800') || cls.includes('fill-slate-100')) {
      t.setAttribute('fill', titleFill);
    } else if (cls.includes('fill-slate-500') || cls.includes('fill-slate-400')) {
      t.setAttribute('fill', subFill);
    }
    const fam = t.getAttribute('font-family') || '';
    if (fam.includes('Mono')) {
      t.setAttribute('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace');
    } else if (!fam) {
      t.setAttribute('font-family', 'system-ui, -apple-system, Segoe UI, sans-serif');
    }
  });

  const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bgRect.setAttribute('x', String(vx - 1000));
  bgRect.setAttribute('y', String(vy - 1000));
  bgRect.setAttribute('width', String(vw + 2000));
  bgRect.setAttribute('height', String(vh + 2000));
  bgRect.setAttribute('fill', bgColor);
  clone.insertBefore(bgRect, clone.firstChild);

  const serializer = new XMLSerializer();
  const svgString = serializer.serializeToString(clone);
  return { svgString, width: outW, height: outH };
}

export async function renderTopologyToPng(
  svgEl: SVGSVGElement,
  darkMode: boolean,
  title?: string
): Promise<{ dataUrl: string; bytes: Uint8Array; width: number; height: number }> {
  const { svgString, width, height } = serializeTopologySvg(svgEl, darkMode);
  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Impossible de rastériser le schéma SVG.'));
      i.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Contexte Canvas 2D indisponible.');

    ctx.fillStyle = darkMode ? '#090f1d' : '#f8fafc';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    // Subtle footer caption inside exported PNG
    const label = `NetSim Firewall Lab${title ? ' · ' + title : ''} · ${new Date().toLocaleString('fr-FR')}`;
    ctx.font = '600 20px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = darkMode ? 'rgba(148, 163, 184, 0.85)' : 'rgba(71, 85, 105, 0.85)';
    ctx.fillText(label, 28, height - 24);

    const dataUrl = canvas.toDataURL('image/png');
    const pngBlob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Échec conversion PNG.'))), 'image/png')
    );
    const buf = await pngBlob.arrayBuffer();
    return { dataUrl, bytes: new Uint8Array(buf), width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function exportTopologyPng(
  svgEl: SVGSVGElement,
  darkMode: boolean,
  title?: string
): Promise<boolean> {
  const { bytes } = await renderTopologyToPng(svgEl, darkMode, title);
  return saveBinaryArtifact(
    bytes,
    `netsim-schema-${Date.now()}.png`,
    'image/png',
    'Image PNG',
    'png'
  );
}

export async function exportTopologyPdf(opts: {
  svgEl: SVGSVGElement | null;
  state: NetworkState;
  syslogs: SyslogEntry[];
  stats: SimStats;
  darkMode: boolean;
  projectTitle?: string;
}): Promise<boolean> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 12;

  // Page 1 Header
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageW, 20, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('NetSim Firewall Lab — Rapport d’architecture réseau', margin, 10);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const sub = `${opts.projectTitle || 'Topologie active'}  ·  Exporté le ${new Date().toLocaleString('fr-FR')}`;
  doc.text(sub, margin, 16);

  // KPI strip
  const fws = opts.state.devices.filter((d) => d.type === 'firewall');
  const kpi = `Équipements : ${opts.state.devices.length}   |   Liens : ${opts.state.links.length}   |   VLANs : ${opts.state.vlans.length}   |   Pare-feux : ${fws.length}   |   Trafic : ${opts.stats.sent} tx (${opts.stats.ok} ok / ${opts.stats.blocked} drop / ${opts.stats.ips} IPS)`;
  doc.setTextColor(51, 65, 85);
  doc.setFontSize(9.5);
  doc.text(kpi, margin, 27);

  // Embedded Topology Image
  if (opts.svgEl) {
    try {
      const png = await renderTopologyToPng(opts.svgEl, opts.darkMode, opts.projectTitle);
      const maxW = pageW - margin * 2;
      const maxH = pageH - 40;
      const ratio = png.width / png.height;
      let drawW = maxW;
      let drawH = drawW / ratio;
      if (drawH > maxH) {
        drawH = maxH;
        drawW = drawH * ratio;
      }
      const x = (pageW - drawW) / 2;
      doc.setDrawColor(203, 213, 225);
      doc.rect(x - 0.5, 30.5, drawW + 1, drawH + 1);
      doc.addImage(png.dataUrl, 'PNG', x, 31, drawW, drawH, undefined, 'FAST');
    } catch {
      doc.setTextColor(185, 28, 28);
      doc.text('Schéma non disponible lors de la capture PDF.', margin, 42);
    }
  }

  // Page 2+: Inventory & Firewall Policies
  doc.addPage();
  let y = 14;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageH - 12) {
      doc.addPage();
      y = 14;
    }
  };

  const sectionTitle = (label: string) => {
    ensureSpace(12);
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y - 4, pageW - margin * 2, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(label, margin + 2, y + 1);
    y += 7;
  };

  const line = (txt: string, mono = false, indent = 0) => {
    ensureSpace(5);
    doc.setFont(mono ? 'courier' : 'helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(30, 41, 59);
    const wrapped = doc.splitTextToSize(txt, pageW - margin * 2 - indent);
    for (const w of wrapped) {
      ensureSpace(4.5);
      doc.text(w, margin + indent, y);
      y += 4.3;
    }
  };

  sectionTitle('1. Inventaire des équipements');
  for (const d of opts.state.devices) {
    const ifs = d.ifaces
      .map(
        (i) =>
          `${i.name}${i.ip ? `=${i.ip}/${i.prefix}` : ''}${i.zone ? `[${i.zone}]` : ''}${
            i.mode === 'trunk' ? '(trunk)' : i.vlan > 1 ? `(V${i.vlan})` : ''
          }`
      )
      .join(', ');
    const vpnStr = d.vpnClient?.assigned
      ? ` | VPN=${d.vpnClient.profileName} (${d.vpnClient.connected ? 'Connecté ' + d.vpnClient.tunnelIp : 'Hors ligne'})`
      : '';
    line(`${d.name} (${d.type.toUpperCase()}) · GW=${d.gw || '—'} · ${ifs || 'aucune interface'}${vpnStr}`, true);
  }
  y += 3;

  for (const fw of fws) {
    if (!fw.fw) continue;
    sectionTitle(
      `2. Pare-feu ${fw.name} (${fw.fw.stateful ? 'Stateful' : 'Stateless'} · IPS ${
        fw.fw.ips.enabled ? 'actif' : 'inactif'
      })`
    );
    line('Règles ACL :', false);
    fw.fw.acl.forEach((r, idx) => {
      line(
        `#${idx + 1} [${r.en ? 'ON' : 'OFF'}] ${r.act} ${r.sz}->${r.dz} proto=${r.proto} src=${
          r.sip || 'any'
        }:${r.sp || 'any'} dst=${r.dip || 'any'}:${r.dp || 'any'} (${r.hits} hits) — ${r.name}`,
        true,
        3
      );
    });

    if (fw.fw.nat.length > 0) {
      y += 1.5;
      line('Règles NAT :', false);
      fw.fw.nat.forEach((n) => {
        line(
          `[${n.en ? 'ON' : 'OFF'}] ${n.type} zone=${n.zone} match=${n.match} -> ${
            n.toIp || 'masquerade'
          }${n.toPort ? ':' + n.toPort : ''} (${n.hits} hits) — ${n.name}`,
          true,
          3
        );
      });
    }

    y += 1.5;
    line('Table de routage (routes statiques) :', false);
    if (fw.fw.routes.length === 0) {
      line('Aucune route statique configurée (réseaux directement connectés uniquement).', false, 3);
    } else {
      fw.fw.routes.forEach((rt) => {
        const diag = diagnoseStaticRoute(fw, rt);
        line(
          `[${rt.en ? 'ON' : 'OFF'}] ${rt.dest} via ${rt.via} (métrique ${rt.metric ?? 1}) -> ${
            diag.ok ? (diag.disabled ? 'Désactivée' : `OK (${diag.viaIface})`) : `Erreur: ${diag.msg}`
          }`,
          true,
          3
        );
      });
    }

    if (fw.fw.vpn.enabled) {
      y += 1.5;
      line(
        `Serveur VPN (${fw.fw.vpn.protocol}) : écoute ${fw.fw.vpn.listenZone}:${fw.fw.vpn.listenPort} · pool ${fw.fw.vpn.tunnelSubnet} · zone ${fw.fw.vpn.tunnelZone} · ${
          fw.fw.vpn.splitTunnel ? 'Split Tunnel' : 'Full Tunnel'
        }${fw.fw.vpn.autoNat ? ' + Auto-NAT' : ''}`,
        false
      );
      fw.fw.vpn.clients.forEach((c) => {
        line(
          `Client "${c.name}" · IP=${c.tunnelIp} · ${c.connected ? 'CONNECTÉ' : 'Hors ligne'}`,
          true,
          3
        );
      });
    }
    y += 3;
  }

  sectionTitle(`3. Journal Syslog (${opts.syslogs.length} événements)`);
  if (opts.syslogs.length === 0) {
    line('Aucun événement journalisé pendant cette session.');
  } else {
    opts.syslogs.slice(0, 60).forEach((l) => {
      line(`${l.ts} [${l.kind.toUpperCase()}] ${l.host}: ${l.msg}`, true);
    });
  }

  const ab = doc.output('arraybuffer');
  return saveBinaryArtifact(
    new Uint8Array(ab),
    `netsim-rapport-${Date.now()}.pdf`,
    'application/pdf',
    'Document PDF',
    'pdf'
  );
}
