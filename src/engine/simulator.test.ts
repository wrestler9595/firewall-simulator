import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cidrMatch,
  inNet,
  networkAddress,
  portMatch,
  validCidr,
  validIp,
  validPortSpec,
} from './ip';
import { LABS, normalizeState } from './labs';
import {
  computeConnectedNetworks,
  curFwOf,
  devByName,
  diagnoseStaticRoute,
  fwRoute,
  NetworkSimulator,
} from './simulator';

test('IP, CIDR, and port validation edge cases', () => {
  assert.equal(validIp('192.168.10.1'), true);
  assert.equal(validIp('256.0.0.1'), false);
  assert.equal(inNet('10.0.0.5', '10.0.0.0', 24), true);
  assert.equal(inNet('10.0.0.5', '0.0.0.0', 0), true);
  assert.equal(inNet('10.0.0.5', '10.0.0.5', 32), true);
  assert.equal(inNet('10.0.0.5', '10.0.0.6', 32), false);
  assert.equal(networkAddress('192.168.10.55', 24), '192.168.10.0');
  assert.equal(networkAddress('203.0.113.2', 0), '0.0.0.0');

  // Invalid CIDR must NOT match everything!
  assert.equal(validCidr('10.0.0.0/abc'), false);
  assert.equal(cidrMatch('192.168.1.1', '10.0.0.0/abc'), false);
  assert.equal(cidrMatch('192.168.10.11', '192.168.0.0/16,10.8.0.0/24'), true);

  // Port matching handles empty/trailing commas cleanly
  assert.equal(validPortSpec('80,443'), true);
  assert.equal(validPortSpec('80,'), false);
  assert.equal(portMatch('80,', 0), false);
  assert.equal(portMatch('1024-65535', 49152), true);
  assert.equal(portMatch('1024-65535', 80), false);
});

test('Routing table diagnostics and longest prefix match', () => {
  const lab1 = normalizeState(LABS.find((l) => l.id === 'lab1')!.build());
  const fw = curFwOf(lab1)!;
  const connected = computeConnectedNetworks(fw);
  assert.equal(connected.length, 3);
  assert.equal(connected[0].cidr, '203.0.113.0/30');
  assert.equal(connected[1].cidr, '192.168.10.0/24');
  assert.equal(connected[2].cidr, '198.51.100.0/28');

  // Default route 0.0.0.0/0 via 203.0.113.1 should be valid
  const defDiag = diagnoseStaticRoute(fw, fw.fw!.routes[0]);
  assert.equal(defDiag.ok, true);
  assert.equal(defDiag.viaIface, 'eth0');

  // Unreachable gateway should fail diagnostic
  const badDiag = diagnoseStaticRoute(fw, {
    id: 'bad',
    en: true,
    dest: '172.16.0.0/16',
    via: '10.99.99.1',
  });
  assert.equal(badDiag.ok, false);

  const rt = fwRoute(fw, '93.184.216.34');
  assert.equal(rt?.kind, 'statique');
  assert.equal(rt?.nextHop, '203.0.113.1');
});

test('Lab 1 Stateful ACL + SNAT + IPS flow', async () => {
  const st = normalizeState(LABS.find((l) => l.id === 'lab1')!.build());
  const sim = new NetworkSimulator(st);
  sim.dry = true;

  const pc = devByName(st, 'PC-LAN1')!;
  const webRes = await sim.runPacket({
    devId: pc.id,
    dst: '93.184.216.34',
    proto: 'tcp',
    dport: 443,
  });
  assert.equal(webRes.delivered, true);
  assert.equal(webRes.replied, true);

  // Blocked SMTP
  const smtpRes = await sim.runPacket({
    devId: pc.id,
    dst: '93.184.216.34',
    proto: 'tcp',
    dport: 25,
  });
  assert.equal(smtpRes.delivered, false);
});

