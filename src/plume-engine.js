(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.PlumeEngine = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EARTH_RADIUS_KM = 6371.0;

  function toRad(deg) {
    return (deg * Math.PI) / 180;
  }

  function toDeg(rad) {
    return (rad * 180) / Math.PI;
  }

  function clamp(val, lo, hi) {
    return Math.max(lo, Math.min(hi, val));
  }

  /**
   * Parse CSV text (handles CRLF/LF and quoted fields).
   * Converts numeric-looking cells where appropriate while preserving acq_time strings.
   */
  function parseCsv(text) {
    if (!text || typeof text !== 'string') return [];
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) return [];

    const parseLine = (line) => {
      const cells = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inQuotes) {
          if (ch === '"' && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else if (ch === '"') {
            inQuotes = false;
          } else {
            cur += ch;
          }
        } else {
          if (ch === '"') {
            inQuotes = true;
          } else if (ch === ',') {
            cells.push(cur);
            cur = '';
          } else {
            cur += ch;
          }
        }
      }
      cells.push(cur);
      return cells;
    };

    const headers = parseLine(lines[0]).map((h) => h.trim());
    const numericCols = new Set([
      'latitude', 'longitude', 'bright_ti4', 'bright_ti5', 'brightness',
      'bright_t31', 'scan', 'track', 'frp',
    ]);
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const vals = parseLine(lines[i]);
      if (vals.length === 0 || (vals.length === 1 && vals[0] === '')) continue;
      const row = {};
      for (let j = 0; j < headers.length; j++) {
        const key = headers[j];
        const raw = vals[j] !== undefined ? vals[j].trim() : '';
        if (numericCols.has(key)) {
          const num = Number(raw);
          row[key] = Number.isFinite(num) ? num : NaN;
        } else {
          row[key] = raw;
        }
      }
      if (Number.isFinite(row.latitude) && Number.isFinite(row.longitude)) {
        rows.push(row);
      }
    }
    return rows;
  }

  function haversineKm(lat1, lon1, lat2, lon2) {
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  }

  /**
   * Coarse India bounding box filter (6.5..37.5 N, 68..97.5 E, excluding SE corner lon > 92.5 && lat < 22.0).
   * Note: This is a coarse rectangular bbox, NOT an exact administrative border polygon.
   */
  function filterIndiaBbox(rows) {
    if (!Array.isArray(rows)) return [];
    return rows.filter((r) => {
      const lat = Number(r.latitude);
      const lon = Number(r.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
      if (lat < 6.5 || lat > 37.5 || lon < 68.0 || lon > 97.5) return false;
      if (lon > 92.5 && lat < 22.0) return false;
      return true;
    });
  }

  /**
   * Strict India boundary polygon filter using a GeoJSON [lon, lat] ring (e.g. data/india_boundary.geojson).
   * Note: Simplified national outline polygon; drops border detections in Pakistan, Myanmar, Bhutan, Nepal, Bangladesh, etc.
   */
  function filterIndiaPolygon(rows, geojsonRing) {
    if (!Array.isArray(rows) || !Array.isArray(geojsonRing) || geojsonRing.length < 3) return [];
    const latLonRing = geojsonRing.map((p) => (Array.isArray(p) ? [Number(p[1]), Number(p[0])] : [Number(p.lat), Number(p.lon)]));
    return rows.filter((r) => {
      const lat = Number(r.latitude);
      const lon = Number(r.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
      return pointInPolygon(lat, lon, latLonRing);
    });
  }

  function makeUtcIso(acqDate, acqTime) {
    if (!acqDate) return '';
    const t = String(acqTime || '0000').padStart(4, '0');
    return acqDate + 'T' + t.slice(0, 2) + ':' + t.slice(2, 4) + ':00Z';
  }

  /**
   * Greedy centroid clustering within radiusKm (default 10 km).
   * Returns clusters sorted by count descending, then maxFrp descending.
   */
  function clusterFires(rows, radiusKm) {
    const rKm = Number.isFinite(radiusKm) && radiusKm > 0 ? radiusKm : 10;
    if (!Array.isArray(rows) || rows.length === 0) return [];

    // Seed strongest fires first so centroids stabilize cleanly
    const sorted = rows.slice().sort((a, b) => (Number(b.frp) || 0) - (Number(a.frp) || 0));
    const clusters = [];

    for (const row of sorted) {
      let best = null;
      let bestDist = Infinity;
      for (const cl of clusters) {
        const d = haversineKm(cl.centroidLat, cl.centroidLon, row.latitude, row.longitude);
        if (d <= rKm && d < bestDist) {
          best = cl;
          bestDist = d;
        }
      }
      if (best) {
        best.rows.push(row);
        const n = best.rows.length;
        best.centroidLat = best.centroidLat + (row.latitude - best.centroidLat) / n;
        best.centroidLon = best.centroidLon + (row.longitude - best.centroidLon) / n;
      } else {
        clusters.push({
          centroidLat: row.latitude,
          centroidLon: row.longitude,
          rows: [row],
        });
      }
    }

    const finalized = clusters.map((cl, idx) => {
      let maxFrp = 0;
      let sumFrp = 0;
      let latestIso = '';
      let highConfCount = 0;
      for (const r of cl.rows) {
        const frp = Number.isFinite(r.frp) ? r.frp : 0;
        if (frp > maxFrp) maxFrp = frp;
        sumFrp += frp;
        const iso = makeUtcIso(r.acq_date, r.acq_time);
        if (iso > latestIso) latestIso = iso;
        if (String(r.confidence || '').toLowerCase() === 'high' || Number(r.confidence) >= 80) {
          highConfCount++;
        }
      }
      return {
        id: 'cluster-' + (idx + 1),
        centroidLat: Number(cl.centroidLat.toFixed(5)),
        centroidLon: Number(cl.centroidLon.toFixed(5)),
        count: cl.rows.length,
        maxFrp: Number(maxFrp.toFixed(2)),
        totalFrp: Number(sumFrp.toFixed(2)),
        highConfCount,
        latestTimestamp: latestIso,
        rows: cl.rows,
      };
    });

    finalized.sort((a, b) => (b.count - a.count) || (b.maxFrp - a.maxFrp));
    finalized.forEach((cl, i) => {
      cl.id = 'cluster-' + (i + 1);
    });
    return finalized;
  }

  /**
   * Match VIIRS clusters against MODIS detections within radiusKm.
   * Honestly assigns confidence tier on a coupled per-match check:
   * - dualConfirmed && ANY single matching MODIS row has conf >= 60 && timeGapHrs <= 6 -> "High" ("Dual-sat matched · High")
   * - dualConfirmed otherwise -> "Medium" ("Dual-sat matched · Medium")
   * - single satellite -> "Low/Medium" ("Single-sat · Low/Medium")
   */
  function matchDualSatellite(viirsClusters, modisRows, radiusKm) {
    const rKm = Number.isFinite(radiusKm) && radiusKm > 0 ? radiusKm : 10;
    const modis = Array.isArray(modisRows) ? modisRows : [];
    return (viirsClusters || []).map((cl) => {
      const matches = [];
      let maxModisConf = 0;
      let latestModisIso = '';
      let bestHigh = null; // qualifying row with conf >= 60 && gapHrs <= 6
      let bestAny = null;  // representative row for honest Medium reason (highest conf, tie-break smallest gap)
      const clLatestMs = cl.latestTimestamp ? Date.parse(cl.latestTimestamp) : NaN;

      for (const m of modis) {
        const d = haversineKm(cl.centroidLat, cl.centroidLon, m.latitude, m.longitude);
        if (d <= rKm) {
          const mIso = makeUtcIso(m.acq_date, m.acq_time);
          if (mIso > latestModisIso) latestModisIso = mIso;
          const mMs = mIso ? Date.parse(mIso) : NaN;
          const gapHrs = (Number.isFinite(clLatestMs) && Number.isFinite(mMs))
            ? Number((Math.abs(clLatestMs - mMs) / 36e5).toFixed(1))
            : null;
          const cNum = Number(m.confidence);
          const confVal = Number.isFinite(cNum) ? cNum : 0;
          if (confVal > maxModisConf) maxModisConf = confVal;

          const entry = {
            latitude: m.latitude,
            longitude: m.longitude,
            frp: m.frp,
            confidence: m.confidence,
            acq_date: m.acq_date,
            acq_time: m.acq_time,
            timestampUtc: mIso,
            timeGapHrs: gapHrs,
            distKm: Number(d.toFixed(2)),
          };
          matches.push(entry);

          if (confVal >= 60 && gapHrs !== null && gapHrs <= 6) {
            if (!bestHigh || confVal > bestHigh.confVal || (confVal === bestHigh.confVal && gapHrs < bestHigh.gapHrs)) {
              bestHigh = { confVal, gapHrs };
            }
          }
          if (!bestAny || confVal > bestAny.confVal || (confVal === bestAny.confVal && (gapHrs ?? Infinity) < (bestAny.gapHrs ?? Infinity))) {
            bestAny = { confVal, gapHrs };
          }
        }
      }
      const dualConfirmed = matches.length > 0;
      const repMatch = bestHigh || bestAny;
      const repGap = repMatch ? repMatch.gapHrs : null;
      const gapText = repGap !== null ? '~' + Math.round(repGap) + 'h gap' : '';

      let confidence = 'Low/Medium';
      let confidenceLabel = 'Single-sat · Low/Medium';
      let confidenceReason = 'VIIRS NOAA-20 only (no MODIS match within ' + rKm + ' km)';

      if (dualConfirmed) {
        if (bestHigh) {
          confidence = 'High';
          confidenceLabel = 'Dual-sat matched · High';
          confidenceReason = 'MODIS conf ' + bestHigh.confVal + '%, ' + gapText + ' vs VIIRS';
        } else {
          confidence = 'Medium';
          confidenceLabel = 'Dual-sat matched · Medium';
          const parts = ['MODIS conf ' + (bestAny ? bestAny.confVal : maxModisConf) + '%'];
          if (gapText) parts.push(gapText + ' vs VIIRS');
          confidenceReason = parts.join(', ');
        }
      }

      return {
        ...cl,
        dualConfirmed,
        modisMatches: matches,
        modisCount: matches.length,
        maxModisConfidence: dualConfirmed ? maxModisConf : null,
        modisLatestTimestamp: latestModisIso || null,
        timeGapHrs: repGap,
        confidence,
        confidenceLabel,
        confidenceReason,
      };
    });
  }

  function bearingDeg(lat1, lon1, lat2, lon2) {
    const phi1 = toRad(lat1);
    const phi2 = toRad(lat2);
    const dLam = toRad(lon2 - lon1);
    const y = Math.sin(dLam) * Math.cos(phi2);
    const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
    return (toDeg(Math.atan2(y, x)) + 360) % 360;
  }

  function windFromToDownwindDeg(fromDeg) {
    const n = Number(fromDeg);
    if (!Number.isFinite(n)) return 0;
    return (((n + 180) % 360) + 360) % 360;
  }

  function destinationPoint(lat, lon, bearingDegrees, distKm) {
    const br = toRad(bearingDegrees);
    const dr = distKm / EARTH_RADIUS_KM;
    const phi1 = toRad(lat);
    const lam1 = toRad(lon);
    const phi2 = Math.asin(Math.sin(phi1) * Math.cos(dr) + Math.cos(phi1) * Math.sin(dr) * Math.cos(br));
    const lam2 = lam1 + Math.atan2(Math.sin(br) * Math.sin(dr) * Math.cos(phi1), Math.cos(dr) - Math.sin(phi1) * Math.sin(phi2));
    return {
      lat: Number(toDeg(phi2).toFixed(6)),
      lon: Number(toDeg(lam2).toFixed(6)),
    };
  }

  /**
   * Build a downwind smoke cone sector polygon from origin.
   * Returns { originLat, originLon, windFromDeg, windSpeedKmh, downwindDeg, lengthKm, halfAngleDeg, polygon }.
   * polygon is a closed array of [lat, lon] pairs.
   */
  function buildSmokeCone(originLat, originLon, windFromDeg, windSpeedKmh, hours) {
    const hrs = Number.isFinite(hours) && hours > 0 ? hours : 2;
    const spd = Math.max(0, Number(windSpeedKmh) || 0);
    const downwindDeg = windFromToDownwindDeg(windFromDeg);
    const lengthKm = Number(clamp(spd * hrs, 6, 25).toFixed(2));
    // Wider dispersion cone in light/stagnant winds, tighter plume in strong winds
    const halfAngleDeg = Number(clamp(28 - spd * 0.6, 12, 24).toFixed(1));

    const pts = [[Number(originLat.toFixed(6)), Number(originLon.toFixed(6))]];
    const arcSteps = 16;
    for (let i = 0; i <= arcSteps; i++) {
      const frac = i / arcSteps;
      const az = (downwindDeg - halfAngleDeg + frac * halfAngleDeg * 2 + 360) % 360;
      const p = destinationPoint(originLat, originLon, az, lengthKm);
      pts.push([p.lat, p.lon]);
    }
    pts.push([Number(originLat.toFixed(6)), Number(originLon.toFixed(6))]);

    return {
      originLat: Number(originLat.toFixed(6)),
      originLon: Number(originLon.toFixed(6)),
      windFromDeg: ((Number(windFromDeg) % 360) + 360) % 360,
      windSpeedKmh: Number(spd.toFixed(1)),
      downwindDeg: Number(downwindDeg.toFixed(1)),
      hours: hrs,
      lengthKm,
      halfAngleDeg,
      polygon: pts,
    };
  }

  /**
   * Ray-casting point-in-polygon check.
   * Accepts polygon as array of [lat, lon] pairs or { lat, lon } objects.
   */
  function pointInPolygon(lat, lon, polygon) {
    if (!Array.isArray(polygon) || polygon.length < 3) return false;
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const pi = polygon[i];
      const pj = polygon[j];
      const yi = Array.isArray(pi) ? pi[0] : pi.lat;
      const xi = Array.isArray(pi) ? pi[1] : pi.lon;
      const yj = Array.isArray(pj) ? pj[0] : pj.lat;
      const xj = Array.isArray(pj) ? pj[1] : pj.lon;

      const intersect = ((yi > lat) !== (yj > lat)) &&
        (lon < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function findAffectedReceptors(cone, places, originLat, originLon, windSpeedKmh) {
    if (!cone || !Array.isArray(cone.polygon) || !Array.isArray(places)) return [];
    const spd = Math.max(1.0, Number(windSpeedKmh) || 1.0);
    const affected = [];
    for (const pl of places) {
      const lat = Number(pl.lat);
      const lon = Number(pl.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      if (pointInPolygon(lat, lon, cone.polygon)) {
        const distKm = haversineKm(originLat, originLon, lat, lon);
        const etaMin = Math.max(1, Math.round((distKm / spd) * 60));
        affected.push({
          id: pl.id,
          name: pl.name || 'Unnamed site',
          type: pl.type || 'facility',
          lat,
          lon,
          distKm: Number(distKm.toFixed(2)),
          etaMin,
        });
      }
    }
    affected.sort((a, b) => a.distKm - b.distKm);
    return affected;
  }

  /**
   * Score a driving route (array of [lat, lon] coordinates) against a smoke cone.
   * Note: durationSec is total driving duration; exposureMin approximates time spent inside the cone.
   */
  function scoreDetour(routeCoords, cone, durationSec, windSpeedKmh) {
    const coords = Array.isArray(routeCoords) ? routeCoords : [];
    const poly = cone && cone.polygon ? cone.polygon : [];
    if (coords.length === 0) {
      return { totalPts: 0, exposurePts: 0, exposureFrac: 0, exposureMin: 0, exposureKm: 0, totalKm: 0, score: 100 };
    }
    let exposurePts = 0;
    let totalKm = 0;
    let exposureKm = 0;
    for (let i = 0; i < coords.length; i++) {
      const c = coords[i];
      const lat = Array.isArray(c) ? c[0] : c.lat;
      const lon = Array.isArray(c) ? c[1] : c.lon;
      const inCone = pointInPolygon(lat, lon, poly);
      if (inCone) exposurePts++;
      if (i > 0) {
        const prev = coords[i - 1];
        const pLat = Array.isArray(prev) ? prev[0] : prev.lat;
        const pLon = Array.isArray(prev) ? prev[1] : prev.lon;
        const segKm = haversineKm(pLat, pLon, lat, lon);
        totalKm += segKm;
        const prevIn = pointInPolygon(pLat, pLon, poly);
        if (inCone && prevIn) exposureKm += segKm;
        else if (inCone || prevIn) exposureKm += segKm * 0.5;
      }
    }
    const exposureFrac = totalKm > 0 ? exposureKm / totalKm : (exposurePts / coords.length);
    const totalMin = (Number(durationSec) || 0) / 60;
    const exposureMin = Number((totalMin * exposureFrac).toFixed(1));
    const speedFactor = clamp((Number(windSpeedKmh) || 6) / 10, 0.5, 2.0);
    const penalty = exposureFrac * 70 + Math.min(30, totalMin * 0.5) * 0.3 * speedFactor;
    const score = Number(clamp(100 - penalty, 0, 100).toFixed(1));

    return {
      totalPts: coords.length,
      exposurePts,
      exposureFrac: Number(exposureFrac.toFixed(4)),
      exposureMin,
      exposureKm: Number(exposureKm.toFixed(2)),
      totalKm: Number(totalKm.toFixed(2)),
      score,
    };
  }

  function matchNdmaAlerts(alerts, regionKeywords) {
    if (!Array.isArray(alerts) || alerts.length === 0) return [];
    const kws = (Array.isArray(regionKeywords) ? regionKeywords : [])
      .map((k) => String(k || '').trim().toLowerCase())
      .filter(Boolean);
    if (kws.length === 0) return [];
    return alerts.filter((a) => {
      const hay = (typeof a === 'string' ? a : ((a.title || '') + ' ' + (a.description || '') + ' ' + (a.url || ''))).toLowerCase();
      return kws.some((kw) => hay.includes(kw));
    });
  }

  /**
   * Select the nearest valid CPCB station to (refLat, refLon) and flag distant (> farKm)
   * or truncated API responses honestly so faraway stations are never shown as local.
   */
  function selectNearestCpcbStation(stations, refLat, refLon, farKm, meta) {
    const threshold = Number.isFinite(Number(farKm)) && Number(farKm) > 0 ? Number(farKm) : 25;
    const list = Array.isArray(stations) ? stations : [];
    const totalMatched = meta && Number.isFinite(Number(meta.total_matched)) ? Number(meta.total_matched) : null;
    const truncated = totalMatched !== null && totalMatched > list.length;

    const validEnriched = [];
    const staleEnriched = [];
    for (const s of list) {
      const lat = Number(s && s.lat);
      const lon = Number(s && s.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const distKm = Number(haversineKm(refLat, refLon, lat, lon).toFixed(2));
      const enriched = { ...s, lat, lon, distKm };
      if (s.valid) validEnriched.push(enriched);
      else staleEnriched.push(enriched);
    }

    validEnriched.sort((a, b) => a.distKm - b.distKm);
    staleEnriched.sort((a, b) => a.distKm - b.distKm);

    const station = validEnriched[0] || null;
    const nearestStale = staleEnriched[0] || null;

    if (!station) {
      return {
        station: null,
        nearestStale,
        distKm: null,
        isDistant: false,
        truncated,
        totalMatched,
        warning: truncated
          ? 'No valid CPCB station in partial list (' + list.length + '/' + totalMatched + ')'
          : 'No valid CPCB station available',
      };
    }

    const isDistant = station.distKm > threshold;
    let warning = '';
    if (isDistant) {
      warning = 'Distant station (' + station.distKm.toFixed(2) + ' km away) — not local';
      if (truncated) warning += ' · partial list (' + list.length + '/' + totalMatched + ')';
    } else if (truncated) {
      warning = 'Partial station list (' + list.length + '/' + totalMatched + ') — closer station may be missing';
    }

    return {
      station,
      nearestStale,
      distKm: station.distKm,
      isDistant,
      truncated,
      totalMatched,
      warning,
    };
  }

  /**
   * Format a human-readable cluster label from available metadata only (never fabricates city names).
   */
  function formatClusterLabel(cl) {
    if (!cl) return 'Unknown cluster';
    if (cl.regionName) return String(cl.regionName);
    const rawId = String(cl.id || '').trim();
    const num = rawId.replace(/^cluster-/i, '').replace(/^C-/i, '');
    const code = num ? 'Cluster #' + num : 'Cluster';
    if (Number.isFinite(Number(cl.centroidLat)) && Number.isFinite(Number(cl.centroidLon))) {
      return code + ' (' + Number(cl.centroidLat).toFixed(2) + '°N, ' + Number(cl.centroidLon).toFixed(2) + '°E)';
    }
    return code;
  }

  /**
   * Check whether the active wind matches the baseline snapshot for BOTH direction and speed.
   */
  function isDefaultWindBaseline(isTop, windFromDeg, windSpeedKmh, baseFromDeg, baseSpeedKmh) {
    if (!isTop) return false;
    if (!Number.isFinite(Number(windFromDeg)) || !Number.isFinite(Number(baseFromDeg))) return false;
    if (!Number.isFinite(Number(windSpeedKmh)) || !Number.isFinite(Number(baseSpeedKmh))) return false;
    const rawDiff = Math.abs((((Number(windFromDeg) - Number(baseFromDeg)) % 360) + 540) % 360 - 180);
    const speedDiff = Math.abs(Number(windSpeedKmh) - Number(baseSpeedKmh));
    return rawDiff < 1 && speedDiff < 0.05;
  }

  /**
   * Extract live wind values from Open-Meteo `current` payload without carrying over stale cached gusts.
   */
  function extractLiveWind(current) {
    if (!current || !Number.isFinite(Number(current.wind_direction_10m)) || !Number.isFinite(Number(current.wind_speed_10m))) {
      return null;
    }
    const hasGust = current.wind_gusts_10m !== null &&
      current.wind_gusts_10m !== undefined &&
      current.wind_gusts_10m !== '' &&
      Number.isFinite(Number(current.wind_gusts_10m));
    return {
      fromDeg: Number(current.wind_direction_10m),
      speedKmh: Number(current.wind_speed_10m),
      gustsKmh: hasGust ? Number(current.wind_gusts_10m) : null,
      gustsStatus: hasGust ? 'LIVE' : 'UNAVAILABLE',
      time: current.time ? String(current.time) + ' IST' : '',
    };
  }

  const COMPASS_LABELS = {
    'ta-IN': {
      N: 'வடக்கு', NNE: 'வட-வடகிழக்கு', NE: 'வடகிழக்கு', ENE: 'கிழக்கு-வடகிழக்கு',
      E: 'கிழக்கு', ESE: 'கிழக்கு-தென்கிழக்கு', SE: 'தென்கிழக்கு', SSE: 'தெற்கு-தென்கிழக்கு',
      S: 'தெற்கு', SSW: 'தெற்கு-தென்மேற்கு', SW: 'தென்மேற்கு', WSW: 'மேற்கு-தென்மேற்கு',
      W: 'மேற்கு', WNW: 'மேற்கு-வடமேற்கு', NW: 'வடமேற்கு', NNW: 'வட-வடமேற்கு',
    },
    'hi-IN': {
      N: 'उत्तर', NNE: 'उत्तर-उत्तरपूर्व', NE: 'उत्तरपूर्व', ENE: 'पूर्व-उत्तरपूर्व',
      E: 'पूर्व', ESE: 'पूर्व-दक्षिणपूर्व', SE: 'दक्षिणपूर्व', SSE: 'दक्षिण-दक्षिणपूर्व',
      S: 'दक्षिण', SSW: 'दक्षिण-दक्षिणपश्चिम', SW: 'दक्षिणपश्चिम', WSW: 'पश्चिम-दक्षिणपश्चिम',
      W: 'पश्चिम', WNW: 'पश्चिम-उत्तरपश्चिम', NW: 'उत्तरपश्चिम', NNW: 'उत्तर-उत्तरपश्चिम',
    },
    'te-IN': {
      N: 'ఉత్తరం', NNE: 'ఉత్తర-ఈశాన్యం', NE: 'ఈశాన్యం', ENE: 'తూర్పు-ఈశాన్యం',
      E: 'తూర్పు', ESE: 'తూర్పు-ఆగ్నేయం', SE: 'ఆగ్నేయం', SSE: 'దక్షిణ-ఆగ్నేయం',
      S: 'దక్షిణం', SSW: 'దక్షిణ-నైరుతి', SW: 'నైరుతి', WSW: 'పడమర-నైరుతి',
      W: 'పడమర', WNW: 'పడమర-వాయవ్యం', NW: 'వాయవ్యం', NNW: 'ఉత్తర-వాయవ్యం',
    },
  };

  function localizeCompass(dirCode, lang) {
    const table = COMPASS_LABELS[lang];
    return (table && table[dirCode]) ? table[dirCode] : dirCode;
  }

  function localizeEtaText(etaMin, lang) {
    if (etaMin === null || etaMin === undefined || !Number.isFinite(Number(etaMin))) {
      if (lang === 'ta-IN') return 'விரைவில்';
      if (lang === 'hi-IN') return 'शीघ्र';
      if (lang === 'te-IN') return 'త్వరలో';
      return 'soon';
    }
    const n = Math.round(Number(etaMin));
    if (lang === 'ta-IN') return n + ' நிமிடம்';
    if (lang === 'hi-IN') return n + ' मिनट';
    if (lang === 'te-IN') return n + ' నిమిషాలు';
    return n + ' min';
  }

  /**
   * Resolve a city snapshot object from SNAP.cities while staying compatible with legacy single-city snapshots.
   */
  function resolveCitySnapshot(snap, cityKey) {
    if (!snap) return null;
    if (snap.cities && cityKey && snap.cities[cityKey]) return snap.cities[cityKey];
    if (snap.cities && snap.defaultCityKey && snap.cities[snap.defaultCityKey]) return snap.cities[snap.defaultCityKey];
    if (snap.cities) {
      const firstKey = Object.keys(snap.cities)[0];
      if (firstKey) return snap.cities[firstKey];
    }
    return {
      key: 'dhanbad',
      label: 'Dhanbad',
      shortName: 'Dhanbad',
      regionTitle: (snap.topCluster && snap.topCluster.regionName) || 'Dhanbad / Jharia Coalfield, Jharkhand',
      regionBadge: 'Deep Pilot: Dhanbad',
      inspectLabel: 'Inspect Dhanbad Cone',
      clusterId: snap.topClusterId,
      cluster: snap.topCluster,
      wind: snap.wind,
      modelAqi: snap.modelAqi,
      places: snap.places,
      routes: snap.routes,
      ndma: snap.ndma,
      cpcb: snap.cpcb,
      worldPop: snap.worldPop,
    };
  }

  /**
   * Return the honest wind reading to display for a selected cluster.
   * Prevents leaking one city's live wind reading onto another city/cluster after switching.
   */
  function resolveDisplayedWind(stateWind, cityWind, selectedClusterId) {
    const matchesSelected = Boolean(stateWind && stateWind.clusterId && stateWind.clusterId === selectedClusterId);
    if (matchesSelected) {
      return {
        speedKmh: stateWind.speedKmh,
        fromDeg: stateWind.fromDeg,
        gustsKmh: stateWind.gustsKmh,
        gustsStatus: stateWind.gustsStatus,
        time: stateWind.time,
        status: stateWind.status,
        isForSelected: true,
      };
    }
    const cw = cityWind || {};
    const hasGust = Number.isFinite(Number(cw.gustsKmh));
    return {
      speedKmh: Number(cw.speedKmh) || 0,
      fromDeg: Number(cw.fromDeg) || 0,
      gustsKmh: hasGust ? Number(cw.gustsKmh) : null,
      gustsStatus: hasGust ? 'CACHED' : 'UNAVAILABLE',
      time: cw.time || '',
      status: 'CACHED',
      isForSelected: false,
    };
  }

  /**
   * Generate up to 4 perpendicular candidate detour waypoints around a start->end corridor,
   * prioritizing points outside the active plume cone polygon.
   */
  function computePerpendicularDetourWaypoints(startLatLon, endLatLon, cone) {
    if (!Array.isArray(startLatLon) || !Array.isArray(endLatLon)) return [];
    const sLat = Number(startLatLon[0]);
    const sLon = Number(startLatLon[1]);
    const eLat = Number(endLatLon[0]);
    const eLon = Number(endLatLon[1]);
    if (![sLat, sLon, eLat, eLon].every(Number.isFinite)) return [];
    const distKm = haversineKm(sLat, sLon, eLat, eLon);
    if (distKm < 0.5) return [];
    const midLat = (sLat + eLat) / 2;
    const midLon = (sLon + eLon) / 2;
    const corridorBr = bearingDeg(sLat, sLon, eLat, eLon);
    const poly = cone && Array.isArray(cone.polygon) ? cone.polygon : [];
    const offsets = [
      { angle: (corridorBr + 90) % 360, mult: 0.45 },
      { angle: (corridorBr + 270) % 360, mult: 0.45 },
      { angle: (corridorBr + 90) % 360, mult: 0.85 },
      { angle: (corridorBr + 270) % 360, mult: 0.85 },
    ];
    const candidates = offsets.map((o) => {
      const offKm = clamp(distKm * o.mult, 4, 28);
      const pt = destinationPoint(midLat, midLon, o.angle, offKm);
      return {
        coords: [pt.lat, pt.lon],
        outsideCone: poly.length >= 3 ? !pointInPolygon(pt.lat, pt.lon, poly) : true,
        offsetKm: Number(offKm.toFixed(1)),
      };
    });
    candidates.sort((a, b) => Number(b.outsideCone) - Number(a.outsideCone) || a.offsetKm - b.offsetKm);
    return candidates;
  }

  /**
   * Build a wa.me draft share URL (user chooses recipient; zero auto-dispatch).
   */
  function buildWhatsAppShareUrl(info) {
    const cityLabel = (info && info.cityLabel) || 'SkySentra alert';
    const windSummary = (info && info.windSummary) || '';
    const sites = Array.isArray(info && info.topSites) ? info.topSites.slice(0, 4) : [];
    const earliestEta = info && info.earliestEtaMin !== null && info.earliestEtaMin !== undefined
      ? '~' + Math.round(Number(info.earliestEtaMin)) + ' min'
      : 'N/A';
    const smokeSaved = info && Number.isFinite(Number(info.smokeSavedMin))
      ? Number(info.smokeSavedMin).toFixed(1) + ' min'
      : '0.0 min';
    const routeSummary = (info && info.routeSummary) || ('Detour saves ' + smokeSaved + ' smoke');
    const url = (info && info.liveUrl) || 'https://karthik4432n.github.io/SkySentra/';
    const lines = [
      'SkySentra Smoke Alert — ' + cityLabel,
      windSummary ? 'Wind / cone: ' + windSummary : '',
      sites.length
        ? 'Top affected sites (' + sites.length + '): ' + sites.map((s) => s.name + (s.etaMin ? ' (' + s.etaMin + 'm)' : '')).join(', ')
        : 'Top affected sites: None inside current cone',
      'Earliest ETA: ' + earliestEta,
      'Route: ' + routeSummary,
      'Live view: ' + url,
    ].filter(Boolean);
    return 'https://wa.me/?text=' + encodeURIComponent(lines.join('\n'));
  }

  const DHANBAD_VOICE_CLIPS = {
    'en-IN': 'assets/voice/dhanbad-en.mp3',
    'hi-IN': 'assets/voice/dhanbad-hi.mp3',
    'ta-IN': 'assets/voice/dhanbad-ta.mp3',
    'te-IN': 'assets/voice/dhanbad-te.mp3',
  };

  /**
   * Return the pre-recorded neural MP3 path ONLY when viewing the default Dhanbad baseline cone.
   * For other cities, non-default clusters, or adjusted wind angles/speeds, return null so browser speechSynthesis is used honestly.
   */
  function resolveVoiceClipPath(cityKey, isDefaultBaseline, lang) {
    if (cityKey !== 'dhanbad' || !isDefaultBaseline) return null;
    return DHANBAD_VOICE_CLIPS[lang] || null;
  }

  const NDMA_FIRE_RE = /fire|smoke|wildfire|forest fire|haze|air quality|stubble/i;
  const NDMA_HAZARD_LABELS = [
    [/very dense fog|dense fog|fog/i, 'Dense Fog'],
    [/cold wave/i, 'Cold Wave'],
    [/thunderstorm/i, 'Thunderstorm'],
    [/heat wave/i, 'Heat Wave'],
    [/heavy rain|rainfall/i, 'Heavy Rain'],
    [/lightning/i, 'Lightning'],
    [/dust storm/i, 'Dust Storm'],
    [/squall/i, 'Squall'],
    [/cyclone/i, 'Cyclone'],
    [/flood/i, 'Flood'],
  ];

  /**
   * Classify matched NDMA CAP advisories into fire/smoke alerts vs non-fire weather advisories.
   * Non-fire matches MUST render as amber warning (never green "ok").
   */
  function classifyNdmaAlerts(ndma) {
    const matches = (ndma && Array.isArray(ndma.matches)) ? ndma.matches : [];
    const totalLinks = (ndma && Number.isFinite(Number(ndma.totalLinks))) ? Number(ndma.totalLinks) : 0;
    const fireMatches = [];
    const nonFireMatches = [];
    const hazardSet = new Set();

    for (const m of matches) {
      const title = typeof m === 'string' ? m : String((m && m.title) || '');
      if (NDMA_FIRE_RE.test(title)) {
        fireMatches.push(m);
      } else {
        nonFireMatches.push(m);
        let matched = false;
        for (const [re, label] of NDMA_HAZARD_LABELS) {
          if (re.test(title)) {
            hazardSet.add(label);
            matched = true;
          }
        }
        if (!matched) hazardSet.add('Other weather');
      }
    }

    const total = matches.length;
    const fireCount = fireMatches.length;
    const nonFireCount = nonFireMatches.length;
    const hazardLabel = Array.from(hazardSet).slice(0, 3).join(' / ');

    if (total === 0) {
      return {
        total: 0,
        totalLinks,
        fireCount: 0,
        nonFireCount: 0,
        tone: 'ok',
        badgeClass: 'is-ok',
        hazardLabel: '',
        summary: 'No official alert for this area',
        fireMatches,
        nonFireMatches,
      };
    }

    if (fireCount === 0) {
      const advWord = total === 1 ? 'advisory' : 'advisories';
      return {
        total,
        totalLinks,
        fireCount: 0,
        nonFireCount,
        tone: 'warn',
        badgeClass: 'is-smoke',
        hazardLabel: hazardLabel || 'Weather',
        summary: total + ' ' + advWord + ' matched (non-fire: ' + (hazardLabel || 'Weather') + ' — not fire alerts)',
        fireMatches,
        nonFireMatches,
      };
    }

    const fireWord = fireCount === 1 ? 'alert' : 'alerts';
    return {
      total,
      totalLinks,
      fireCount,
      nonFireCount,
      tone: 'alert',
      badgeClass: 'is-fire',
      hazardLabel,
      summary: fireCount + ' fire/smoke ' + fireWord + ' matched (' + total + ' total NDMA)',
      fireMatches,
      nonFireMatches,
    };
  }

  function formatHotspotCount(count) {
    const n = Number(count) || 0;
    return n === 1 ? '1 pt' : n + ' pts';
  }

  function routesHaveSameGeometry(a, b) {
    const ac = (a && Array.isArray(a.coords)) ? a.coords : [];
    const bc = (b && Array.isArray(b.coords)) ? b.coords : [];
    if (!ac.length || ac.length !== bc.length) return false;
    const sampleIdx = [0, Math.floor(ac.length / 2), ac.length - 1];
    return sampleIdx.every((i) => {
      const pa = ac[i];
      const pb = bc[i];
      return Math.abs(pa[0] - pb[0]) < 1e-5 && Math.abs(pa[1] - pb[1]) < 1e-5;
    });
  }

  /**
   * Describe shortest vs detour route comparison honestly, handling identical/tied paths cleanly.
   */
  function describeRouteComparison(shortest, detour, shortScore, detourScore) {
    const sDist = Number(shortest && shortest.distanceKm) || 0;
    const dDist = Number(detour && detour.distanceKm) || 0;
    const sDur = Number(shortest && shortest.durationMin) || 0;
    const dDur = Number(detour && detour.durationMin) || 0;
    const sExp = Number(shortScore && shortScore.exposureMin) || 0;
    const dExp = Number(detourScore && detourScore.exposureMin) || 0;
    const identical =
      routesHaveSameGeometry(shortest, detour) ||
      (Math.abs(sDist - dDist) < 0.02 && Math.abs(sDur - dDur) < 0.1 && Math.abs(sExp - dExp) < 0.05);

    if (identical) {
      return {
        mode: 'identical',
        identical: true,
        detourBetter: false,
        tieExposure: true,
        savedMin: 0,
        shortSavedMin: 0,
        extraMin: 0,
        bestBadge: 'Tie · identical path',
        bestBadgeClass: 'is-smoke',
        shortCardClass: 'is-tie',
        detourCardClass: 'is-tie',
        shortMapCardClass: 'is-tie',
        detourMapCardClass: 'is-tie',
        shortMapTitle: 'Tie · identical path',
        shortMapNote: 'No cleaner road detour',
        detourMapTitle: 'Tie · identical path',
        detourMapNote: 'No cleaner road detour',
        shortLeaderColor: 'rgba(245, 158, 11, 0.85)',
        detourLeaderColor: 'rgba(245, 158, 11, 0.85)',
        savedTag: 'Best route',
        savedValue: 'Tie · identical path',
        extraNote: 'No cleaner road detour',
        briefLine: 'Tie · identical path (no cleaner road detour)',
      };
    }

    const detourBetter = dExp < sExp;
    const tieExposure = Math.abs(dExp - sExp) < 0.05;
    const savedMin = Math.max(0, Number((sExp - dExp).toFixed(1)));
    const shortSavedMin = Math.max(0, Number((dExp - sExp).toFixed(1)));
    const extraMin = Number((dDur - sDur).toFixed(1));

    if (detourBetter) {
      return {
        mode: 'detour',
        identical: false,
        detourBetter: true,
        tieExposure: false,
        savedMin,
        shortSavedMin: 0,
        extraMin,
        bestBadge: 'Detour cleaner',
        bestBadgeClass: 'is-ok',
        shortCardClass: 'is-danger',
        detourCardClass: 'is-ok',
        shortMapCardClass: 'is-short',
        detourMapCardClass: 'is-detour',
        shortMapTitle: 'Shortest route',
        shortMapNote: 'Through smoke',
        detourMapTitle: 'Clean detour',
        detourMapNote: 'Avoids cone',
        shortLeaderColor: 'rgba(239, 68, 68, 0.85)',
        detourLeaderColor: 'rgba(34, 197, 94, 0.85)',
        savedTag: 'Smoke saved',
        savedValue: savedMin.toFixed(1) + ' min',
        extraNote: '+' + extraMin.toFixed(1) + ' min drive',
        briefLine: 'Clean detour · saves ' + savedMin.toFixed(1) + ' min smoke',
      };
    }

    if (tieExposure) {
      return {
        mode: 'tie-exposure',
        identical: false,
        detourBetter: false,
        tieExposure: true,
        savedMin: 0,
        shortSavedMin: 0,
        extraMin,
        bestBadge: 'Shortest (tie)',
        bestBadgeClass: 'is-ok',
        shortCardClass: 'is-ok',
        detourCardClass: 'is-tie',
        shortMapCardClass: 'is-detour',
        detourMapCardClass: 'is-tie',
        shortMapTitle: 'Shortest (tie)',
        shortMapNote: 'Faster, same smoke',
        detourMapTitle: 'Detour (tie)',
        detourMapNote: 'Same smoke, longer',
        shortLeaderColor: 'rgba(34, 197, 94, 0.85)',
        detourLeaderColor: 'rgba(245, 158, 11, 0.85)',
        savedTag: 'Best route',
        savedValue: 'Shortest (tie)',
        extraNote: 'Saves ' + Math.abs(extraMin).toFixed(1) + ' min',
        briefLine: 'Shortest route · tie (' + sExp.toFixed(1) + ' min smoke)',
      };
    }

    return {
      mode: 'shortest',
      identical: false,
      detourBetter: false,
      tieExposure: false,
      savedMin: 0,
      shortSavedMin,
      extraMin,
      bestBadge: 'Shortest cleaner',
      bestBadgeClass: 'is-ok',
      shortCardClass: 'is-ok',
      detourCardClass: 'is-danger',
      shortMapCardClass: 'is-detour',
      detourMapCardClass: 'is-short',
      shortMapTitle: 'Shortest (cleaner)',
      shortMapNote: 'Cleaner path',
      detourMapTitle: 'Detour route',
      detourMapNote: 'Enters cone',
      shortLeaderColor: 'rgba(34, 197, 94, 0.85)',
      detourLeaderColor: 'rgba(239, 68, 68, 0.85)',
      savedTag: 'Best route',
      savedValue: 'Shortest cleaner',
      extraNote: 'Detour +' + shortSavedMin.toFixed(1) + ' min smoke',
      briefLine: 'Shortest route cleaner · saves ' + shortSavedMin.toFixed(1) + ' min smoke',
    };
  }

  return {
    parseCsv,
    haversineKm,
    filterIndiaBbox,
    filterIndiaPolygon,
    clusterFires,
    matchDualSatellite,
    bearingDeg,
    windFromToDownwindDeg,
    destinationPoint,
    buildSmokeCone,
    pointInPolygon,
    findAffectedReceptors,
    scoreDetour,
    matchNdmaAlerts,
    classifyNdmaAlerts,
    formatHotspotCount,
    describeRouteComparison,
    selectNearestCpcbStation,
    formatClusterLabel,
    isDefaultWindBaseline,
    extractLiveWind,
    localizeCompass,
    localizeEtaText,
    resolveCitySnapshot,
    resolveDisplayedWind,
    computePerpendicularDetourWaypoints,
    buildWhatsAppShareUrl,
    resolveVoiceClipPath,
  };
});
