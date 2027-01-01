'use strict';

const assert = require('node:assert/strict');
const PE = require('../src/plume-engine.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('PASS  ' + name);
  } catch (err) {
    failed++;
    console.error('FAIL  ' + name);
    console.error('      ' + (err && err.message ? err.message : err));
  }
}

console.log('=== SkySentra Plume Engine Tests ===');

test('1. parseCsv parses quoted fields, numbers, CRLF, and preserves leading-zero acq_time', () => {
  const csv = [
    'latitude,longitude,frp,acq_date,acq_time,confidence,note',
    '23.7543,86.3962,7.14,2026-12-31,0705,nominal,"Jharia, coal seam"',
    '19.0760,72.8777,4.20,2026-12-31,0020,high,"clean"',
  ].join('\r\n');
  const rows = PE.parseCsv(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].latitude, 23.7543);
  assert.equal(rows[0].longitude, 86.3962);
  assert.equal(rows[0].frp, 7.14);
  assert.equal(rows[0].acq_time, '0705');
  assert.equal(rows[0].note, 'Jharia, coal seam');
  assert.equal(rows[1].acq_time, '0020');
});

test('2. haversineKm computes known distance accurately', () => {
  const d = PE.haversineKm(23.7562, 86.4060, 23.707909, 86.41467);
  assert.ok(d > 5.0 && d < 5.8, 'Expected ~5.44 km from Dhanbad to Jorapokhar, got ' + d.toFixed(3));
  assert.equal(PE.haversineKm(23.75, 86.40, 23.75, 86.40), 0);
});

test('3. filterIndiaBbox keeps India rows and excludes outside + SE ocean/Myanmar corner', () => {
  const rows = [
    { latitude: 23.75, longitude: 86.40 }, // Dhanbad (IN)
    { latitude: 13.08, longitude: 80.27 }, // Chennai (IN)
    { latitude: 14.17, longitude: 100.92 }, // Thailand (OUT)
    { latitude: 18.06, longitude: 54.55 }, // Oman (OUT)
    { latitude: 16.50, longitude: 95.00 }, // SE corner lon>92.5 && lat<22 (OUT)
    { latitude: 26.70, longitude: 93.50 }, // Assam lon>92.5 && lat>=22 (IN)
  ];
  const kept = PE.filterIndiaBbox(rows);
  assert.equal(kept.length, 3);
  assert.equal(kept[0].latitude, 23.75);
  assert.equal(kept[1].latitude, 13.08);
  assert.equal(kept[2].latitude, 26.70);
});

test('4. clusterFires groups nearby points within 10 km and sorts by count desc', () => {
  const rows = [
    { latitude: 23.750, longitude: 86.400, frp: 3.0, acq_date: '2026-12-31', acq_time: '1200', confidence: 'nominal' },
    { latitude: 23.760, longitude: 86.405, frp: 7.5, acq_date: '2026-12-31', acq_time: '1932', confidence: 'high' },
    { latitude: 23.755, longitude: 86.410, frp: 4.1, acq_date: '2026-12-31', acq_time: '1400', confidence: 'nominal' },
    { latitude: 28.610, longitude: 77.210, frp: 9.2, acq_date: '2026-12-31', acq_time: '1800', confidence: 'high' },
  ];
  const clusters = PE.clusterFires(rows, 10);
  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].count, 3);
  assert.equal(clusters[0].maxFrp, 7.5);
  assert.equal(clusters[0].latestTimestamp, '2026-12-31T19:32:00Z');
  assert.equal(clusters[1].count, 1);
});

