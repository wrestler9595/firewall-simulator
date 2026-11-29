import test from 'node:test';
import assert from 'node:assert/strict';
import { LABS, normalizeState } from '../engine/labs';
import {
  buildProjectExportBundle,
  formatSyslogsCsv,
  formatSyslogsText,
  parseImportedProject,
} from './exportUtils';
import type { SyslogEntry } from '../types/network';

test('buildProjectExportBundle and parseImportedProject round-trip v2 bundle', () => {
  const st = normalizeState(LABS[0].build());
  const logs: SyslogEntry[] = [
    {
      id: 'log-1',
      ts: '12:00:00',
      kind: 'allow',
      host: 'FW1',
      msg: 'TCP 192.168.10.11 -> 93.184.216.34:443 ALLOW',
    },
  ];
  const bundle = buildProjectExportBundle({
    name: 'Mon Labo Sécu',
    selectedLab: 'lab1',
    state: st,
    syslogs: logs,
    stats: { sent: 1, ok: 1, blocked: 0, ips: 0 },
  });

  assert.equal(bundle.format, 'netsim-project');
  assert.equal(bundle.version, 2);

  const imported = parseImportedProject(JSON.stringify(bundle));
  assert.equal(imported.name, 'Mon Labo Sécu');
  assert.equal(imported.selectedLab, 'lab1');
  assert.equal(imported.state.devices.length, st.devices.length);
  assert.equal(imported.syslogs?.length, 1);
  assert.equal(imported.stats?.ok, 1);
});

test('parseImportedProject supports legacy NetworkState JSON and rejects invalid payloads', () => {
  const legacyState = LABS[1].build();
  const imported = parseImportedProject(JSON.stringify(legacyState));
  assert.equal(imported.state.devices.length, legacyState.devices.length);
  assert.equal(imported.name, undefined);

  assert.throws(() => parseImportedProject('{not-json'), /JSON valide/);
  assert.throws(() => parseImportedProject(JSON.stringify({ hello: 'world' })), /devices/);
});

test('formatSyslogsText and formatSyslogsCsv format and escape entries cleanly', () => {
  const logs: SyslogEntry[] = [
    {
      id: 'l1',
      ts: '08:15:22',
      kind: 'ips',
      host: 'FW1',
      msg: 'Signature "SQLi" détectée',
    },
    {
      id: 'l2',
      ts: '08:15:23',
      kind: 'vpn',
      host: 'FW-SIEGE',
      msg: 'Tunnel connecté 10.8.0.10',
    },
  ];

  const txt = formatSyslogsText(logs);
  assert.match(txt, /08:15:22 \[IPS\] FW1: Signature "SQLi" détectée/);
  assert.match(txt, /08:15:23 \[VPN\] FW-SIEGE: Tunnel connecté 10.8.0.10/);

  const csv = formatSyslogsCsv(logs);
  const lines = csv.split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], '"Horodatage";"Niveau";"Équipement";"Message"');
  assert.equal(lines[1], '"08:15:22";"IPS";"FW1";"Signature ""SQLi"" détectée"');
});