test('Lab 5 DHCP relay and Lab 6 DHCP snooping', async () => {
  // Lab 5 initially blocks DHCP reply at firewall until DMZ->FIREWALL udp/67 is added
  const lab5 = normalizeState(LABS.find((l) => l.id === 'lab5')!.build());
  const sim5 = new NetworkSimulator(lab5);
  sim5.dry = true;
  const p1 = devByName(lab5, 'PC-LAN1')!;
  const blockedRes = await sim5.runDhcp({ devId: p1.id, ifId: p1.ifaces[0].id, mode: 'obtain' });
  assert.equal(blockedRes.ok, false);

  // Add DMZ -> FIREWALL udp/67 ALLOW rule
  const fw5 = curFwOf(lab5)!;
  fw5.fw!.acl.unshift({
    id: 'allow-dhcp-reply',
    en: true,
    name: 'DHCP Relay Reply',
    sz: 'DMZ',
    dz: 'FIREWALL',
    sip: 'any',
    dip: 'any',
    proto: 'udp',
    sp: 'any',
    dp: '67',
    fl: 'any',
    act: 'ALLOW',
    hits: 0,
    locked: false,
  });
  const okRes = await sim5.runDhcp({ devId: p1.id, ifId: p1.ifaces[0].id, mode: 'obtain' });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.ip, '192.168.10.100');

  // Lab 6: enable snooping + trust only SRV-DHCP port
  const lab6 = normalizeState(LABS.find((l) => l.id === 'lab6')!.build());
  const sim6 = new NetworkSimulator(lab6);
  sim6.dry = true;
  const sw = devByName(lab6, 'SW-LAN')!;
  sw.snoop = true;
  sw.ifaces[2].trust = true; // Fa0/3 -> SRV-DHCP
  const p1_6 = devByName(lab6, 'PC-LAN1')!;
  const snoopRes = await sim6.runDhcp({ devId: p1_6.id, ifId: p1_6.ifaces[0].id, mode: 'obtain' });
  assert.equal(snoopRes.ok, true);
  assert.equal(snoopRes.server, 'SRV-DHCP');
  assert.equal(snoopRes.gw, '192.168.10.1');
});

test('Lab 7 VPN Handshake, Split Tunnel routing, and Firewall VPN zone ACL', async () => {
  const lab7 = normalizeState(LABS.find((l) => l.id === 'lab7')!.build());
  const sim7 = new NetworkSimulator(lab7);
  sim7.dry = true;

  const pc = devByName(lab7, 'PC-TELE1')!;
  const fw = curFwOf(lab7)!;

  // Before VPN connect, PC-TELE1 cannot reach internal server 192.168.10.10
  const preVpn = await sim7.runPacket({
    devId: pc.id,
    dst: '192.168.10.10',
    proto: 'tcp',
    dport: 443,
  });
  assert.equal(preVpn.delivered, false);

  // Connect VPN client
  const conn = await sim7.connectVpnClient(pc.id);
  assert.equal(conn.ok, true);
  assert.equal(conn.tunnelIp, '10.8.0.10');
  assert.equal(pc.vpnClient?.connected, true);

  // Now PC-TELE1 reaches SRV-INTRANET (192.168.10.10:443) via VPN -> LAN ACL!
  const postVpn = await sim7.runPacket({
    devId: pc.id,
    dst: '192.168.10.10',
    proto: 'tcp',
    dport: 443,
  });
  assert.equal(postVpn.delivered, true);
  assert.equal(postVpn.replied, true);

  // DMZ is NOT yet allowed from VPN zone -> blocked by implicit DROP
  const dmzBlocked = await sim7.runPacket({
    devId: pc.id,
    dst: '172.16.20.10',
    proto: 'tcp',
    dport: 443,
  });
  assert.equal(dmzBlocked.delivered, false);

  // Allow VPN -> DMZ tcp 443
  fw.fw!.acl.unshift({
    id: 'vpn-dmz',
    en: true,
    name: 'VPN -> DMZ',
    sz: 'VPN',
    dz: 'DMZ',
    sip: 'any',
    dip: 'any',
    proto: 'tcp',
    sp: 'any',
    dp: '443',
    fl: 'any',
    act: 'ALLOW',
    hits: 0,
    locked: false,
  });
  const dmzOk = await sim7.runPacket({
    devId: pc.id,
    dst: '172.16.20.10',
    proto: 'tcp',
    dport: 443,
  });
  assert.equal(dmzOk.delivered, true);
  assert.equal(dmzOk.replied, true);
});