test('5. matchDualSatellite assigns coupled High / Medium / Low-Medium confidence tiers', () => {
  const viirsClusters = [
    { id: 'c1', centroidLat: 23.754, centroidLon: 86.396, count: 56, maxFrp: 7.1, highConfCount: 0, latestTimestamp: '2026-12-31T19:32:00Z' },
    { id: 'c2', centroidLat: 21.145, centroidLon: 79.088, count: 8, maxFrp: 15.0, highConfCount: 3, latestTimestamp: '2026-12-31T14:00:00Z' },
    { id: 'c3', centroidLat: 19.076, centroidLon: 72.877, count: 2, maxFrp: 4.2, highConfCount: 0, latestTimestamp: '2026-12-31T12:00:00Z' },
    { id: 'c4', centroidLat: 22.572, centroidLon: 88.363, count: 4, maxFrp: 9.0, highConfCount: 1, latestTimestamp: '2026-12-31T18:00:00Z' },
  ];
  const modisRows = [
    { latitude: 23.760, longitude: 86.410, frp: 11.2, confidence: '33', acq_date: '2026-12-31', acq_time: '0934' }, // 33%, ~10h gap -> Medium
    { latitude: 21.150, longitude: 79.090, frp: 20.1, confidence: '85', acq_date: '2026-12-31', acq_time: '1230' }, // 85%, 1.5h gap -> High
    // Coupled check on c4: stale high-conf (85%, 12h gap) + fresh low-conf (30%, 1h gap) MUST stay Medium
    { latitude: 22.575, longitude: 88.365, frp: 14.0, confidence: '85', acq_date: '2026-12-31', acq_time: '0600' },
    { latitude: 22.570, longitude: 88.360, frp: 6.2, confidence: '30', acq_date: '2026-12-31', acq_time: '1700' },
  ];
  const matched = PE.matchDualSatellite(viirsClusters, modisRows, 10);
  // Low MODIS conf + ~10h gap MUST NOT be labeled High
  assert.equal(matched[0].dualConfirmed, true);
  assert.equal(matched[0].confidence, 'Medium');
  assert.equal(matched[0].confidenceLabel, 'Dual-sat matched · Medium');
  assert.equal(matched[0].maxModisConfidence, 33);
  assert.ok(matched[0].timeGapHrs >= 9.9 && matched[0].timeGapHrs <= 10.1);
  // High MODIS conf (>=60) + <=6h gap on same row -> High
  assert.equal(matched[1].dualConfirmed, true);
  assert.equal(matched[1].confidence, 'High');
  assert.equal(matched[1].confidenceLabel, 'Dual-sat matched · High');
  // Single satellite -> Low/Medium
  assert.equal(matched[2].dualConfirmed, false);
  assert.equal(matched[2].confidence, 'Low/Medium');
  assert.equal(matched[2].confidenceLabel, 'Single-sat · Low/Medium');
  assert.equal(matched[2].maxModisConfidence, null);
  // Stale high-conf + fresh low-conf pair MUST stay Medium (not combined across rows)
  assert.equal(matched[3].dualConfirmed, true);
  assert.equal(matched[3].confidence, 'Medium');
  assert.equal(matched[3].confidenceLabel, 'Dual-sat matched · Medium');
  assert.equal(matched[3].timeGapHrs, 12);
});

test('6. windFromToDownwindDeg converts meteorological FROM bearing to downwind TO bearing', () => {
  assert.equal(PE.windFromToDownwindDeg(330), 150); // NNW -> SSE
  assert.equal(PE.windFromToDownwindDeg(0), 180);   // N -> S
  assert.equal(PE.windFromToDownwindDeg(180), 0);   // S -> N
  assert.equal(PE.windFromToDownwindDeg(90), 270);  // E -> W
  assert.equal(PE.windFromToDownwindDeg(270), 90);  // W -> E
});

test('7. bearingDeg computes cardinal directions accurately', () => {
  assert.ok(Math.abs(PE.bearingDeg(23.0, 86.0, 24.0, 86.0) - 0) < 0.2);
  assert.ok(Math.abs(PE.bearingDeg(23.0, 86.0, 23.0, 87.0) - 90) < 0.2);
  assert.ok(Math.abs(PE.bearingDeg(24.0, 86.0, 23.0, 86.0) - 180) < 0.2);
});

test('8. North wind (FROM 0 deg) smoke cone points SOUTH (180 deg) and contains southern point only', () => {
  const cone = PE.buildSmokeCone(20.0, 80.0, 0, 5, 2); // length clamped to 10 km, downwind 180 (S)
  assert.equal(cone.downwindDeg, 180);
  assert.equal(cone.lengthKm, 10);
  assert.equal(cone.polygon[0][0], cone.polygon[cone.polygon.length - 1][0]); // closed ring
  assert.equal(PE.pointInPolygon(19.95, 80.0, cone.polygon), true);   // ~5.5 km due south -> inside
  assert.equal(PE.pointInPolygon(20.05, 80.0, cone.polygon), false);  // ~5.5 km due north -> outside
  assert.equal(PE.pointInPolygon(19.95, 80.20, cone.polygon), false); // far east -> outside
});

