'use strict';

const fs = require('node:fs');
const path = require('node:path');
const PE = require('./src/plume-engine.js');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');

function readText(name) {
  return fs.readFileSync(path.join(DATA_DIR, name), 'utf8');
}

function readJson(name) {
  return JSON.parse(readText(name));
}

function fixOsmName(tags) {
  if (!tags) return 'Unnamed facility';
  const raw = tags['name:en'] || tags.name || tags.official_name || '';
  const cleaned = String(raw).trim();
  return cleaned || 'Unnamed facility';
}

function parseNdmaLinks(xmlHtml) {
  const alerts = [];
  const regex = /<a[^>]+href="([^"]*FetchXMLFile[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = regex.exec(xmlHtml)) !== null) {
    const url = m[1].replace(/&amp;/g, '&').trim();
    const title = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (title || url) alerts.push({ title, url });
  }
  return alerts;
}

function simplifyCoords(coordsLatLon, maxPts) {
  if (!Array.isArray(coordsLatLon) || coordsLatLon.length <= maxPts) return coordsLatLon;
  const step = (coordsLatLon.length - 1) / (maxPts - 1);
  const out = [];
  for (let i = 0; i < maxPts - 1; i++) {
    const p = coordsLatLon[Math.round(i * step)];
    out.push([Number(p[0].toFixed(5)), Number(p[1].toFixed(5))]);
  }
  const last = coordsLatLon[coordsLatLon.length - 1];
  out.push([Number(last[0].toFixed(5)), Number(last[1].toFixed(5))]);
  return out;
}