test('normalizeState safeguards undefined firewall routing/zone fields and metric tie-breaking', () => {
  const raw = LABS.find((l) => l.id === 'lab1')!.build();
  const fwRaw = raw.devices.find((d) => d.type === 'firewall')!;
  // Simulate corrupted/legacy state with undefined routes, zones, and partial route objects
  (fwRaw.fw as unknown as Record<string, unknown>).routes = undefined;
  (fwRaw.fw as unknown as Record<string, unknown>).zones = null;
  (fwRaw.fw as unknown as Record<string, unknown>).nat = undefined;

  const normalized = normalizeState(raw);
  const fw = curFwOf(normalized)!;
  assert.equal(Array.isArray(fw.fw?.routes), true);
  assert.equal(Array.isArray(fw.fw?.zones), true);
  assert.equal(Array.isArray(fw.fw?.nat), true);
  assert.ok((fw.fw?.zones.length || 0) >= 3);

  // Add two overlapping /24 routes with different metrics + one disabled route
  fw.fw!.routes = [
    { id: 'r-disabled', en: false, dest: '172.30.0.0/16', via: '203.0.113.1', metric: 1, comment: 'Off' },
    { id: 'r-slow', en: true, dest: '172.20.0.0/24', via: '198.51.100.10', metric: 20, comment: 'Backup' },
    { id: 'r-fast', en: true, dest: '172.20.0.0/24', via: '203.0.113.1', metric: 5, comment: 'Primary' },
  ];

  // Disabled route must be ignored by LPM and reported cleanly by diagnostics
  const disabledDiag = diagnoseStaticRoute(fw, fw.fw!.routes[0]);
  assert.equal(disabledDiag.ok, true);
  assert.equal(disabledDiag.disabled, true);
  assert.equal(fwRoute(fw, '172.30.1.5'), null);

  // Lower metric wins for identical /24 prefix
  const winner = fwRoute(fw, '172.20.0.50');
  assert.equal(winner?.kind, 'statique');
  assert.equal(winner?.nextHop, '203.0.113.1');
});

test('runTraceroute traces hop-by-hop path across Lab 1 and Lab 7 VPN', async () => {
  const lab1 = normalizeState(LABS.find((l) => l.id === 'lab1')!.build());
  const sim1 = new NetworkSimulator(lab1);
  sim1.dry = true;
  const pc1 = devByName(lab1, 'PC-LAN1')!;

  // TCP/443 is permitted by Lab 1 ACL -> reaches Internet
  const tr1Tcp = await sim1.runTraceroute(pc1.id, '93.184.216.34', null, 'tcp', 443);
  assert.equal(tr1Tcp.reached, true);
  assert.ok(tr1Tcp.hops.includes('FW1'));
  assert.ok(tr1Tcp.hops.includes('Internet'));

  // ICMP is blocked by Lab 1 implicit DROP at FW1
  const tr1Icmp = await sim1.runTraceroute(pc1.id, '93.184.216.34', null, 'icmp', 0);
  assert.equal(tr1Icmp.reached, false);
  assert.ok(tr1Icmp.hops.includes('FW1'));

  // Lab 7: blocked before VPN, succeeds over VPN tunnel after connect
  const lab7 = normalizeState(LABS.find((l) => l.id === 'lab7')!.build());
  const sim7 = new NetworkSimulator(lab7);
  sim7.dry = true;
  const tele = devByName(lab7, 'PC-TELE1')!;
  const preTr = await sim7.runTraceroute(tele.id, '192.168.10.10', null, 'tcp', 443);
  assert.equal(preTr.reached, false);

  await sim7.connectVpnClient(tele.id);
  const postTr = await sim7.runTraceroute(tele.id, '192.168.10.10', null, 'tcp', 443);
  assert.equal(postTr.reached, true);
  assert.ok(postTr.hops.includes('FW-SIEGE'));
  assert.ok(postTr.hops.includes('SRV-INTRANET'));
});