test('9. buildSmokeCone clamps lengthKm between 6 km and 25 km', () => {
  const calm = PE.buildSmokeCone(23.75, 86.40, 330, 1.0, 2);
  const gale = PE.buildSmokeCone(23.75, 86.40, 330, 30.0, 2);
  assert.equal(calm.lengthKm, 6);
  assert.equal(gale.lengthKm, 25);
  assert.ok(calm.halfAngleDeg > gale.halfAngleDeg);
});

test('10. findAffectedReceptors returns only places inside cone sorted by distKm with ETA', () => {
  const cone = PE.buildSmokeCone(20.0, 80.0, 0, 10, 2); // 20 km south
  const places = [
    { id: 1, name: 'Far South Clinic', type: 'clinic', lat: 19.89, lon: 80.0 }, // ~12.2 km S
    { id: 2, name: 'Near South School', type: 'school', lat: 19.955, lon: 80.0 }, // ~5.0 km S
    { id: 3, name: 'North Hospital', type: 'hospital', lat: 20.06, lon: 80.0 }, // upwind
  ];
  const affected = PE.findAffectedReceptors(cone, places, 20.0, 80.0, 10);
  assert.equal(affected.length, 2);
  assert.equal(affected[0].name, 'Near South School');
  assert.equal(affected[1].name, 'Far South Clinic');
  assert.ok(affected[0].etaMin < affected[1].etaMin);
  assert.ok(affected[0].etaMin >= 25 && affected[0].etaMin <= 35);
});

test('11. scoreDetour scores clean route higher with lower exposure than route crossing cone', () => {
  const cone = PE.buildSmokeCone(20.0, 80.0, 0, 10, 2); // south cone
  const crossing = [
    [19.95, 79.90],
    [19.95, 79.98],
    [19.95, 80.00],
    [19.95, 80.02],
    [19.95, 80.10],
  ];
  const clean = [
    [20.05, 79.90],
    [20.05, 80.00],
    [20.05, 80.10],
  ];
  const sCross = PE.scoreDetour(crossing, cone, 1200, 10);
  const sClean = PE.scoreDetour(clean, cone, 1500, 10);
  assert.ok(sCross.exposurePts >= 2);
  assert.ok(sCross.exposureMin > 0);
  assert.equal(sClean.exposurePts, 0);
  assert.equal(sClean.exposureMin, 0);
  assert.ok(sClean.score > sCross.score);
});

test('12. matchNdmaAlerts matches regional keywords and returns empty array when none match', () => {
  const alerts = [
    { title: 'Dense fog warning in Haridwar, Uttarakhand' },
    { title: 'Thunderstorm alert in Dhanbad district, Jharkhand' },
  ];
  assert.equal(PE.matchNdmaAlerts(alerts, ['dhanbad', 'jharkhand']).length, 1);
  assert.equal(PE.matchNdmaAlerts(alerts, ['chennai', 'tamil nadu']).length, 0);
  assert.equal(PE.matchNdmaAlerts([], ['dhanbad']).length, 0);
});

test('13. filterIndiaPolygon keeps India points and rejects Pakistan and Myanmar border points', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const geo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'india_boundary.geojson'), 'utf8'));
  const ring = geo.features[0].geometry.coordinates[0];
  const pts = [
    { name: 'Dhanbad', latitude: 23.7543, longitude: 86.3962 },      // IN
    { name: 'Chennai', latitude: 13.0827, longitude: 80.2707 },      // IN
    { name: 'Lahore PK', latitude: 31.5204, longitude: 74.3587 },    // PK (outside)
    { name: 'Karachi PK', latitude: 24.8607, longitude: 67.0011 },   // PK (outside)
    { name: 'Mandalay MM', latitude: 21.9588, longitude: 96.0891 },  // MM (outside)
    { name: 'Thimphu BT', latitude: 27.4728, longitude: 89.6390 },   // BT (outside)
  ];
  const kept = PE.filterIndiaPolygon(pts, ring);
  assert.deepEqual(kept.map((p) => p.name), ['Dhanbad', 'Chennai']);
});