function buildSnapshot() {
  // 1. Satellite fires (VIIRS NOAA-20 + MODIS C6.1) filtered strictly by India boundary polygon
  const indiaGeo = readJson('india_boundary.geojson');
  const indiaRingLonLat = indiaGeo.features[0].geometry.coordinates[0];
  const indiaBoundaryLatLon = indiaRingLonLat.map((p) => [Number(p[1].toFixed(4)), Number(p[0].toFixed(4))]);

  const viirsRaw = PE.parseCsv(readText('viirs_noaa20_24h.csv'));
  const modisRaw = PE.parseCsv(readText('modis_c61_24h.csv'));
  const viirsIndia = PE.filterIndiaPolygon(viirsRaw, indiaRingLonLat);
  const modisIndia = PE.filterIndiaPolygon(modisRaw, indiaRingLonLat);

  const viirsLatest = viirsIndia.reduce((acc, r) => {
    const iso = r.acq_date + 'T' + String(r.acq_time || '0000').padStart(4, '0').slice(0, 2) + ':' + String(r.acq_time || '0000').padStart(4, '0').slice(2, 4) + ':00Z';
    return iso > acc ? iso : acc;
  }, '');
  const modisLatest = modisIndia.reduce((acc, r) => {
    const iso = r.acq_date + 'T' + String(r.acq_time || '0000').padStart(4, '0').slice(0, 2) + ':' + String(r.acq_time || '0000').padStart(4, '0').slice(2, 4) + ':00Z';
    return iso > acc ? iso : acc;
  }, '');

  const rawClusters = PE.clusterFires(viirsIndia, 10);
  const clusters = PE.matchDualSatellite(rawClusters, modisIndia, 10).map((cl) => ({
    id: cl.id,
    centroidLat: cl.centroidLat,
    centroidLon: cl.centroidLon,
    count: cl.count,
    maxFrp: cl.maxFrp,
    totalFrp: cl.totalFrp,
    highConfCount: cl.highConfCount,
    latestTimestamp: cl.latestTimestamp,
    dualConfirmed: cl.dualConfirmed,
    modisCount: cl.modisCount,
    maxModisConfidence: cl.maxModisConfidence,
    modisLatestTimestamp: cl.modisLatestTimestamp,
    timeGapHrs: cl.timeGapHrs,
    confidence: cl.confidence,
    confidenceLabel: cl.confidenceLabel,
    confidenceReason: cl.confidenceReason,
    modisMatches: cl.modisMatches,
  }));

  // Compact fire dots for the India map ([lat, lon, frp, isHighConf])
  const allFireDots = viirsIndia.map((r) => [
    Number(r.latitude.toFixed(4)),
    Number(r.longitude.toFixed(4)),
    Number((Number(r.frp) || 0).toFixed(1)),
    String(r.confidence || '').toLowerCase() === 'high' ? 1 : 0,
  ]);
  const modisDots = modisIndia.map((r) => [
    Number(r.latitude.toFixed(4)),
    Number(r.longitude.toFixed(4)),
    Number((Number(r.frp) || 0).toFixed(1)),
    Number(r.confidence) || 0,
  ]);

  // Top cluster (Dhanbad / Jharia)
  const topCluster = clusters.find((c) => c.dualConfirmed && PE.haversineKm(c.centroidLat, c.centroidLon, 23.7562, 86.4060) < 15) || clusters[0];
  topCluster.regionName = 'Dhanbad / Jharia Coalfield, Jharkhand';

  // 2. Wind & Model AQI (Open-Meteo)
  const windRaw = readJson('openmeteo_wind.json');
  const aqiRaw = readJson('openmeteo_aqi.json');
  const wind = {
    lat: windRaw.latitude,
    lon: windRaw.longitude,
    time: windRaw.current.time + ' IST',
    tempC: windRaw.current.temperature_2m,
    rhPct: windRaw.current.relative_humidity_2m,
    speedKmh: windRaw.current.wind_speed_10m,
    fromDeg: windRaw.current.wind_direction_10m,
    downwindDeg: PE.windFromToDownwindDeg(windRaw.current.wind_direction_10m),
    gustsKmh: windRaw.current.wind_gusts_10m,
  };
  const modelAqi = {
    lat: aqiRaw.latitude,
    lon: aqiRaw.longitude,
    time: aqiRaw.current.time + ' IST',
    usAqi: aqiRaw.current.us_aqi,
    pm25: aqiRaw.current.pm2_5,
    pm10: aqiRaw.current.pm10,
    so2: aqiRaw.current.sulphur_dioxide,
    no2: aqiRaw.current.nitrogen_dioxide,
    co: aqiRaw.current.carbon_monoxide,
    o3: aqiRaw.current.ozone,
    dust: aqiRaw.current.dust,
  };

  // 3. Smoke cone & OSM receptors around Dhanbad
  const baseCone = PE.buildSmokeCone(topCluster.centroidLat, topCluster.centroidLon, wind.fromDeg, wind.speedKmh, 2);
  const overpassRaw = readJson('overpass_dhanbad.json');
  const places = (overpassRaw.elements || []).map((el) => {
    const lat = el.lat !== undefined ? el.lat : (el.center && el.center.lat);
    const lon = el.lon !== undefined ? el.lon : (el.center && el.center.lon);
    const tags = el.tags || {};
    const type = tags.amenity || tags.healthcare || 'facility';
    return {
      id: el.id,
      name: fixOsmName(tags),
      type,
      lat: Number(Number(lat).toFixed(6)),
      lon: Number(Number(lon).toFixed(6)),
    };
  }).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && p.name !== 'Unnamed facility');

  const affectedReceptors = PE.findAffectedReceptors(baseCone, places, topCluster.centroidLat, topCluster.centroidLon, wind.speedKmh);

  // 4. OSRM real routes (shortest crossing cone vs clean detour)
  const osrmShortRaw = readJson('osrm_shortest.json');
  const osrmDetourRaw = readJson('osrm_detour.json');
  const shortRt = osrmShortRaw.routes[0];
  const detourRt = osrmDetourRaw.routes[0];
  const shortCoords = shortRt.geometry.coordinates.map((c) => [c[1], c[0]]);
  const detourCoords = detourRt.geometry.coordinates.map((c) => [c[1], c[0]]);
  const shortSimplified = simplifyCoords(shortCoords, 180);
  const detourSimplified = simplifyCoords(detourCoords, 240);
  const shortScore = PE.scoreDetour(shortSimplified, baseCone, shortRt.duration, wind.speedKmh);
  const detourScore = PE.scoreDetour(detourSimplified, baseCone, detourRt.duration, wind.speedKmh);

  const routes = {
    start: [osrmShortRaw.waypoints[0].location[1], osrmShortRaw.waypoints[0].location[0]],
    end: [osrmShortRaw.waypoints[osrmShortRaw.waypoints.length - 1].location[1], osrmShortRaw.waypoints[osrmShortRaw.waypoints.length - 1].location[0]],
    detourWaypoint: osrmDetourRaw.waypoints.length > 2
      ? [osrmDetourRaw.waypoints[1].location[1], osrmDetourRaw.waypoints[1].location[0]]
      : null,
    shortest: {
      distanceKm: Number((shortRt.distance / 1000).toFixed(2)),
      durationMin: Number((shortRt.duration / 60).toFixed(1)),
      durationSec: Math.round(shortRt.duration),
      coords: shortSimplified,
      baselineScore: shortScore,
    },
    detour: {
      distanceKm: Number((detourRt.distance / 1000).toFixed(2)),
      durationMin: Number((detourRt.duration / 60).toFixed(1)),
      durationSec: Math.round(detourRt.duration),
      coords: detourSimplified,
      baselineScore: detourScore,
    },
  };

  // 5. NDMA SACHET alerts
  const ndmaLinks = parseNdmaLinks(readText('ndma_sachet_india.xml'));
  const ndmaMatches = PE.matchNdmaAlerts(ndmaLinks, ['dhanbad', 'jharkhand', 'jharia', 'bokaro']);

  // 6. CPCB community proxy stations (pick nearest valid===true station using shared helper!)
  const cpcbRaw = readJson('cpcb_proxy_all.json');
  const cpcbList = Array.isArray(cpcbRaw.data) ? cpcbRaw.data : [];
  const normalizeCpcb = (s) => (s ? {
    stationId: s.station_id,
    name: s.name,
    city: s.city,
    state: s.state,
    lat: s.lat,
    lon: s.lon,
    hour: s.hour,
    aqi: s.aqi,
    category: s.category,
    dominant: s.dominant,
    valid: Boolean(s.valid),
    pollutantUnit: s.pollutant_unit || 'CPCB sub-index (0-500)',
    pollutants: s.pollutants || {},
    distFromClusterKm: Number(PE.haversineKm(topCluster.centroidLat, topCluster.centroidLon, s.lat, s.lon).toFixed(2)),
    distFromDhanbadRefKm: s.distKm,
  } : null);

  const cpcbPick = PE.selectNearestCpcbStation(cpcbList, 23.7562, 86.4060, 25, cpcbRaw.meta);
  const nearestValidCpcb = normalizeCpcb(cpcbPick.station);
  const nearestStaleCpcb = normalizeCpcb(cpcbPick.nearestStale);

  // 7. WorldPop v3 2025 population estimate
  const wpRaw = readJson('worldpop_dhanbad_cone.json');
  const worldPop = {
    totalPopulation: Math.round(Number(wpRaw.total_population) || 0),
    exactPopulation: wpRaw.total_population,
    areaKm2: Number(Number(wpRaw.area_km2).toFixed(2)),
    densityPerKm2: Math.round(Number(wpRaw.population_density) || 0),
    dataYear: wpRaw.data_year,
    dataSource: wpRaw.data_source,
  };

  // Compact top clusters (keep all 23 dual-confirmed + top 120 VIIRS-only for quick clicks)
  const dualClusters = clusters.filter((c) => c.dualConfirmed);
  const singleClusters = clusters.filter((c) => !c.dualConfirmed).slice(0, 120);

  const snapshot = {
    capturedAtUtc: '2027-01-01T08:17:00Z',
    capturedLabel: '2027-01-01',
    defaultStatus: 'CACHED',
    counts: {
      viirsCsvTotal: viirsRaw.length,
      viirsIndiaBbox: viirsIndia.length,
      viirsIndiaPolygon: viirsIndia.length,
      modisCsvTotal: modisRaw.length,
      modisIndiaBbox: modisIndia.length,
      modisIndiaPolygon: modisIndia.length,
      totalClusters: clusters.length,
      dualConfirmedClusters: dualClusters.length,
      overpassPlacesTotal: overpassRaw.elements.length,
      overpassNamedPlaces: places.length,
      affectedReceptorsDefault: affectedReceptors.length,
      ndmaTotalLinks: ndmaLinks.length,
      ndmaRegionMatches: ndmaMatches.length,
      cpcbTotalStations: cpcbList.length,
    },
    indiaBoundary: indiaBoundaryLatLon,
    timestamps: {
      viirsLatestUtc: viirsLatest,
      modisLatestUtc: modisLatest,
      windTime: wind.time,
      modelAqiTime: modelAqi.time,
      cpcbHourUtc: nearestValidCpcb ? nearestValidCpcb.hour : '',
    },
    topClusterId: topCluster.id,
    topCluster,
    clusters: dualClusters.concat(singleClusters),
    allFireDots,
    modisDots,
    wind,
    modelAqi,
    baseCone,
    places,
    affectedReceptors,
    routes,
    ndma: {
      totalLinks: ndmaLinks.length,
      matches: ndmaMatches,
      message: ndmaMatches.length === 0 ? 'No official alert for this area.' : ndmaMatches.length + ' official alert(s) matched.',
    },
    cpcb: {
      sourceName: 'CPCB Community Proxy (india-air-quality-api.vercel.app)',
      isOfficialGoI: false,
      totalStations: cpcbList.length,
      metaCount: cpcbRaw.meta ? cpcbRaw.meta.count : cpcbList.length,
      totalMatched: cpcbPick.totalMatched,
      truncated: cpcbPick.truncated,
      isDistant: cpcbPick.isDistant,
      warning: cpcbPick.warning,
      nearestValid: nearestValidCpcb,
      nearestStale: nearestStaleCpcb,
    },
    worldPop,
    insat: {
      imagePath: 'data/insat_3d_ir1.jpg',
      source: 'IMD INSAT-3D IR1 (mausam.imd.gov.in)',
      status: 'CACHED',
      mosdacFireStatus: 'BLOCKED',
      note: 'IMD INSAT-3D IR1 live weather image cached locally. MOSDAC INSAT fire/MIR layer timed out during capture — shown as architecture note only (no fake INSAT fire points).',
    },
  };

  const outJs = '// Auto-generated by build-snapshot.js from raw files in data/\nwindow.SKYSENTRA_SNAPSHOT = ' + JSON.stringify(snapshot) + ';\n';
  fs.writeFileSync(path.join(DATA_DIR, 'snapshot.js'), outJs, 'utf8');

  console.log('=== SkySentra Snapshot Built ===');
  console.log('Output: data/snapshot.js (' + Buffer.byteLength(outJs, 'utf8') + ' bytes)');
  console.log('Counts:', JSON.stringify(snapshot.counts));
  console.log('Timestamps:', JSON.stringify(snapshot.timestamps));
  console.log('Top cluster:', topCluster.id, topCluster.regionName, '(' + topCluster.centroidLat + ', ' + topCluster.centroidLon + ')', 'VIIRS=' + topCluster.count, 'MODIS=' + topCluster.modisCount, 'conf=' + topCluster.maxModisConfidence + '%', 'gap=' + topCluster.timeGapHrs + 'h', 'tier=' + topCluster.confidenceLabel, 'maxFRP=' + topCluster.maxFrp);
  console.log('Affected receptors (default wind):', affectedReceptors.map((r) => r.name + ' (' + r.type + ', ' + r.distKm + ' km, ETA ' + r.etaMin + ' min)'));
  console.log('Nearest valid CPCB:', nearestValidCpcb ? nearestValidCpcb.name + ' | ' + nearestValidCpcb.distFromDhanbadRefKm + ' km | AQI ' + nearestValidCpcb.aqi + ' | PM2.5 sub-idx ' + nearestValidCpcb.pollutants.pm25 + ' | PM10 sub-idx ' + nearestValidCpcb.pollutants.pm10 : 'none');
  console.log('OSRM shortest:', routes.start, '->', routes.end, '|', routes.shortest.distanceKm + ' km', routes.shortest.durationMin + ' min', 'exp=' + routes.shortest.baselineScore.exposureMin + ' min', 'score=' + routes.shortest.baselineScore.score);
  console.log('OSRM detour:', routes.start, '->', routes.detourWaypoint, '->', routes.end, '|', routes.detour.distanceKm + ' km', routes.detour.durationMin + ' min', 'exp=' + routes.detour.baselineScore.exposureMin + ' min', 'score=' + routes.detour.baselineScore.score);
  console.log('WorldPop:', worldPop.totalPopulation.toLocaleString(), '(' + worldPop.areaKm2 + ' km2,', worldPop.dataSource + ')');
  console.log('NDMA:', snapshot.ndma.message, '(' + snapshot.ndma.totalLinks + ' links checked)');
}

buildSnapshot();