test('14. selectNearestCpcbStation picks closest valid over closer invalid and flags distant (>25 km) and truncated lists', () => {
  const localStations = [
    { name: 'Closer Stale', lat: 23.7580, lon: 86.4080, valid: false, aqi: null },
    { name: 'Jorapokhar Valid', lat: 23.707909, lon: 86.41467, valid: true, aqi: 120 },
    { name: 'Jamui Far Valid', lat: 24.929349, lon: 86.230977, valid: true, aqi: 180 },
  ];
  const localPick = PE.selectNearestCpcbStation(localStations, 23.7562, 86.4060, 25, { count: 3, total_matched: 3 });
  assert.equal(localPick.station.name, 'Jorapokhar Valid');
  assert.ok(localPick.distKm >= 5.4 && localPick.distKm <= 5.5, 'Expected ~5.44 km, got ' + localPick.distKm);
  assert.equal(localPick.nearestStale.name, 'Closer Stale');
  assert.equal(localPick.isDistant, false);
  assert.equal(localPick.truncated, false);
  assert.equal(localPick.warning, '');

  const farOnly = [
    { name: 'DFO Office Campus , Jamui - BSPCB', lat: 24.929349, lon: 86.230977, valid: true, aqi: 180 },
  ];
  const farPick = PE.selectNearestCpcbStation(farOnly, 23.7562, 86.4060, 25, { count: 100, total_matched: 598 });
  assert.equal(farPick.station.name, 'DFO Office Campus , Jamui - BSPCB');
  assert.equal(farPick.isDistant, true);
  assert.equal(farPick.truncated, true);
  assert.ok(farPick.distKm > 130, 'Expected >130 km, got ' + farPick.distKm);
  assert.ok(farPick.warning.includes('Distant station'));
  assert.ok(farPick.warning.includes('not local'));
  assert.ok(farPick.warning.includes('partial list'));
});

test('15. formatClusterLabel formats readable labels without raw cluster-N strings', () => {
  assert.equal(
    PE.formatClusterLabel({ id: 'cluster-1', regionName: 'Dhanbad / Jharia Coalfield, Jharkhand', centroidLat: 23.7543, centroidLon: 86.3962 }),
    'Dhanbad / Jharia Coalfield, Jharkhand'
  );
  assert.equal(
    PE.formatClusterLabel({ id: 'cluster-10', centroidLat: 24.86118, centroidLon: 93.86671 }),
    'Cluster #10 (24.86°N, 93.87°E)'
  );
  assert.ok(!PE.formatClusterLabel({ id: 'cluster-10' }).includes('cluster-10'));
  assert.equal(PE.formatClusterLabel({ id: 'cluster-10' }), 'Cluster #10');
});

test('16. isDefaultWindBaseline checks isTop, direction wrap-around, and wind speed', () => {
  assert.equal(PE.isDefaultWindBaseline(true, 330, 6.5, 330, 6.5), true);
  assert.equal(PE.isDefaultWindBaseline(true, 330.4, 6.52, 330, 6.5), true);
  assert.equal(PE.isDefaultWindBaseline(true, 330, 9.2, 330, 6.5), false); // speed changed!
  assert.equal(PE.isDefaultWindBaseline(true, 332, 6.5, 330, 6.5), false); // direction changed!
  assert.equal(PE.isDefaultWindBaseline(false, 330, 6.5, 330, 6.5), false); // non-top cluster
  assert.equal(PE.isDefaultWindBaseline(true, 359.6, 6.5, 0, 6.5), true); // wrap-around
});

test('17. extractLiveWind captures live gusts and flags missing gusts unavailable', () => {
  const withGust = PE.extractLiveWind({
    wind_direction_10m: 120,
    wind_speed_10m: 8.4,
    wind_gusts_10m: 19.6,
    time: '2027-01-01T14:00',
  });
  assert.deepEqual(withGust, {
    fromDeg: 120,
    speedKmh: 8.4,
    gustsKmh: 19.6,
    gustsStatus: 'LIVE',
    time: '2027-01-01T14:00 IST',
  });

  const missingGust = PE.extractLiveWind({
    wind_direction_10m: 120,
    wind_speed_10m: 8.4,
    wind_gusts_10m: null,
    time: '2027-01-01T14:00',
  });
  assert.equal(missingGust.gustsKmh, null);
  assert.equal(missingGust.gustsStatus, 'UNAVAILABLE');
  assert.equal(PE.extractLiveWind({ wind_speed_10m: 5 }), null);
});

test('18. localizeCompass and localizeEtaText remove English unit/compass tokens in Tamil', () => {
  const taDir = PE.localizeCompass('SSE', 'ta-IN');
  const taEta = PE.localizeEtaText(17, 'ta-IN');
  const taSoon = PE.localizeEtaText(null, 'ta-IN');
  assert.ok(!taDir.includes('SSE') && taDir.length > 0);
  assert.ok(!taEta.includes('min') && taEta.includes('17'));
  assert.ok(!taSoon.includes('soon') && taSoon.length > 0);
  assert.equal(PE.localizeCompass('SSE', 'en-IN'), 'SSE');
  assert.equal(PE.localizeEtaText(17, 'en-IN'), '17 min');
  assert.ok(!PE.localizeEtaText(17, 'hi-IN').includes('min'));
  assert.ok(!PE.localizeEtaText(17, 'te-IN').includes('min'));
});

test('19. refreshLive uses selected cluster coordinates and propagates !pick.station warning', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const start = appSrc.indexOf('async function refreshLive()');
  assert.ok(start > -1, 'refreshLive() not found');
  const refreshBody = appSrc.slice(start, appSrc.indexOf('// Event wiring', start));
  assert.ok(!refreshBody.includes('23.7562'), 'refreshLive must not hardcode Dhanbad latitude');
  assert.ok(!refreshBody.includes('86.4060'), 'refreshLive must not hardcode Dhanbad longitude');
  assert.ok(refreshBody.includes('targetLat') && refreshBody.includes('targetLon'));
  assert.ok(refreshBody.includes('PE.extractLiveWind('));
  assert.ok(refreshBody.includes('pick.warning'));
  assert.ok(!appSrc.includes("'Cluster ' + cl.id"));
});

test('20. City 2 (Jakhal) snapshot integrity and resolveCitySnapshot switcher helper', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const snapTxt = fs.readFileSync(path.join(__dirname, '..', 'data', 'snapshot.js'), 'utf8');
  const snap = JSON.parse(snapTxt.replace(/^[\s\S]*?window\.SKYSENTRA_SNAPSHOT = /, '').replace(/;\s*$/, ''));
  assert.ok(snap.cities && snap.cities.dhanbad && snap.cities.jakhal, 'Both dhanbad and jakhal cities must exist');
  const dh = PE.resolveCitySnapshot(snap, 'dhanbad');
  const jk = PE.resolveCitySnapshot(snap, 'jakhal');
  assert.equal(dh.key, 'dhanbad');
  assert.equal(jk.key, 'jakhal');
  assert.equal(jk.cluster.id, 'cluster-166');
  assert.equal(jk.cluster.dualConfirmed, true);
  assert.ok(jk.places.length >= 10, 'Expected real OSM places for Jakhal');
  assert.ok(jk.affectedReceptors.length >= 1, 'Expected real affected receptors inside Jakhal cone');
  assert.ok(jk.routes.detour.baselineScore.exposureMin < jk.routes.shortest.baselineScore.exposureMin, 'Jakhal detour should reduce smoke exposure');
  assert.equal(jk.worldPop.status, 'UNAVAILABLE');
  assert.equal(jk.worldPop.totalPopulation, null);
});

test('21. resolveDisplayedWind prevents leaking live wind across cities/clusters', () => {
  const liveDhanbadWind = {
    clusterId: 'cluster-1',
    speedKmh: 9.8,
    fromDeg: 180,
    gustsKmh: 22.4,
    gustsStatus: 'LIVE',
    time: '2027-01-01T17:00 IST',
    status: 'LIVE',
  };
  const jakhalCachedWind = {
    speedKmh: 7.0,
    fromDeg: 302,
    gustsKmh: 11.9,
    time: '2027-01-01T17:15 IST',
  };
  const same = PE.resolveDisplayedWind(liveDhanbadWind, jakhalCachedWind, 'cluster-1');
  assert.equal(same.status, 'LIVE');
  assert.equal(same.speedKmh, 9.8);
  assert.equal(same.isForSelected, true);

  const mismatched = PE.resolveDisplayedWind(liveDhanbadWind, jakhalCachedWind, 'cluster-166');
  assert.equal(mismatched.status, 'CACHED');
  assert.equal(mismatched.speedKmh, 7.0);
  assert.equal(mismatched.fromDeg, 302);
  assert.equal(mismatched.isForSelected, false);
});

test('22. backtest_10d.json schema has 10 real rows, honest verdicts, and valid dates', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const bt = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'backtest_10d.json'), 'utf8'));
  assert.equal(bt.rows.length, 10);
  const validVerdicts = new Set(['Match', 'Partial', 'Miss']);
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  for (const r of bt.rows) {
    assert.ok(dateRe.test(r.date), 'Invalid date: ' + r.date);
    assert.ok(validVerdicts.has(r.verdict), 'Invalid verdict: ' + r.verdict);
    assert.ok(r.place && r.reason);
  }
  assert.equal(bt.summary.match + bt.summary.partial + bt.summary.miss, 10);
  assert.ok(bt.summary.miss >= 1, 'Honest backtest should report misses rather than faking 10/10');
  assert.ok(bt.footnote.includes('FIRMS MAP_KEY'));
});

test('23. WhatsApp share URL builder and perpendicular detour waypoint helper', () => {
  const cone = PE.buildSmokeCone(23.7543, 86.3962, 330, 6.5, 2);
  const cands = PE.computePerpendicularDetourWaypoints([23.7156, 86.3720], [23.7165, 86.4906], cone);
  assert.equal(cands.length, 4);
  assert.ok(cands.some((c) => c.outsideCone), 'Expected at least one candidate outside smoke cone');
  const url = PE.buildWhatsAppShareUrl({
    cityLabel: 'Dhanbad / Jharia',
    windSummary: '6.5 km/h from 330° -> SSE',
    topSites: [{ name: 'Kids Graden Secondary School', etaMin: 17 }],
    earliestEtaMin: 17,
    smokeSavedMin: 22.5,
  });
  assert.ok(url.startsWith('https://wa.me/?text='));
  const decoded = decodeURIComponent(url.split('?text=')[1]);
  assert.ok(decoded.includes('Dhanbad / Jharia'));
  assert.ok(decoded.includes('Kids Graden Secondary School'));
  assert.ok(decoded.includes('22.5 min'));
  assert.ok(decoded.includes('https://karthik4432n.github.io/SkySentra/'));
});

test('24. Voice clip path mapping returns local neural MP3 only for default Dhanbad baseline', () => {
  assert.equal(PE.resolveVoiceClipPath('dhanbad', true, 'en-IN'), 'assets/voice/dhanbad-en.mp3');
  assert.equal(PE.resolveVoiceClipPath('dhanbad', true, 'hi-IN'), 'assets/voice/dhanbad-hi.mp3');
  assert.equal(PE.resolveVoiceClipPath('dhanbad', true, 'ta-IN'), 'assets/voice/dhanbad-ta.mp3');
  assert.equal(PE.resolveVoiceClipPath('dhanbad', true, 'te-IN'), 'assets/voice/dhanbad-te.mp3');
  assert.equal(PE.resolveVoiceClipPath('dhanbad', false, 'en-IN'), null);
  assert.equal(PE.resolveVoiceClipPath('jakhal', true, 'en-IN'), null);
  const fs = require('node:fs');
  const path = require('node:path');
  for (const lang of ['en-IN', 'hi-IN', 'ta-IN', 'te-IN']) {
    const rel = PE.resolveVoiceClipPath('dhanbad', true, lang);
    const stat = fs.statSync(path.join(__dirname, '..', rel));
    assert.ok(stat.size > 15000, rel + ' too small: ' + stat.size);
  }
});

test('25. classifyNdmaAlerts separates non-fire advisories (amber) from fire/smoke alerts and clear state', () => {
  const clear = PE.classifyNdmaAlerts({ totalLinks: 100, matches: [] });
  assert.equal(clear.tone, 'ok');
  assert.equal(clear.badgeClass, 'is-ok');

  const nonFire = PE.classifyNdmaAlerts({
    totalLinks: 100,
    matches: [
      { title: 'Dense Fog is possible over Haryana and Punjab in next 3 hours.' },
      { title: 'Cold Wave is possible over Amritsar, Bathinda.' },
    ],
  });
  assert.equal(nonFire.tone, 'warn');
  assert.equal(nonFire.badgeClass, 'is-smoke');
  assert.equal(nonFire.fireCount, 0);
  assert.equal(nonFire.nonFireCount, 2);
  assert.ok(nonFire.summary.includes('non-fire'));
  assert.ok(nonFire.summary.includes('Dense Fog'));
  assert.ok(nonFire.summary.includes('Cold Wave'));

  const fire = PE.classifyNdmaAlerts({
    totalLinks: 100,
    matches: [{ title: 'Forest fire smoke advisory near Nainital' }],
  });
  assert.equal(fire.tone, 'alert');
  assert.equal(fire.badgeClass, 'is-fire');
  assert.equal(fire.fireCount, 1);
});

test('26. formatHotspotCount uses singular 1 pt and plural N pts', () => {
  assert.equal(PE.formatHotspotCount(1), '1 pt');
  assert.equal(PE.formatHotspotCount(0), '0 pts');
  assert.equal(PE.formatHotspotCount(56), '56 pts');
});

test('27. describeRouteComparison labels identical/tied paths symmetrically as Tie', () => {
  const coords = [[23.71, 86.37], [23.72, 86.42], [23.73, 86.49]];
  const rtA = { distanceKm: 12.4, durationMin: 18.2, coords };
  const rtB = { distanceKm: 12.4, durationMin: 18.2, coords };
  const sc = { exposureMin: 6.5 };
  const tie = PE.describeRouteComparison(rtA, rtB, sc, sc);
  assert.equal(tie.identical, true);
  assert.equal(tie.bestBadge, 'Tie · identical path');
  assert.equal(tie.shortMapTitle, 'Tie · identical path');
  assert.equal(tie.detourMapTitle, 'Tie · identical path');
  assert.equal(tie.shortMapNote, 'No cleaner road detour');
  assert.equal(tie.detourMapNote, 'No cleaner road detour');

  const diffB = { distanceKm: 18.0, durationMin: 27.0, coords: [[23.71, 86.37], [23.80, 86.42], [23.73, 86.49]] };
  const better = PE.describeRouteComparison(rtA, diffB, { exposureMin: 10.0 }, { exposureMin: 0.0 });
  assert.equal(better.identical, false);
  assert.equal(better.detourBetter, true);
  assert.equal(better.bestBadge, 'Detour cleaner');
});

test('28. Polish invariants: r.note in backtest, accept-language=en, voicePlaySeq guard, backtest UI renders r.note', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const bt = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'backtest_10d.json'), 'utf8'));
  const sagaing = bt.rows.find((r) => r.date === '2026-12-28');
  assert.ok(sagaing && sagaing.note && sagaing.note.includes('Sagaing'), 'Expected Sagaing note on 2026-12-28');
  assert.ok(bt.rows.some((r) => r.date.startsWith('2024-') && r.note && r.note.includes('MAP_KEY')), 'Expected 2024 MAP_KEY note');

  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.ok(appSrc.includes('accept-language=en'), 'Nominatim geocode must include accept-language=en');
  assert.ok(appSrc.includes('voicePlaySeq'), 'app.js must guard async voice callbacks with voicePlaySeq');
  assert.ok(appSrc.includes('r.note'), 'renderBacktest must display r.note');
  assert.ok(appSrc.includes('PE.classifyNdmaAlerts'), 'app.js must classify NDMA alerts');
  assert.ok(appSrc.includes('PE.formatHotspotCount'), 'app.js must format singular/plural hotspot count');
  assert.ok(appSrc.includes('PE.describeRouteComparison'), 'app.js must use symmetric route tie label');
});

console.log('');
console.log(`Summary: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
