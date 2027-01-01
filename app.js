(function () {
  'use strict';

  const PE = window.PlumeEngine;
  const SNAP = window.SKYSENTRA_SNAPSHOT;
  if (!PE || !SNAP) {
    console.error('SkySentra: PlumeEngine or SKYSENTRA_SNAPSHOT missing.');
    return;
  }

  const TOTAL_SOURCES = 11;

  const DEFAULT_CITY = PE.resolveCitySnapshot(SNAP, SNAP.defaultCityKey || 'dhanbad');

  // Mutable runtime state (initialized from honest cached snapshot)
  const state = {
    screen: 'live', // 'live' | 'detour' | 'brief'
    cityKey: DEFAULT_CITY.key,
    filterMode: 'all', // 'all' | 'dual'
    zoomedCluster: false,
    selectedCluster: DEFAULT_CITY.cluster,
    windFromDeg: DEFAULT_CITY.wind.fromDeg,
    windSpeedKmh: DEFAULT_CITY.wind.speedKmh,
    windGustsKmh: Number.isFinite(DEFAULT_CITY.wind.gustsKmh) ? DEFAULT_CITY.wind.gustsKmh : null,
    windGustsStatus: Number.isFinite(DEFAULT_CITY.wind.gustsKmh) ? 'CACHED' : 'UNAVAILABLE',
    windTime: DEFAULT_CITY.wind.time,
    windStatus: 'CACHED',
    windClusterId: DEFAULT_CITY.clusterId,
    modelAqi: { ...DEFAULT_CITY.modelAqi },
    modelAqiStatus: 'MODEL',
    modelAqiClusterId: DEFAULT_CITY.clusterId,
    cpcbNearest: DEFAULT_CITY.cpcb.nearestValid ? { ...DEFAULT_CITY.cpcb.nearestValid } : null,
    cpcbNearestStale: DEFAULT_CITY.cpcb.nearestStale ? { ...DEFAULT_CITY.cpcb.nearestStale } : null,
    cpcbIsDistant: Boolean(DEFAULT_CITY.cpcb.isDistant),
    cpcbTruncated: Boolean(DEFAULT_CITY.cpcb.truncated),
    cpcbWarning: DEFAULT_CITY.cpcb.warning || '',
    cpcbStatus: 'CACHED',
    cpcbClusterId: DEFAULT_CITY.clusterId,
    firmsStatus: 'CACHED',
    liveSourcesCount: 0,
    liveCone: null,
    refCone: null,
    affectedReceptors: [],
    shortScore: null,
    detourScore: null,
    allFiresCount: SNAP.counts.viirsIndiaPolygon || SNAP.counts.viirsIndiaBbox,
    dualCount: SNAP.counts.dualConfirmedClusters,
    allFireDots: SNAP.allFireDots,
    clusters: SNAP.clusters,
    leafletOk: typeof window.L !== 'undefined',
    tilesFailedLive: false,
    tilesFailedDetour: false,
    cachedVoices: [],
    voicePlaySeq: 0,
    customRoute: null,
    liveMap: null,
    liveLayers: {},
    detourMap: null,
    detourLayers: {},
  };

  function activeCity() {
    return PE.resolveCitySnapshot(SNAP, state.cityKey);
  }

  function activeRoutes() {
    return (state.customRoute && state.customRoute.routes) ? state.customRoute.routes : (activeCity().routes || SNAP.routes);
  }

  function activeWorldPop() {
    return activeCity().worldPop || SNAP.worldPop;
  }

  function activeWindDisplay() {
    return PE.resolveDisplayedWind(
      {
        clusterId: state.windClusterId,
        speedKmh: state.windSpeedKmh,
        fromDeg: state.windFromDeg,
        gustsKmh: state.windGustsKmh,
        gustsStatus: state.windGustsStatus,
        time: state.windTime,
        status: state.windStatus,
      },
      activeCity().wind,
      state.selectedCluster.id
    );
  }

  const $ = (id) => document.getElementById(id);

  function compassDir(deg) {
    const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    return dirs[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatUtcShort(iso) {
    if (!iso) return '—';
    return String(iso).replace('T', ' ').replace(':00.000Z', 'Z').replace(':00Z', 'Z');
  }

  function shortSiteName(name, maxLen) {
    const s = String(name || 'Site').trim();
    return s.length > maxLen ? s.slice(0, maxLen - 1).trim() + '…' : s;
  }

  function shortStationName(name) {
    const s = String(name || 'CPCB station').split(' - ')[0].trim();
    const parts = s.split(',');
    return parts.length > 1 ? parts[parts.length - 1].trim() : shortSiteName(s, 22);
  }

  function shortSiteAction(type, dir) {
    const t = String(type || '').toLowerCase();
    if (t.includes('school')) return 'Shift outdoor classes indoors; close ' + dir + ' windows.';
    if (t.includes('hospital')) return 'Close ' + dir + ' vents; check indoor filtration and standby masks.';
    if (t.includes('clinic')) return 'Close ' + dir + ' doors/windows; limit outdoor waiting.';
    return 'Close ' + dir + ' windows and limit outdoor exposure.';
  }

  function toggleControlled(btnId) {
    const btn = $(btnId);
    if (!btn) return;
    const targetId = btn.getAttribute('aria-controls');
    const target = targetId ? $(targetId) : null;
    const nextOpen = btn.getAttribute('aria-expanded') !== 'true';
    btn.setAttribute('aria-expanded', String(nextOpen));
    if (target) target.hidden = !nextOpen;
  }

  function openSourcesDrawer() {
    $('sources-backdrop').hidden = false;
    $('sources-drawer').hidden = false;
    const closeBtn = $('btn-close-sources');
    if (closeBtn) closeBtn.focus();
  }

  function closeSourcesDrawer() {
    $('sources-backdrop').hidden = true;
    $('sources-drawer').hidden = true;
  }

  function shortClusterId(id) {
    return String(id || 'cluster-1').replace('cluster-', 'C-');
  }

  function isTopClusterSelected() {
    return state.selectedCluster.id === activeCity().clusterId;
  }

  function facilitySvg(type, size) {
    const sz = size || 13;
    const t = String(type || '').toLowerCase();
    if (t.includes('hospital') || t.includes('clinic')) {
      return '<svg viewBox="0 0 16 16" width="' + sz + '" height="' + sz + '" fill="none" aria-hidden="true">' +
        '<rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2.2" stroke="currentColor" stroke-width="1.4"/>' +
        '<path d="M8 5V11M5 8H11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
    }
    return '<svg viewBox="0 0 16 16" width="' + sz + '" height="' + sz + '" fill="none" aria-hidden="true">' +
      '<path d="M1.8 6.4L8 3.2L14.2 6.4L8 9.6L1.8 6.4Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/>' +
      '<path d="M4.3 7.8V11.2C4.3 12.1 6 13 8 13C10 13 11.7 12.1 11.7 11.2V7.8" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>';
  }

  function countFacilityTypes(list) {
    let schools = 0;
    let hospitals = 0;
    let clinics = 0;
    for (const r of list || []) {
      const t = String(r.type || '').toLowerCase();
      if (t.includes('school')) schools++;
      else if (t.includes('hospital')) hospitals++;
      else clinics++;
    }
    return { schools, hospitals, clinics };
  }

  function facilityCategoryLabel(list) {
    const { schools, hospitals, clinics } = countFacilityTypes(list);
    const parts = [];
    if (schools > 0) parts.push('schools');
    if (hospitals > 0) parts.push('hospitals');
    if (clinics > 0) parts.push('clinics');
    if (!parts.length) return 'mapped facilities';
    return parts.join(', ').replace(/, ([^,]*)$/, ' & $1');
  }

  function facilityBreakdownText(list) {
    const { schools, hospitals, clinics } = countFacilityTypes(list);
    const parts = [];
    if (schools > 0) parts.push(schools + ' school' + (schools === 1 ? '' : 's'));
    if (hospitals > 0) parts.push(hospitals + ' hospital' + (hospitals === 1 ? '' : 's'));
    if (clinics > 0) parts.push(clinics + ' clinic' + (clinics === 1 ? '' : 's'));
    return parts.join(', ');
  }

  function confBadgeClass(conf) {
    if (conf === 'High') return 'is-ok';
    if (conf === 'Medium') return 'is-smoke';
    return '';
  }

  function cpcbCategoryInfo(aqi) {
    const v = Number(aqi);
    if (!Number.isFinite(v)) return { label: 'N/A', badge: '', scoreCls: '' };
    if (v <= 50) return { label: 'GOOD', badge: 'is-ok', scoreCls: 'is-good' };
    if (v <= 100) return { label: 'SATISFACTORY', badge: 'is-ok', scoreCls: 'is-good' };
    if (v <= 200) return { label: 'MODERATE', badge: 'is-smoke', scoreCls: 'is-mod' };
    if (v <= 300) return { label: 'POOR', badge: 'is-fire', scoreCls: '' };
    return { label: 'VERY POOR', badge: 'is-fire', scoreCls: '' };
  }

  function recomputeGeometry() {
    const cl = state.selectedCluster;
    const city = activeCity();
    const rts = activeRoutes();
    state.liveCone = PE.buildSmokeCone(cl.centroidLat, cl.centroidLon, state.windFromDeg, state.windSpeedKmh, 2);
    state.refCone = isTopClusterSelected()
      ? state.liveCone
      : PE.buildSmokeCone(city.cluster.centroidLat, city.cluster.centroidLon, state.windFromDeg, state.windSpeedKmh, 2);
    state.affectedReceptors = PE.findAffectedReceptors(state.refCone, city.places, city.cluster.centroidLat, city.cluster.centroidLon, state.windSpeedKmh);
    state.shortScore = PE.scoreDetour(rts.shortest.coords, state.refCone, rts.shortest.durationSec, state.windSpeedKmh);
    state.detourScore = PE.scoreDetour(rts.detour.coords, state.refCone, rts.detour.durationSec, state.windSpeedKmh);
  }

  function formatClusterLabel(cl) {
    return PE.formatClusterLabel(cl);
  }

  function isLiveForSelected(clusterId) {
    return clusterId === state.selectedCluster.id;
  }

  function formatGustLine(windObj) {
    const w = windObj || activeWindDisplay();
    if (Number.isFinite(w.gustsKmh)) {
      return 'Gusts ' + w.gustsKmh.toFixed(1) + ' km/h · Open-Meteo ' + w.gustsStatus;
    }
    return 'Gusts unavailable · Open-Meteo ' + w.status;
  }

  function formatWorldPopLine(wp, city, isTop, isDefaultWind) {
    if (!wp || wp.status === 'UNAVAILABLE' || !Number.isFinite(wp.totalPopulation)) {
      return 'Population: UNAVAILABLE (WorldPop API did not return data for ' + (city.shortName || city.label) + ' cone)';
    }
    const areaTxt = wp.areaKm2 !== null && Number.isFinite(wp.areaKm2) ? wp.areaKm2.toFixed(1) + ' km²' : 'saved';
    const baseDir = Math.round(city.wind.fromDeg);
    const baseSpd = city.wind.speedKmh.toFixed(1);
    const dirCode = compassDir(city.wind.downwindDeg !== undefined ? city.wind.downwindDeg : PE.windFromToDownwindDeg(city.wind.fromDeg));
    if (!isTop) {
      return 'ESTIMATE: ' + wp.totalPopulation.toLocaleString() + ' in saved ' + city.shortName + ' ' + areaTxt + ' ' + dirCode + ' polygon';
    }
    if (isDefaultWind) {
      return 'ESTIMATE: ' + wp.totalPopulation.toLocaleString() + ' in saved ' + areaTxt + ' ' + dirCode + ' polygon';
    }
    return 'Saved ' + dirCode + ' polygon: ' + wp.totalPopulation.toLocaleString() + ' (' + areaTxt + ' · baseline ' + baseDir + '° / ' + baseSpd + ' km/h only)';
  }

  function updateExposureScrollCue() {
    const wrap = $('live-exp-wrap');
    const list = $('live-receptor-list');
    const hint = $('live-exp-hint');
    if (!wrap || !list || !hint) return;
    const isScrollable = list.scrollHeight > list.clientHeight + 4;
    const atBottom = list.scrollTop + list.clientHeight >= list.scrollHeight - 4;
    const showCue = isScrollable && !atBottom;
    wrap.classList.toggle('has-more', showCue);
    hint.hidden = !showCue;
  }

  function buildVoiceTranscript(lang) {
    const cl = state.selectedCluster;
    const isTop = isTopClusterSelected();
    const region = formatClusterLabel(cl);
    const dirCode = compassDir(state.liveCone.downwindDeg);
    const dir = PE.localizeCompass(dirCode, lang);
    const nSites = state.affectedReceptors.length;
    const { schools } = countFacilityTypes(state.affectedReceptors);
    const first = state.affectedReceptors[0];
    const sExp = state.shortScore.exposureMin;
    const dExp = state.detourScore.exposureMin;
    const detourBetter = dExp < sExp;
    const saved = Math.max(0, sExp - dExp).toFixed(1);
    const extraMin = Math.max(0, activeRoutes().detour.durationMin - activeRoutes().shortest.durationMin).toFixed(1);
    const etaTxt = PE.localizeEtaText(first ? first.etaMin : null, lang);
    const siteTxt = first ? first.name : (lang === 'ta-IN' ? 'காற்று வீசும் பகுதிகள்' : lang === 'hi-IN' ? 'हवा की दिशा वाले क्षेत्र' : lang === 'te-IN' ? 'గాలి వీచే ప్రాంతాలు' : 'downwind areas');

    const refNoteEn = isTop ? '' : ' (Dhanbad C-1 reference snapshot used for facilities and routes.)';
    const refNoteHi = isTop ? '' : ' (सुविधाओं और रास्तों के लिए धनबाद क्लस्टर-1 संदर्भ डेटा दिखाया गया है।)';
    const refNoteTa = isTop ? '' : ' (நிறுவனங்கள் மற்றும் பாதைகளுக்கு தன்பாத் கிளஸ்டர்-1 குறிப்பு தரவு காட்டப்படுகிறது.)';
    const refNoteTe = isTop ? '' : ' (కేంద్రాలు మరియు మార్గాలకు ధన్‌బాద్ క్లస్టర్-1 సూచన డేటా చూపబడింది.)';

    if (lang === 'hi-IN') {
      const targetHi = schools > 0 ? 'स्कूल/अस्पताल' : (nSites > 0 ? 'अस्पताल/क्लिनिक' : 'मैप की गई सुविधाएं');
      const indoorHi = schools > 0 ? 'खिड़कियां बंद रखें और बाहर की कक्षाएं अंदर करें।' : 'खिड़कियां बंद रखें और बाहरी गतिविधि सीमित करें।';
      const routeHi = detourBetter
        ? `साफ रास्ता ${saved} मिनट धुएं का जोखिम कम करता है।`
        : (dExp === sExp
          ? `दोनों रास्तों में धुएं का जोखिम बराबर (${sExp.toFixed(1)} मिनट) है; छोटा रास्ता लें और ${extraMin} मिनट बचाएं।`
          : `छोटा रास्ता अधिक साफ है (${sExp.toFixed(1)} मिनट बनाम ${dExp.toFixed(1)} मिनट धुआं); वही चुनें और ${extraMin} मिनट बचाएं।`);
      return `स्काईसेंट्रा चेतावनी: ${region} के पास आग का पता चला है। हवा ${state.windSpeedKmh} किमी/घंटा की गति से ${dir} दिशा में बह रही है। ${nSites} ${targetHi} (${siteTxt}) धुएं के दायरे में हैं; आगमन लगभग ${etaTxt}। ${indoorHi} ${routeHi}${refNoteHi}`;
    }
    if (lang === 'ta-IN') {
      const targetTa = schools > 0 ? 'பள்ளி/மருத்துவமனைகள்' : (nSites > 0 ? 'மருத்துவமனைகள்/கிளினிக்குகள்' : 'வரைபட இடங்கள்');
      const indoorTa = schools > 0 ? 'ஜன்னல்களை மூடவும், வெளிப்புற வகுப்புகளை உள்ளே மாற்றவும்.' : 'ஜன்னல்களை மூடவும், வெளிப்புற நடமாட்டத்தைக் குறைக்கவும்.';
      const routeTa = detourBetter
        ? `மாற்றுப் பாதை ${saved} நிமிட புகைப் பாதிப்பைக் குறைக்கும்.`
        : (dExp === sExp
          ? `இரு பாதைகளிலும் புகைப் பாதிப்பு சமம் (${sExp.toFixed(1)} நிமிடம்); குறுகிய பாதையை எடுத்து ${extraMin} நிமிடம் சேமிக்கவும்.`
          : `குறுகிய பாதையே சுத்தமானது (${sExp.toFixed(1)} நிமிடம், மாற்றுப் பாதையில் ${dExp.toFixed(1)} நிமிடம் புகை); அதையே எடுத்து ${extraMin} நிமிடம் சேமிக்கவும்.`);
      return `ஸ்கைசென்ட்ரா எச்சரிக்கை: ${region} அருகே தீ கண்டறியப்பட்டுள்ளது. காற்று மணிக்கு ${state.windSpeedKmh} கி.மீ வேகத்தில் ${dir} திசையில் வீசுகிறது. ${nSites} ${targetTa} (${siteTxt}) புகைப் பாதையில் உள்ளன; சுமார் ${etaTxt} இல் புகை சேரலாம். ${indoorTa} ${routeTa}${refNoteTa}`;
    }
    if (lang === 'te-IN') {
      const targetTe = schools > 0 ? 'పాఠశాలలు/ఆసుపత్రులు' : (nSites > 0 ? 'ఆసుపత్రులు/క్లినిక్‌లు' : 'మ్యాప్ చేసిన కేంద్రాలు');
      const indoorTe = schools > 0 ? 'కిటికీలను మూసివేయండి, బయట తరగతులను లోపలికి మార్చండి.' : 'కిటికీలను మూసివేయండి, బయట కదలికలను తగ్గించండి.';
      const routeTe = detourBetter
        ? `ప్రత్యామ్నాయ మార్గం ${saved} నిమిషాల పొగ ప్రమాదాన్ని తగ్గిస్తుంది.`
        : (dExp === sExp
          ? `రెండు మార్గాలలో పొగ ప్రమాదం సమానం (${sExp.toFixed(1)} నిమిషాలు); తక్కువ దూర మార్గాన్ని ఎంచుకుని ${extraMin} నిమిషాలు ఆదా చేయండి.`
          : `తక్కువ దూర మార్గమే శుభ్రంగా ఉంది (${sExp.toFixed(1)} నిమిషాలు, ప్రత్యామ్నాయంలో ${dExp.toFixed(1)} నిమిషాలు పొగ); దానినే ఎంచుకుని ${extraMin} నిమిషాలు ఆదా చేయండి.`);
      return `స్కైసెంట్రా హెచ్చరిక: ${region} సమీపంలో మంటలు గుర్తించబడ్డాయి. గాలి గంటకు ${state.windSpeedKmh} కి.మీ వేగంతో ${dir} దిశలో వీస్తోంది. ${nSites} ${targetTe} (${siteTxt}) పొగ మార్గంలో ఉన్నాయి; సుమారు ${etaTxt} లో పొగ చేరవచ్చు. ${indoorTe} ${routeTe}${refNoteTe}`;
    }
    const targetEn = schools > 0
      ? 'mapped school/hospital/clinic site' + (nSites === 1 ? '' : 's')
      : (nSites > 0 ? 'mapped hospital/clinic site' + (nSites === 1 ? '' : 's') : 'mapped facility');
    const indoorEn = schools > 0
      ? 'Close downwind windows, move outdoor classes indoors, and consider masks for asthma or elderly residents.'
      : 'Close downwind windows, limit outdoor movement, and consider masks for asthma or elderly residents.';
    const routeEn = detourBetter
      ? `Recommended detour cuts smoke exposure by ${saved} min.`
      : (dExp === sExp
        ? `Both routes have equal smoke exposure (${sExp.toFixed(1)} min); take the shorter route to save ${extraMin} min driving.`
        : `Take the cleaner shortest route (${sExp.toFixed(1)} min vs ${dExp.toFixed(1)} min in smoke) and save ${extraMin} min driving.`);
    return `SkySentra advisory: Active fire cluster near ${region}. Smoke is blowing ${dir} at ${state.windSpeedKmh} km/h. ${nSites} ${targetEn} inside the 2-hour cone${first ? ', earliest ' + siteTxt + ' (ETA ~' + first.etaMin + ' min)' : ''}. ${indoorEn} ${routeEn}${refNoteEn}`;
  }

  // ============================================================
  // DOM Rendering
  // ============================================================
  function renderExposureList(ulEl, list) {
    ulEl.innerHTML = '';
    if (!list.length) {
      ulEl.innerHTML = '<li class="rec-empty">No mapped OSM hospitals/clinics/schools inside this ' + Math.round(state.windFromDeg) + '° cone.</li>';
      return;
    }
    list.forEach((r, idx) => {
      const urgent = r.etaMin <= 30;
      const li = document.createElement('li');
      li.className = 'exp-item';
      li.innerHTML =
        '<span class="exp-idx' + (urgent ? ' is-urgent' : '') + '">' + (idx + 1) + '</span>' +
        '<span class="exp-icon">' + facilitySvg(r.type, 13) + '</span>' +
        '<div class="exp-body">' +
          '<span class="exp-name" title="' + escapeHtml(r.name) + '">' + escapeHtml(r.name) + '</span>' +
          '<span class="exp-meta">' + r.distKm.toFixed(2) + ' km · <span class="eta-num' + (urgent ? ' is-urgent' : '') + '">ETA ' + r.etaMin + ' min</span> · ' + escapeHtml(r.type) + '</span>' +
        '</div>' +
        '<span class="exp-dot ' + (urgent ? 'is-high' : 'is-med') + '" title="' + (urgent ? 'ETA <= 30 min' : 'ETA > 30 min') + '"></span>';
      ulEl.appendChild(li);
    });
  }

  function renderTopBar() {
    const city = activeCity();
    $('stat-india-total').textContent = state.allFiresCount.toLocaleString();
    $('top-updated-text').textContent = 'Updated ' + formatUtcShort(SNAP.timestamps.viirsLatestUtc);
    $('lbl-count-all').textContent = state.allFiresCount.toLocaleString();
    $('lbl-count-dual').textContent = String(state.dualCount);
    if ($('top-region-sub')) $('top-region-sub').textContent = city.regionBadge || ('Deep Pilot: ' + city.shortName);
    if ($('lbl-inspect-city')) $('lbl-inspect-city').textContent = city.inspectLabel || ('Inspect ' + city.shortName + ' Cone');
    for (const btn of document.querySelectorAll('.city-btn')) {
      const active = btn.dataset.city === state.cityKey;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    const pill = $('global-status-pill');
    if (state.liveSourcesCount >= TOTAL_SOURCES) {
      pill.className = 'status-pill is-live';
      pill.textContent = 'LIVE (' + state.liveSourcesCount + '/' + TOTAL_SOURCES + ')';
    } else if (state.liveSourcesCount > 0) {
      pill.className = 'status-pill is-cached';
      pill.textContent = 'PARTIAL LIVE (' + state.liveSourcesCount + '/' + TOTAL_SOURCES + ')';
    } else {
      pill.className = 'status-pill is-cached';
      pill.textContent = 'CACHED ' + SNAP.capturedLabel;
    }
  }

  function renderLivePanels() {
    const cl = state.selectedCluster;
    const city = activeCity();
    const wp = activeWorldPop();
    const isTop = isTopClusterSelected();
    const cone = state.liveCone;
    const dir = compassDir(cone.downwindDeg);
    const windDisp = activeWindDisplay();
    const windDispDown = PE.windFromToDownwindDeg(windDisp.fromDeg);
    const windDispDir = compassDir(windDispDown);

    // Compass dial + wind (honesty guard: never show another city's live wind!)
    const arrow = $('live-compass-arrow');
    if (arrow) arrow.setAttribute('transform', 'rotate(' + windDispDown + ' 38 38)');
    $('live-wind-val').textContent = windDisp.speedKmh.toFixed(1) + ' km/h';
    $('live-wind-sub').textContent = 'From ' + Math.round(windDisp.fromDeg) + '° → ' + windDispDir + (windDisp.status === 'LIVE' ? ' · LIVE' : '');
    $('live-wind-gust').textContent = formatGustLine(windDisp);

    // Air Quality card (short-first: station + dist + honest distant warning)
    const cpcbLocal = isTop || isLiveForSelected(state.cpcbClusterId);
    const cp = cpcbLocal ? state.cpcbNearest : (city.cpcb.nearestValid || null);
    const activeCpcbWarn = cpcbLocal ? state.cpcbWarning : (city.cpcb.warning || '');
    const cat = cpcbCategoryInfo(cp ? cp.aqi : NaN);
    $('live-aqi-kicker').textContent = isTop ? 'AQI · NEAR PLUME' : (cpcbLocal ? 'AQI · ' + shortClusterId(cl.id) : 'AQI · ' + city.shortName.toUpperCase() + ' REF');
    $('live-aqi-cat').className = 'badge ' + cat.badge;
    $('live-aqi-cat').textContent = cp && cp.aqi !== null ? 'NAQI ' + cp.aqi + ' · ' + cat.label : cat.label;
    const pm25Val = cp && cp.pollutants && cp.pollutants.pm25 !== undefined ? cp.pollutants.pm25 : (cp ? cp.aqi : null);
    $('live-cpcb-pm25').className = 'aqi-score ' + cat.scoreCls;
    $('live-cpcb-pm25').textContent = pm25Val !== null ? String(pm25Val) : '—';
    const pct = pm25Val !== null ? Math.max(2, Math.min(98, (Number(pm25Val) / 500) * 100)) : 0;
    $('live-aqi-dot').style.left = pct.toFixed(1) + '%';
    $('live-cpcb-short').textContent = cp
      ? shortStationName(cp.name) + ' · ' + Number(cp.distFromDhanbadRefKm).toFixed(2) + ' km'
      : 'No valid proxy station';
    const liveWarn = $('live-cpcb-warn');
    if (activeCpcbWarn) {
      liveWarn.hidden = false;
      liveWarn.textContent = activeCpcbWarn;
    } else {
      liveWarn.hidden = true;
      liveWarn.textContent = '';
    }
    $('live-cpcb-meta').textContent = cp
      ? cp.name + ' (' + Number(cp.distFromDhanbadRefKm).toFixed(2) + ' km) · 0–500 proxy'
      : 'No valid proxy station';
    const modelLocal = isTop || isLiveForSelected(state.modelAqiClusterId);
    const dispModel = modelLocal ? state.modelAqi : city.modelAqi;
    $('live-model-line').textContent = 'Open-Meteo model' + (modelLocal ? '' : ' (' + city.shortName + ' ref)') + ': US AQI ' + dispModel.usAqi + ' · PM2.5 ' + Number(dispModel.pm25).toFixed(1) + ' µg/m³';

    // Honest Confidence card (2 real satellites only; never says High for 33% / ~10h gap)
    const cCls = confBadgeClass(cl.confidence);
    $('live-conf-pill').className = 'badge ' + cCls;
    $('live-conf-pill').textContent = cl.confidence;
    $('live-conf-headline').textContent = cl.dualConfirmed ? '2 satellites confirmed' : '1 satellite only';
    const modisSub = cl.dualConfirmed
      ? cl.modisCount + ' match · ' + cl.maxModisConfidence + '% conf' + (cl.timeGapHrs !== null ? ' · ~' + Math.round(cl.timeGapHrs) + 'h gap' : '')
      : 'No match within 10 km';
    $('live-conf-rows').innerHTML =
      '<li><div class="conf-row-left"><strong>VIIRS NOAA-20</strong><small>' + cl.count + ' hotspots · ' + cl.maxFrp.toFixed(1) + ' MW max</small></div><span class="conf-mark is-ok">✓</span></li>' +
      '<li><div class="conf-row-left"><strong>MODIS C6.1</strong><small>' + escapeHtml(modisSub) + '</small></div><span class="conf-mark ' + (cl.dualConfirmed ? (cl.confidence === 'High' ? 'is-ok' : 'is-warn') : 'is-off') + '">' + (cl.dualConfirmed ? '✓' : '—') + '</span></li>';
    $('live-conf-reason').textContent = cl.confidenceReason || '';

    // NDMA bottom chip (non-fire advisories render amber, never green)
    const ndmaInfo = PE.classifyNdmaAlerts(city.ndma);
    const ndmaBtn = $('btn-toggle-live-ndma');
    const ndmaIcon = $('live-ndma-icon');
    if (ndmaBtn) {
      ndmaBtn.classList.remove('is-ok', 'is-warn', 'is-alert');
      ndmaBtn.classList.add('is-' + ndmaInfo.tone);
    }
    if (ndmaIcon) {
      ndmaIcon.innerHTML = ndmaInfo.tone === 'ok'
        ? '<svg viewBox="0 0 16 16" width="13" height="13" fill="none"><path d="M8 1.8L13 4V7.8C13 10.9 10.8 13.4 8 14.3C5.2 13.4 3 10.9 3 7.8V4L8 1.8Z" stroke="currentColor" stroke-width="1.4"/><path d="M5.7 8.1L7.3 9.7L10.5 6.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        : '<svg viewBox="0 0 16 16" width="13" height="13" fill="none"><path d="M8 2.1L14 13H2L8 2.1Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8 6.2V9.3M8 11.2V11.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
    }
    $('live-ndma-text').textContent = 'NDMA: ' + ndmaInfo.summary;
    const ndmaMeta = $('live-ndma-meta');
    if (ndmaMeta) {
      ndmaMeta.textContent = ndmaInfo.totalLinks + ' CAP links checked · ' + (ndmaInfo.total ? 'click for advisory titles' : 'cached India feed');
    }
    const ndmaSub = $('live-ndma-sub');
    if (ndmaSub) {
      const head = '<div class="ndma-sub-meta">' + ndmaInfo.totalLinks + ' CAP links checked · cached India feed</div>';
      if (ndmaInfo.total > 0) {
        const itemsHtml = city.ndma.matches.map((m) => {
          const title = typeof m === 'string' ? m : (m.title || '');
          const isFire = ndmaInfo.fireMatches.includes(m);
          return '<li class="' + (isFire ? 'is-fire' : 'is-nonfire') + '">' +
            '<span class="ndma-alert-tag">' + (isFire ? 'Fire/smoke' : 'Non-fire') + '</span>' +
            escapeHtml(title) +
            '</li>';
        }).join('');
        ndmaSub.innerHTML = head + '<ul class="ndma-alert-list">' + itemsHtml + '</ul>';
      } else {
        ndmaSub.innerHTML = head;
      }
    }

    // Right panel — Selected fire
    $('live-active-badge').className = 'badge ' + (cl.dualConfirmed ? 'is-fire' : 'is-smoke');
    $('live-active-badge').textContent = cl.dualConfirmed ? 'ACTIVE' : 'SINGLE-SAT';
    $('live-cluster-id').textContent = shortClusterId(cl.id);
    $('live-cluster-name').textContent = formatClusterLabel(cl);
    $('live-cluster-coords').textContent = cl.centroidLat.toFixed(2) + '°N, ' + cl.centroidLon.toFixed(2) + '°E';
    $('live-pilot-note').innerHTML = city.pilotNote || '';
    $('live-pilot-note').hidden = !isTop;
    $('live-ref-banner').hidden = isTop;

    $('live-stat-frp').textContent = cl.maxFrp.toFixed(1) + ' MW';
    $('live-stat-pts').textContent = PE.formatHotspotCount(cl.count);
    $('live-stat-conf').textContent = cl.confidence;
    $('live-stat-conf-sub').textContent = cl.dualConfirmed ? cl.maxModisConfidence + '% MODIS' : 'VIIRS only';

    const isDefaultWind = PE.isDefaultWindBaseline(isTop, state.windFromDeg, state.windSpeedKmh, city.wind.fromDeg, city.wind.speedKmh);
    $('live-cone-val').textContent = 'To ' + dir + ' · ' + cone.lengthKm.toFixed(1) + ' km (2h)';
    $('live-pop-line').textContent = formatWorldPopLine(wp, city, isTop, isDefaultWind);

    $('live-receptor-kicker').textContent = isTop ? 'EXPOSURE (NEXT 2 HRS)' : 'EXPOSURE (' + city.shortName.toUpperCase() + ' REF)';
    const breakdown = facilityBreakdownText(state.affectedReceptors);
    $('live-receptor-count').textContent = state.affectedReceptors.length + ' site' + (state.affectedReceptors.length === 1 ? '' : 's') + (breakdown ? '' : '');
    $('live-receptor-count').title = breakdown || '0 sites in cone';
    renderExposureList($('live-receptor-list'), state.affectedReceptors);
    requestAnimationFrame(updateExposureScrollCue);
  }

  function renderDetourPanels() {
    const cl = state.selectedCluster;
    const city = activeCity();
    const rts = activeRoutes();
    const wp = activeWorldPop();
    const isTop = isTopClusterSelected();
    const cone = state.refCone;
    const s = state.shortScore;
    const d = state.detourScore;
    const cmp = PE.describeRouteComparison(rts.shortest, rts.detour, s, d);
    const detourBetter = cmp.detourBetter;
    const dir = compassDir(cone.downwindDeg);

    $('detour-ref-banner').hidden = isTop;

    const bestBadge = $('det-best-badge');
    bestBadge.className = 'badge ' + cmp.bestBadgeClass;
    bestBadge.textContent = cmp.bestBadge;

    $('card-route-short').className = 'route-mini ' + cmp.shortCardClass;
    $('card-route-detour').className = 'route-mini ' + cmp.detourCardClass;

    $('route-short-tag').textContent = cmp.identical
      ? cmp.shortMapTitle + ' ' + cmp.shortMapNote.toLowerCase()
      : (isTop
        ? (detourBetter ? 'Shortest route' : (cmp.tieExposure ? 'Shortest (tie)' : 'Shortest (Recommended)'))
        : 'Shortest (' + city.shortName + ' ref)');
    $('route-detour-tag').textContent = cmp.identical
      ? cmp.detourMapTitle + ' ' + cmp.detourMapNote.toLowerCase()
      : (isTop
        ? (detourBetter ? 'Clean detour (Recommended)' : (cmp.tieExposure ? 'Detour (tie)' : 'Northern detour'))
        : 'Detour (' + city.shortName + ' ref)');

    $('route-short-stats').textContent = rts.shortest.distanceKm.toFixed(2) + ' km · ' + rts.shortest.durationMin.toFixed(1) + ' min';
    $('route-short-exp').textContent = s.exposureMin.toFixed(1) + ' min smoke';
    $('route-detour-stats').textContent = rts.detour.distanceKm.toFixed(2) + ' km · ' + rts.detour.durationMin.toFixed(1) + ' min';
    $('route-detour-exp').textContent = d.exposureMin.toFixed(1) + ' min smoke';

    $('route-saved-tag').textContent = cmp.savedTag;
    $('route-saved-min').textContent = cmp.savedValue;
    $('route-extra-min').textContent = cmp.extraNote;

    $('wind-slider-readout').textContent = 'From ' + Math.round(state.windFromDeg) + '° → ' + dir + ' (' + Math.round(cone.downwindDeg) + '°)';
    const isLiveAngle = PE.isDefaultWindBaseline(isTop, state.windFromDeg, state.windSpeedKmh, city.wind.fromDeg, city.wind.speedKmh);
    const baseDirCode = compassDir(city.wind.downwindDeg !== undefined ? city.wind.downwindDeg : PE.windFromToDownwindDeg(city.wind.fromDeg));
    $('wind-pop-note').textContent = !isTop
      ? city.shortName + ' reference snapshot: routes & sites are NOT local to ' + formatClusterLabel(cl) + '.'
      : (wp.status === 'UNAVAILABLE' || !Number.isFinite(wp.totalPopulation)
        ? 'WorldPop API unavailable for ' + city.shortName + ' cone polygon — no population estimate fabricated.'
        : (isLiveAngle
          ? 'WorldPop ' + wp.totalPopulation.toLocaleString() + ' matches saved live ' + Math.round(city.wind.fromDeg) + '° / ' + city.wind.speedKmh.toFixed(1) + ' km/h (' + wp.areaKm2.toFixed(1) + ' km²) ' + baseDirCode + ' polygon.'
          : 'Preview (' + Math.round(state.windFromDeg) + '° / ' + state.windSpeedKmh.toFixed(1) + ' km/h): sites & routes update live; WorldPop ' + wp.totalPopulation.toLocaleString() + ' is saved ' + Math.round(city.wind.fromDeg) + '° / ' + city.wind.speedKmh.toFixed(1) + ' km/h polygon only.'));

    // Confidence breakdown (short line by default, details behind click)
    $('det-conf-badge').className = 'badge ' + confBadgeClass(cl.confidence);
    $('det-conf-badge').textContent = cl.confidence;
    $('det-conf-short').textContent = cl.confidenceLabel || cl.confidence;
    $('det-conf-list').innerHTML =
      '<div class="kv-row"><span>Tier</span><strong>' + escapeHtml(cl.confidenceLabel || cl.confidence) + '</strong></div>' +
      '<div class="kv-row"><span>VIIRS NOAA-20</span><strong>' + cl.count + ' pts · ' + cl.maxFrp.toFixed(1) + ' MW max</strong></div>' +
      '<div class="kv-row"><span>MODIS C6.1</span><strong>' + (cl.dualConfirmed ? cl.maxModisConfidence + '% conf · ~' + Math.round(cl.timeGapHrs) + 'h gap' : 'No match (10 km)') + '</strong></div>';

    // Ground vs Model AQI (collapsed by default, honest distance/warning chip visible on header!)
    const cpcbLocal = isTop || isLiveForSelected(state.cpcbClusterId);
    const cp = cpcbLocal ? state.cpcbNearest : (city.cpcb.nearestValid || null);
    const activeWarn = cpcbLocal ? state.cpcbWarning : (city.cpcb.warning || '');
    const activeIsDistant = cpcbLocal ? state.cpcbIsDistant : Boolean(city.cpcb.isDistant);
    $('det-aqi-kicker').textContent = (isTop || cpcbLocal) ? 'Ground vs Model AQI' : 'AQI (' + city.shortName + ' Ref)';
    $('det-aqi-badge').textContent = (isTop || cpcbLocal) ? 'Proxy vs Model' : 'Reference';
    const aqiChip = $('det-aqi-chip');
    if (cp) {
      if (activeIsDistant) {
        aqiChip.className = 'badge is-smoke';
        aqiChip.textContent = 'Distant ' + Number(cp.distFromDhanbadRefKm).toFixed(1) + ' km';
      } else {
        aqiChip.className = 'badge ' + (state.cpcbStatus === 'LIVE' ? 'is-live' : 'is-cached');
        aqiChip.textContent = 'CPCB ' + Number(cp.distFromDhanbadRefKm).toFixed(2) + ' km';
      }
    } else {
      aqiChip.className = 'badge is-blocked';
      aqiChip.textContent = 'No station';
    }
    $('det-cpcb-badge').className = 'badge ' + (state.cpcbStatus === 'LIVE' ? 'is-live' : 'is-cached');
    $('det-cpcb-badge').textContent = state.cpcbStatus;
    if (cp) {
      $('det-cpcb-aqi').textContent = cp.aqi !== null ? String(cp.aqi) : '—';
      $('det-cpcb-name').textContent = cp.name + ' (' + Number(cp.distFromDhanbadRefKm).toFixed(2) + ' km)';
      $('det-cpcb-detail').textContent = 'PM2.5 ' + (cp.pollutants && cp.pollutants.pm25 !== undefined ? cp.pollutants.pm25 : '—') + ' · PM10 ' + (cp.pollutants && cp.pollutants.pm10 !== undefined ? cp.pollutants.pm10 : '—') + ' (0–500)';
    } else {
      $('det-cpcb-aqi').textContent = '—';
      $('det-cpcb-name').textContent = 'No valid proxy station';
      $('det-cpcb-detail').textContent = 'PM2.5 — · PM10 — (0–500)';
    }
    const detWarn = $('det-cpcb-warn');
    if (activeWarn) {
      detWarn.hidden = false;
      detWarn.textContent = activeWarn;
    } else {
      detWarn.hidden = true;
      detWarn.textContent = '';
    }
    const stale = (cpcbLocal ? state.cpcbNearestStale : null) || city.cpcb.nearestStale;
    $('det-stale-note').textContent = stale
      ? stale.name + ' (' + Number(stale.distKm !== undefined ? stale.distKm : stale.distFromDhanbadRefKm).toFixed(2) + ' km) skipped: valid:false / stale (' + formatUtcShort(stale.hour) + ').'
      : 'Nearest valid station selected automatically.';

    const modelLocal = isTop || isLiveForSelected(state.modelAqiClusterId);
    const dispModel = modelLocal ? state.modelAqi : city.modelAqi;
    $('det-model-badge').className = 'badge ' + (state.modelAqiStatus === 'LIVE' && modelLocal ? 'is-live' : 'is-model');
    $('det-model-badge').textContent = state.modelAqiStatus === 'LIVE' && modelLocal ? 'LIVE MODEL' : 'MODEL';
    $('det-model-aqi').textContent = String(dispModel.usAqi);
    $('det-model-detail').textContent = 'PM2.5 ' + Number(dispModel.pm25).toFixed(1) + ' · PM10 ' + Number(dispModel.pm10).toFixed(1) + ' µg/m³';

    const bd = facilityBreakdownText(state.affectedReceptors);
    $('det-receptor-kicker').textContent = isTop ? 'AFFECTED SITES (LIVE CONE)' : 'AFFECTED SITES (' + city.shortName.toUpperCase() + ' REF)';
    $('det-receptor-count').textContent = state.affectedReceptors.length + ' site' + (state.affectedReceptors.length === 1 ? '' : 's');
    $('det-cone-sub').textContent = cone.lengthKm.toFixed(1) + ' km ' + dir + ' cone' + (bd ? ' · ' + bd : ' · 0 mapped sites');
    renderExposureList($('det-receptor-list'), state.affectedReceptors);
    updateWhatsAppLinks();
  }

  function statusBadgeClass(st) {
    if (st === 'LIVE') return 'is-live';
    if (st === 'BLOCKED') return 'is-blocked';
    if (st === 'ESTIMATE') return 'is-est';
    if (st === 'MODEL') return 'is-model';
    return 'is-cached';
  }

  function renderBrief() {
    const cl = state.selectedCluster;
    const city = activeCity();
    const rts = activeRoutes();
    const wp = activeWorldPop();
    const isTop = isTopClusterSelected();
    const cone = state.liveCone;
    const dir = compassDir(cone.downwindDeg);
    const windDisp = activeWindDisplay();
    const s = state.shortScore;
    const d = state.detourScore;
    const detourBetter = d.exposureMin < s.exposureMin;
    const saved = Math.max(0, s.exposureMin - d.exposureMin);
    const shortSaved = Math.max(0, d.exposureMin - s.exposureMin);
    const extra = rts.detour.durationMin - rts.shortest.durationMin;
    const { schools } = countFacilityTypes(state.affectedReceptors);
    const bd = facilityBreakdownText(state.affectedReceptors);
    const first = state.affectedReceptors[0];

    $('brief-ref-banner').hidden = isTop;
    if ($('brief-kicker')) $('brief-kicker').textContent = city.briefKicker || 'SkySentra · Action Brief';
    $('brief-title').textContent = formatClusterLabel(cl);
    $('brief-meta').textContent =
      shortClusterId(cl.id) + ' · ' + (cl.dualConfirmed ? 'Dual-sat ' : 'Single-sat ') + cl.confidence +
      ' · Wind ' + state.windSpeedKmh.toFixed(1) + ' km/h ' + dir + ' · ' + cone.lengthKm.toFixed(1) + ' km cone';
    $('brief-testbed-note').textContent = city.testbedNote || '';
    $('brief-testbed-note').hidden = !isTop || !city.testbedNote;
    const ndmaBriefInfo = PE.classifyNdmaAlerts(city.ndma);
    const briefNdmaChip = $('brief-ndma-chip');
    briefNdmaChip.className = 'badge ' + ndmaBriefInfo.badgeClass;
    briefNdmaChip.textContent = 'NDMA: ' + ndmaBriefInfo.summary;

    // 3 Big KPI numbers ONLY
    $('brief-kpi-sites').textContent = String(state.affectedReceptors.length);
    $('brief-kpi-sites-sub').textContent = bd || 'in 2h cone';
    $('brief-kpi-eta').textContent = first ? first.etaMin + ' min' : '—';
    $('brief-kpi-eta-sub').textContent = first ? shortSiteName(first.name, 26) : 'No site in cone';

    if (detourBetter) {
      $('brief-kpi-saved-lbl').textContent = 'Smoke saved';
      $('brief-kpi-saved').textContent = saved.toFixed(1) + ' min';
      $('brief-kpi-saved-sub').textContent = 'via clean detour';
    } else if (d.exposureMin === s.exposureMin) {
      $('brief-kpi-saved-lbl').textContent = 'Best route';
      $('brief-kpi-saved').textContent = Math.abs(extra).toFixed(1) + ' min';
      $('brief-kpi-saved-sub').textContent = 'faster (smoke tie)';
    } else {
      $('brief-kpi-saved-lbl').textContent = 'Smoke saved';
      $('brief-kpi-saved').textContent = shortSaved.toFixed(1) + ' min';
      $('brief-kpi-saved-sub').textContent = 'via shortest route';
    }

    // Clickable affected site rows (name + ETA only; click expands distance, type, action)
    $('brief-receptors-head').textContent = isTop
      ? 'Affected sites (click for action)'
      : 'Affected sites · ' + city.shortName + ' ref (click for action)';
    const br = $('brief-receptors');
    br.innerHTML = '';
    if (!state.affectedReceptors.length) {
      br.innerHTML = '<li class="brief-site-item is-empty"><span>No mapped OSM facilities inside ' + Math.round(state.windFromDeg) + '° cone.</span><strong>0</strong></li>';
    } else {
      state.affectedReceptors.forEach((r, idx) => {
        const detId = 'brief-site-det-' + idx;
        const urgent = r.etaMin <= 30;
        const li = document.createElement('li');
        li.className = 'brief-site-item';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'brief-site-btn';
        btn.setAttribute('aria-expanded', 'false');
        btn.setAttribute('aria-controls', detId);
        btn.innerHTML =
          '<span class="brief-site-name">' + escapeHtml(r.name) + '</span>' +
          '<span class="brief-site-right">' +
            '<span class="brief-site-eta' + (urgent ? ' is-urgent' : '') + '">ETA ' + r.etaMin + ' min</span>' +
            '<i class="chev" aria-hidden="true">▸</i>' +
          '</span>';
        const det = document.createElement('div');
        det.className = 'brief-site-detail print-expand';
        det.id = detId;
        det.hidden = true;
        det.innerHTML =
          '<div class="brief-site-meta">' + r.distKm.toFixed(2) + ' km · ' + escapeHtml(r.type) + ' · ETA ' + r.etaMin + ' min</div>' +
          '<div>' + escapeHtml(shortSiteAction(r.type, dir)) + '</div>';
        btn.addEventListener('click', () => {
          const open = btn.getAttribute('aria-expanded') !== 'true';
          btn.setAttribute('aria-expanded', String(open));
          det.hidden = !open;
        });
        li.appendChild(btn);
        li.appendChild(det);
        br.appendChild(li);
      });
    }

    // Exactly 3 short checklist lines
    $('brief-checklist').innerHTML =
      '<li><span class="chk-box">☐</span><span><strong>Close ' + dir + ' windows &amp; vents</strong> before smoke arrives.</span></li>' +
      '<li><span class="chk-box">☐</span><span><strong>' + (schools > 0 ? 'Move outdoor classes indoors' : 'Limit outdoor activity') + '</strong> for the next 2 hours.</span></li>' +
      '<li><span class="chk-box">☐</span><span><strong>N95 / mask advisory</strong> for vulnerable residents outdoors.</span></li>';

    // Recommended route card (1-line by default, expands full numbers on click)
    const briefCmp = PE.describeRouteComparison(rts.shortest, rts.detour, s, d);
    const routePrefix = isTop ? '' : '[' + city.shortName + ' ref] ';
    if (briefCmp.identical) {
      $('brief-route-shortline').textContent = briefCmp.briefLine;
      $('brief-detour-summary').textContent =
        routePrefix + 'Shortest and detour returned identical paths at ' + Math.round(state.windFromDeg) + '° (' + s.exposureMin.toFixed(1) + ' min smoke; no cleaner road detour found).';
    } else if (detourBetter) {
      $('brief-route-shortline').textContent = briefCmp.briefLine;
      $('brief-detour-summary').textContent =
        routePrefix + 'Clean detour cuts smoke exposure by ' + saved.toFixed(1) + ' min for +' + extra.toFixed(1) + ' min drive at ' + Math.round(state.windFromDeg) + '° wind.';
    } else if (briefCmp.tieExposure) {
      $('brief-route-shortline').textContent = briefCmp.briefLine;
      $('brief-detour-summary').textContent =
        routePrefix + 'Both routes have equal smoke exposure at ' + Math.round(state.windFromDeg) + '°. Shortest saves ' + Math.abs(extra).toFixed(1) + ' min drive.';
    } else {
      $('brief-route-shortline').textContent = briefCmp.briefLine;
      $('brief-detour-summary').textContent =
        routePrefix + 'Shortest route is cleaner at ' + Math.round(state.windFromDeg) + '° wind, saving ' + shortSaved.toFixed(1) + ' min smoke and ' + Math.abs(extra).toFixed(1) + ' min drive.';
    }
    $('brief-route-nums').innerHTML =
      '<div class="brief-rnum ' + (detourBetter ? 'is-smoke' : 'is-clean') + '">' +
        '<span>Shortest route</span>' +
        '<strong>' + rts.shortest.distanceKm.toFixed(2) + ' km · ' + rts.shortest.durationMin.toFixed(1) + ' min</strong>' +
        '<div>' + s.exposureMin.toFixed(1) + ' min in smoke</div>' +
      '</div>' +
      '<div class="brief-rnum ' + (detourBetter ? 'is-clean' : 'is-smoke') + '">' +
        '<span>Clean detour</span>' +
        '<strong>' + rts.detour.distanceKm.toFixed(2) + ' km · ' + rts.detour.durationMin.toFixed(1) + ' min</strong>' +
        '<div>' + d.exposureMin.toFixed(1) + ' min in smoke</div>' +
      '</div>';

    // Data sources drawer (all 11 sources, compact rows; click expands full note)
    const osrmNote = detourBetter
      ? 'Real road geometries; detour saves ' + saved.toFixed(1) + ' min smoke'
      : (d.exposureMin === s.exposureMin
        ? 'Real road geometries; tie (' + s.exposureMin.toFixed(1) + ' min), shortest preferred'
        : 'Real road geometries; shortest cleaner by ' + shortSaved.toFixed(1) + ' min');
    const refTag = isTop ? '' : ' (' + city.shortName + ' ref)';
    const cpcbLocal = isTop || isLiveForSelected(state.cpcbClusterId);
    const cp = cpcbLocal ? state.cpcbNearest : (city.cpcb.nearestValid || null);
    const cpWarn = cpcbLocal ? state.cpcbWarning : (city.cpcb.warning || '');
    const cpVal = cp
      ? 'NAQI ' + cp.aqi + ' · PM2.5 ' + (cp.pollutants && cp.pollutants.pm25 !== undefined ? cp.pollutants.pm25 : '—') + ' · ' + Number(cp.distFromDhanbadRefKm).toFixed(2) + ' km'
      : 'No valid station';
    const cpNote = (cp ? cp.name + ' (' + Number(cp.distFromDhanbadRefKm).toFixed(2) + ' km)' : '—') +
      '; non-GoI proxy, 0–500 PM2.5 sub-index contributing to NAQI' +
      (cpWarn ? '. WARNING: ' + cpWarn : '') +
      (cpcbLocal ? '' : refTag);
    const wpStatus = wp.status === 'UNAVAILABLE' || !Number.isFinite(wp.totalPopulation) ? 'UNAVAILABLE' : 'ESTIMATE';
    const wpVal = wpStatus === 'ESTIMATE'
      ? wp.totalPopulation.toLocaleString() + ' (' + wp.areaKm2 + ' km²)'
      : 'UNAVAILABLE';
    const wpNote = wpStatus === 'ESTIMATE'
      ? 'Saved polygon estimate (' + (wp.dataSource || 'WorldPop') + '); not re-queried on wind slider rotation' + refTag + '.'
      : (wp.dataSource || 'WorldPop API unavailable for this city — zero fake numbers shown.');
    const modelLocal = isTop || isLiveForSelected(state.modelAqiClusterId);
    const dispModel = modelLocal ? state.modelAqi : city.modelAqi;

    const sources = [
      ['NASA FIRMS VIIRS N20', state.firmsStatus, state.allFiresCount.toLocaleString() + ' India / ' + SNAP.counts.viirsCsvTotal.toLocaleString() + ' CSV', formatUtcShort(SNAP.timestamps.viirsLatestUtc), 'South Asia 24h NRT; filtered by simplified 136-vertex India boundary polygon (drops PK/MM/BT border points and may omit tiny coastal edges).'],
      ['NASA FIRMS MODIS C6.1', state.firmsStatus, (SNAP.counts.modisIndiaPolygon || SNAP.counts.modisIndiaBbox) + ' India / ' + SNAP.counts.modisCsvTotal + ' CSV', formatUtcShort(SNAP.timestamps.modisLatestUtc), state.dualCount + ' dual-confirmed clusters; selected cluster: ' + (cl.confidenceReason || '')],
      ['Open-Meteo Wind', windDisp.status, windDisp.speedKmh.toFixed(1) + ' km/h from ' + Math.round(windDisp.fromDeg) + '°', windDisp.time, formatGustLine(windDisp) + '; drives downwind 2D smoke cone sector.'],
      ['Open-Meteo Air Quality', modelLocal ? state.modelAqiStatus : 'MODEL', 'US AQI ' + dispModel.usAqi + ' · PM2.5 ' + Number(dispModel.pm25).toFixed(1) + ' µg/m³', dispModel.time, 'Grid model output (NOT a ground sensor)' + (modelLocal ? '' : refTag) + '.'],
      ['CPCB Community Proxy', cpcbLocal ? state.cpcbStatus : 'CACHED', cpVal, cp ? formatUtcShort(cp.hour) : '—', cpNote],
      ['OSM Overpass', 'CACHED', city.places.length + ' named sites (' + state.affectedReceptors.length + ' in cone)', SNAP.capturedLabel, 'Real school/hospital/clinic names and positions (zero invented headcounts)' + refTag + '.'],
      ['OSRM Driving Routes', 'CACHED', 'Short ' + rts.shortest.distanceKm + ' km / Detour ' + rts.detour.distanceKm + ' km', SNAP.capturedLabel, osrmNote + refTag + '.'],
      ['WorldPop v3 (2025)', wpStatus, wpVal, wpStatus === 'ESTIMATE' ? '2025 grid' : '—', wpNote],
      ['NDMA SACHET CAP', 'CACHED', city.ndma.matches.length + ' matches / ' + city.ndma.totalLinks + ' links', SNAP.capturedLabel, city.ndma.message],
      ['IMD INSAT-3D IR1', 'CACHED', '679.5 KiB (695,774 B) weather image', SNAP.capturedLabel, 'mausam.imd.gov.in cloud/IR context thumbnail cached locally.'],
      ['MOSDAC INSAT Fire/MIR', 'BLOCKED', 'Timeout — no fire layer', SNAP.capturedLabel, 'Architecture note only; zero fake fire points shown.'],
    ];

    $('lbl-sources-count').textContent = String(sources.length);
    const listEl = $('sources-drawer-list');
    listEl.innerHTML = '';
    sources.forEach((row, idx) => {
      const noteId = 'src-note-' + idx;
      const li = document.createElement('li');
      li.className = 'drawer-item';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'drawer-row-btn';
      btn.setAttribute('aria-expanded', 'false');
      btn.setAttribute('aria-controls', noteId);
      btn.innerHTML =
        '<div class="drawer-row-top">' +
          '<span class="drawer-row-name">' + escapeHtml(row[0]) + '</span>' +
          '<span class="accordion-right">' +
            '<span class="badge ' + statusBadgeClass(row[1]) + '">' + escapeHtml(row[1]) + '</span>' +
            '<i class="chev" aria-hidden="true">▸</i>' +
          '</span>' +
        '</div>' +
        '<div class="drawer-row-meta">' +
          '<span>' + escapeHtml(row[2]) + '</span>' +
          '<span>' + escapeHtml(row[3]) + '</span>' +
        '</div>';
      const note = document.createElement('div');
      note.className = 'drawer-row-note';
      note.id = noteId;
      note.hidden = true;
      note.textContent = row[4];
      btn.addEventListener('click', () => {
        const open = btn.getAttribute('aria-expanded') !== 'true';
        btn.setAttribute('aria-expanded', String(open));
        note.hidden = !open;
      });
      li.appendChild(btn);
      li.appendChild(note);
      listEl.appendChild(li);
    });

    renderBacktest();
    updateVoiceTranscript();
    updateWhatsAppLinks();
  }

  function updateWhatsAppLinks() {
    const cl = state.selectedCluster;
    const dir = compassDir(state.liveCone.downwindDeg);
    const s = state.shortScore;
    const d = state.detourScore;
    const detourBetter = d.exposureMin < s.exposureMin;
    const saved = Math.max(0, s.exposureMin - d.exposureMin);
    const shortSaved = Math.max(0, d.exposureMin - s.exposureMin);
    const first = state.affectedReceptors[0];
    const rts = activeRoutes();
    const routeSummary = detourBetter
      ? 'Clean detour (' + rts.detour.distanceKm.toFixed(1) + ' km) saves ' + saved.toFixed(1) + ' min smoke vs shortest (' + rts.shortest.distanceKm.toFixed(1) + ' km)'
      : (d.exposureMin === s.exposureMin
        ? 'Shortest route (' + rts.shortest.distanceKm.toFixed(1) + ' km) ties on smoke (' + s.exposureMin.toFixed(1) + ' min)'
        : 'Shortest route cleaner (' + rts.shortest.distanceKm.toFixed(1) + ' km, saves ' + shortSaved.toFixed(1) + ' min smoke)');
    const href = PE.buildWhatsAppShareUrl({
      cityLabel: formatClusterLabel(cl),
      windSummary: state.windSpeedKmh.toFixed(1) + ' km/h from ' + Math.round(state.windFromDeg) + '° → ' + dir + ' (' + state.liveCone.lengthKm.toFixed(1) + ' km, 2h cone)',
      topSites: state.affectedReceptors.slice(0, 4),
      earliestEtaMin: first ? first.etaMin : null,
      smokeSavedMin: detourBetter ? saved : 0,
      routeSummary,
      liveUrl: 'https://karthik4432n.github.io/SkySentra/',
    });
    const b1 = $('btn-share-whatsapp');
    const b2 = $('btn-det-share-whatsapp');
    if (b1) b1.href = href;
    if (b2) b2.href = href;
  }

  function setCustomRouteUi(badgeText, badgeClass, statusText, isOk) {
    const badge = $('custom-route-badge');
    const st = $('custom-route-status');
    if (badge) {
      badge.hidden = !badgeText;
      if (badgeText) {
        badge.className = 'badge ' + (badgeClass || 'is-cached');
        badge.textContent = badgeText;
      }
    }
    if (st) {
      st.hidden = !statusText;
      if (statusText) {
        st.textContent = statusText;
        st.classList.toggle('is-ok', Boolean(isOk));
      }
    }
  }

  async function geocodePlaceIndia(query) {
    const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=in&accept-language=en&q=' + encodeURIComponent(query);
    const r = await fetch(url);
    if (!r.ok) throw new Error('Geocoder HTTP ' + r.status);
    const j = await r.json();
    if (!Array.isArray(j) || !j.length) return null;
    const lat = Number(j[0].lat);
    const lon = Number(j[0].lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return { lat, lon, label: shortSiteName(String(j[0].display_name || query).split(',')[0], 26) };
  }

  async function fetchOsrmCoords(coordsLatLon) {
    const s = coordsLatLon.map((c) => Number(c[1]).toFixed(5) + ',' + Number(c[0]).toFixed(5)).join(';');
    const url = 'https://router.project-osrm.org/route/v1/driving/' + s + '?overview=full&geometries=geojson';
    const r = await fetch(url);
    if (!r.ok) throw new Error('OSRM HTTP ' + r.status);
    const j = await r.json();
    if (!j.routes || !j.routes.length) throw new Error('No road route found');
    const rt = j.routes[0];
    return {
      distanceKm: Number((rt.distance / 1000).toFixed(2)),
      durationMin: Number((rt.duration / 60).toFixed(1)),
      durationSec: Math.round(rt.duration),
      coords: rt.geometry.coordinates.map((c) => [c[1], c[0]]),
      waypoints: j.waypoints || [],
    };
  }

  async function runCustomRoute(evt) {
    if (evt) evt.preventDefault();
    const startQ = ($('route-input-start').value || '').trim();
    const endQ = ($('route-input-end').value || '').trim();
    const submitBtn = $('btn-custom-route');
    if (!startQ || !endQ) {
      state.customRoute = null;
      setCustomRouteUi('DEMO FALLBACK', 'is-cached', 'Enter both Start and End places — showing saved demo route.', false);
      return;
    }
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Routing…'; }
    setCustomRouteUi('', 'is-cached', 'Geocoding places via Nominatim & checking OSRM detours…', false);

    try {
      const [gStart, gEnd] = await Promise.all([geocodePlaceIndia(startQ), geocodePlaceIndia(endQ)]);
      if (!gStart || !gEnd) {
        throw new Error('Could not find one or both places in India.');
      }
      const corridorKm = PE.haversineKm(gStart.lat, gStart.lon, gEnd.lat, gEnd.lon);
      if (corridorKm > 180) {
        throw new Error('Route distance (' + corridorKm.toFixed(0) + ' km) exceeds 180 km regional limit.');
      }
      if (corridorKm < 0.5) {
        throw new Error('Start and End are too close (<0.5 km).');
      }

      const shortRt = await fetchOsrmCoords([[gStart.lat, gStart.lon], [gEnd.lat, gEnd.lon]]);
      const shortScore = PE.scoreDetour(shortRt.coords, state.refCone, shortRt.durationSec, state.windSpeedKmh);
      const candidates = PE.computePerpendicularDetourWaypoints([gStart.lat, gStart.lon], [gEnd.lat, gEnd.lon], state.refCone);

      let bestDetour = shortRt;
      let bestDetourScore = shortScore;
      let bestWp = null;
      for (const cand of candidates.slice(0, 4)) {
        try {
          const dt = await fetchOsrmCoords([[gStart.lat, gStart.lon], cand.coords, [gEnd.lat, gEnd.lon]]);
          const sc = PE.scoreDetour(dt.coords, state.refCone, dt.durationSec, state.windSpeedKmh);
          if (
            sc.exposureMin < bestDetourScore.exposureMin ||
            (sc.exposureMin === bestDetourScore.exposureMin && dt.durationSec < bestDetour.durationSec)
          ) {
            bestDetour = dt;
            bestDetourScore = sc;
            bestWp = cand.coords;
          }
        } catch (_) {
          // skip unreachable candidate waypoint
        }
      }

      const savedMin = Math.max(0, shortScore.exposureMin - bestDetourScore.exposureMin);
      state.customRoute = {
        routes: {
          startLabel: gStart.label,
          endLabel: gEnd.label,
          start: [gStart.lat, gStart.lon],
          end: [gEnd.lat, gEnd.lon],
          detourWaypoint: bestWp,
          shortest: {
            distanceKm: shortRt.distanceKm,
            durationMin: shortRt.durationMin,
            durationSec: shortRt.durationSec,
            coords: shortRt.coords,
            baselineScore: shortScore,
          },
          detour: {
            distanceKm: bestDetour.distanceKm,
            durationMin: bestDetour.durationMin,
            durationSec: bestDetour.durationSec,
            coords: bestDetour.coords,
            baselineScore: bestDetourScore,
          },
        },
      };
      recomputeGeometry();
      renderDetourPanels();
      renderBrief();
      renderDetourMapLayers();
      fitDetourBounds();
      setCustomRouteUi(
        'LIVE ROUTE',
        'is-live',
        gStart.label + ' → ' + gEnd.label + ' · ' + (savedMin > 0 ? 'saves ' + savedMin.toFixed(1) + ' min smoke.' : 'shortest route already cleanest/tied.'),
        true
      );
    } catch (err) {
      state.customRoute = null;
      recomputeGeometry();
      renderDetourPanels();
      renderBrief();
      renderDetourMapLayers();
      fitDetourBounds();
      setCustomRouteUi(
        'DEMO FALLBACK',
        'is-cached',
        (err && err.message ? err.message : 'Live routing unavailable') + ' Showing saved ' + activeCity().shortName + ' demo route.',
        false
      );
    } finally {
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Find clean route'; }
    }
  }

  function renderBacktest() {
    const bt = SNAP.backtest;
    const sec = $('brief-backtest-section');
    if (!sec) return;
    if (!bt || !Array.isArray(bt.rows) || !bt.rows.length) {
      sec.hidden = true;
      return;
    }
    sec.hidden = false;
    const sum = bt.summary || { match: 0, partial: 0, miss: 0, total: bt.rows.length };
    const chip = $('brief-backtest-chip');
    if (chip) {
      chip.className = 'badge is-smoke';
      chip.textContent = sum.match + ' Match · ' + sum.partial + ' Partial · ' + sum.miss + ' Miss';
    }
    const meth = $('brief-backtest-method');
    if (meth) meth.textContent = bt.method || '';
    const fn = $('brief-backtest-footnote');
    if (fn) fn.textContent = bt.footnote || '';
    const tbody = $('brief-backtest-tbody');
    if (!tbody) return;
    tbody.innerHTML = bt.rows.map((r) => {
      const frpTxt = r.frpMw !== null && r.frpMw !== undefined
        ? r.frpMw.toFixed(1) + ' MW'
        : 'Doc event';
      const deltaTxt = r.pm25Delta !== null && r.pm25Delta !== undefined
        ? (r.pm25Base !== null ? r.pm25Base.toFixed(1) + '→' + r.pm25Peak3h.toFixed(1) + ' (' : '') +
          (r.pm25Delta >= 0 ? '+' : '') + r.pm25Delta.toFixed(1) + ' µg/m³' +
          (r.pm25Base !== null ? ')' : '')
        : 'N/A';
      const vCls = r.verdict === 'Match' ? 'is-verdict-match' : (r.verdict === 'Partial' ? 'is-verdict-partial' : 'is-verdict-miss');
      return '<tr>' +
        '<td class="is-nowrap"><strong>' + escapeHtml(r.date) + '</strong><br><small>' + escapeHtml(r.timeUtc || '') + '</small></td>' +
        '<td>' + escapeHtml(r.place) + '</td>' +
        '<td class="is-nowrap">' + escapeHtml(frpTxt) + '<br><small>' + (r.kind === 'historical' ? 'Historical ref' : 'VIIRS N20') + '</small></td>' +
        '<td class="is-nowrap">' + r.coneKm.toFixed(1) + ' km ' + escapeHtml(r.downwindDir) + '<br><small>@ ' + r.targetDistKm.toFixed(1) + ' km</small></td>' +
        '<td class="is-nowrap">' + r.etaMin + ' min</td>' +
        '<td class="is-nowrap">' + escapeHtml(deltaTxt) + '</td>' +
        '<td class="is-nowrap"><span class="badge ' + vCls + '">' + escapeHtml(r.verdict) + '</span></td>' +
        '<td>' + escapeHtml(r.reason) + (r.note ? '<div class="bt-note">Note: ' + escapeHtml(r.note) + '</div>' : '') + '</td>' +
      '</tr>';
    }).join('');
  }

  function updateVoiceTranscript() {
    $('voice-transcript').textContent = buildVoiceTranscript($('voice-lang').value);
  }

  // ============================================================
  // Leaflet Maps + India Boundary + Staggered Callout Pills
  // ============================================================
  function addIndiaBoundary(map) {
    if (!SNAP.indiaBoundary || !SNAP.indiaBoundary.length) return;
    L.polygon(SNAP.indiaBoundary, {
      color: 'rgba(255, 255, 255, 0.28)',
      weight: 1.25,
      fillColor: 'rgba(255, 255, 255, 0.015)',
      fillOpacity: 1,
      interactive: false,
    }).addTo(map);
  }

  function initLeafletMaps() {
    if (!state.leafletOk) {
      enableFallback('live');
      enableFallback('detour');
      return;
    }

    const tileUrl = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
    const labelsUrl = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}';

    // LIVE MAP
    const liveMap = L.map('map-live', { zoomControl: false, preferCanvas: true }).setView([22.8, 82.0], 5);
    L.control.zoom({ position: 'bottomleft' }).addTo(liveMap);
    const liveTiles = L.tileLayer(tileUrl, {
      maxZoom: 16,
      attribution: '&copy; Esri, HERE, Garmin, OpenStreetMap',
    });
    const liveLabels = L.tileLayer(labelsUrl, { maxZoom: 16, opacity: 0.65 });
    let liveErrs = 0;
    liveTiles.on('tileerror', () => {
      liveErrs++;
      if (liveErrs >= 3 && !state.tilesFailedLive) {
        state.tilesFailedLive = true;
        $('tile-mode-live').hidden = false;
        $('tile-mode-live').textContent = 'Tiles offline — showing real coordinates on dark grid';
      }
    });
    liveTiles.addTo(liveMap);
    liveLabels.addTo(liveMap);
    addIndiaBoundary(liveMap);

    state.liveMap = liveMap;
    state.liveLayers = {
      allDots: L.layerGroup().addTo(liveMap),
      dualMarkers: L.layerGroup().addTo(liveMap),
      focus: L.layerGroup().addTo(liveMap),
    };

    liveMap.on('zoomend', () => {
      const z = liveMap.getZoom();
      if (z >= 10 && !state.zoomedCluster) {
        state.zoomedCluster = true;
        $('btn-india-view').hidden = false;
        renderLiveMapLayers();
      } else if (z < 10 && state.zoomedCluster) {
        state.zoomedCluster = false;
        $('btn-india-view').hidden = true;
        renderLiveMapLayers();
      }
    });

    // DETOUR MAP
    const detourMap = L.map('map-detour', { zoomControl: false, preferCanvas: true }).setView([23.745, 86.425], 12);
    L.control.zoom({ position: 'bottomleft' }).addTo(detourMap);
    const detTiles = L.tileLayer(tileUrl, {
      maxZoom: 16,
      attribution: '&copy; Esri, HERE, Garmin, OpenStreetMap',
    });
    const detLabels = L.tileLayer(labelsUrl, { maxZoom: 16, opacity: 0.72 });
    let detErrs = 0;
    detTiles.on('tileerror', () => {
      detErrs++;
      if (detErrs >= 3 && !state.tilesFailedDetour) {
        state.tilesFailedDetour = true;
        $('tile-mode-detour').hidden = false;
        $('tile-mode-detour').textContent = 'Tiles offline — showing real routes on dark grid';
      }
    });
    detTiles.addTo(detourMap);
    detLabels.addTo(detourMap);
    addIndiaBoundary(detourMap);

    state.detourMap = detourMap;
    state.detourLayers = {
      cone: L.layerGroup().addTo(detourMap),
      routes: L.layerGroup().addTo(detourMap),
      receptors: L.layerGroup().addTo(detourMap),
      callouts: L.layerGroup().addTo(detourMap),
      origin: L.layerGroup().addTo(detourMap),
    };

    let relayoutTimer = null;
    const scheduleDetourCallouts = () => {
      clearTimeout(relayoutTimer);
      relayoutTimer = setTimeout(() => {
        if (state.screen === 'detour' && state.detourMap) {
          layoutDetourCallouts();
        }
      }, 45);
    };
    detourMap.on('zoomend', scheduleDetourCallouts);
    detourMap.on('moveend', scheduleDetourCallouts);
    liveMap.on('zoomend', () => {
      if (state.screen === 'live' && state.zoomedCluster && isTopClusterSelected()) {
        renderLiveMapLayers();
      }
    });
    window.addEventListener('resize', () => {
      updateExposureScrollCue();
      if (state.screen === 'detour' && state.detourMap) {
        clearTimeout(relayoutTimer);
        relayoutTimer = setTimeout(() => {
          state.detourMap.invalidateSize();
          fitDetourBounds();
          layoutDetourCallouts();
        }, 120);
      }
    });
  }

  function enableFallback(which) {
    $(which === 'live' ? 'map-live' : 'map-detour').hidden = true;
    $(which === 'live' ? 'fallback-map-live' : 'fallback-map-detour').hidden = false;
    $(which === 'live' ? 'tile-mode-live' : 'tile-mode-detour').hidden = false;
  }

  function rectsOverlap(a, b, pad) {
    const p = pad || 0;
    return !(
      a.x + a.w + p <= b.x ||
      b.x + b.w + p <= a.x ||
      a.y + a.h + p <= b.y ||
      b.y + b.h + p <= a.y
    );
  }

  function overlapArea(a, b, pad) {
    const p = pad || 0;
    const ox = Math.max(0, Math.min(a.x + a.w + p, b.x + b.w + p) - Math.max(a.x, b.x));
    const oy = Math.max(0, Math.min(a.y + a.h + p, b.y + b.h + p) - Math.max(a.y, b.y));
    return ox * oy;
  }

  function rectHitsPoint(rect, pt, radius) {
    const cx = Math.max(rect.x, Math.min(pt.x, rect.x + rect.w));
    const cy = Math.max(rect.y, Math.min(pt.y, rect.y + rect.h));
    const dx = pt.x - cx;
    const dy = pt.y - cy;
    return dx * dx + dy * dy < radius * radius;
  }

  function nearestPointOnRect(rect, pt) {
    return {
      x: Math.max(rect.x, Math.min(pt.x, rect.x + rect.w)),
      y: Math.max(rect.y, Math.min(pt.y, rect.y + rect.h)),
    };
  }

  function pickNonOverlappingBox(anchor, w, h, placed, dots, safe, outVec, candidateOffsets) {
    const clampedX = (x) => Math.max(safe.minX, Math.min(safe.maxX - w, x));
    const clampedY = (y) => Math.max(safe.minY, Math.min(safe.maxY - h, y));

    const prefAngle = Math.atan2(outVec.y, outVec.x);
    const offsets = candidateOffsets.slice().sort((a, b) => {
      const aa = Math.atan2(a[1], a[0]);
      const bb = Math.atan2(b[1], b[0]);
      const da = Math.abs(Math.atan2(Math.sin(aa - prefAngle), Math.cos(aa - prefAngle)));
      const db = Math.abs(Math.atan2(Math.sin(bb - prefAngle), Math.cos(bb - prefAngle)));
      const ra = Math.hypot(a[0], a[1]);
      const rb = Math.hypot(b[0], b[1]);
      return (ra + da * 18) - (rb + db * 18);
    });

    let best = null;
    let bestScore = Infinity;

    for (const [dx, dy] of offsets) {
      const rawX = dx >= 0 ? anchor.x + dx : anchor.x + dx - w;
      const rawY = dy >= 0 ? anchor.y + dy - h * 0.25 : anchor.y + dy - h * 0.75;
      const x = clampedX(rawX);
      const y = clampedY(rawY);
      const cand = { x, y, w, h };

      let score = 0;
      for (const p of placed) {
        if (rectsOverlap(cand, p, 5)) {
          score += 20000 + overlapArea(cand, p, 5) * 4;
        }
      }
      for (const d of dots) {
        if (rectHitsPoint(cand, d, 9)) {
          score += 2500;
        }
      }
      score += (Math.abs(x - rawX) + Math.abs(y - rawY)) * 8;
      const np = nearestPointOnRect(cand, anchor);
      const dist = Math.hypot(np.x - anchor.x, np.y - anchor.y);
      score += dist * 0.8;

      if (score < bestScore) {
        bestScore = score;
        best = cand;
        if (score < 35) break;
      }
    }

    if (bestScore >= 20000) {
      const stepX = Math.max(16, Math.round(w * 0.45));
      const stepY = Math.max(12, Math.round(h * 0.75));
      for (let y = safe.minY; y <= safe.maxY - h; y += stepY) {
        for (let x = safe.minX; x <= safe.maxX - w; x += stepX) {
          const cand = { x, y, w, h };
          let score = 0;
          for (const p of placed) {
            if (rectsOverlap(cand, p, 4)) {
              score += 20000 + overlapArea(cand, p, 4) * 4;
            }
          }
          for (const d of dots) {
            if (rectHitsPoint(cand, d, 8)) score += 1800;
          }
          const np = nearestPointOnRect(cand, anchor);
          score += Math.hypot(np.x - anchor.x, np.y - anchor.y) * 1.1;
          if (score < bestScore) {
            bestScore = score;
            best = cand;
          }
        }
      }
    }

    return best || { x: clampedX(anchor.x + 12), y: clampedY(anchor.y - h / 2), w, h };
  }

  function buildRadialOffsets(radii, steps) {
    const out = [];
    for (const r of radii) {
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        out.push([Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r)]);
      }
    }
    return out;
  }

  function placeCollisionAwareLabels(map, layerGroup, items, safe, extraDots) {
    if (!map || !layerGroup || !items.length) return;
    layerGroup.clearLayers();
    const placed = [];
    const allDots = items.map((it) => it.anchorPx).concat(extraDots || []);
    const centroid = items.reduce((acc, it) => ({ x: acc.x + it.anchorPx.x, y: acc.y + it.anchorPx.y }), { x: 0, y: 0 });
    centroid.x /= items.length;
    centroid.y /= items.length;

    const radialOffsets = buildRadialOffsets([10, 24, 42, 66, 94, 126, 160], 12);

    const stage = document.createElement('div');
    stage.style.cssText = 'position:fixed;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;z-index:-1;';
    document.body.appendChild(stage);
    items.forEach((it) => {
      const el = document.createElement('div');
      el.innerHTML = it.html;
      const child = el.firstElementChild || el;
      stage.appendChild(child);
      const rect = child.getBoundingClientRect();
      it.w = Math.ceil(rect.width) || it.estW || 90;
      it.h = Math.ceil(rect.height) || it.estH || 20;
    });
    stage.remove();

    for (const it of items) {
      const outVec = {
        x: it.preferDx !== undefined ? it.preferDx : (it.anchorPx.x - centroid.x) || 1,
        y: it.preferDy !== undefined ? it.preferDy : (it.anchorPx.y - centroid.y) || -1,
      };
      const box = pickNonOverlappingBox(it.anchorPx, it.w, it.h, placed, allDots, safe, outVec, radialOffsets);
      placed.push(box);

      const near = nearestPointOnRect(box, it.anchorPx);
      const leaderDist = Math.hypot(near.x - it.anchorPx.x, near.y - it.anchorPx.y);
      if (leaderDist > 9) {
        const startLL = map.containerPointToLatLng(L.point(it.anchorPx.x, it.anchorPx.y));
        const endLL = map.containerPointToLatLng(L.point(near.x, near.y));
        L.polyline([startLL, endLL], {
          color: it.leaderColor || 'rgba(156, 163, 175, 0.72)',
          weight: 1.15,
          dashArray: '3 3',
          interactive: false,
        }).addTo(layerGroup);
      }

      const tlLL = map.containerPointToLatLng(L.point(box.x, box.y));
      const icon = L.divIcon({
        className: 'map-callout-icon',
        iconSize: [box.w, box.h],
        iconAnchor: [0, 0],
        html: it.html,
      });
      const marker = L.marker(tlLL, { icon, interactive: Boolean(it.tooltip) });
      if (it.tooltip) marker.bindTooltip(it.tooltip);
      marker.addTo(layerGroup);
    }
  }

  function addStaggeredSitePills(map, layerGroup, receptors) {
    if (!map || !layerGroup || !receptors.length) return;
    const size = map.getSize();
    const isMobile = window.innerWidth <= 980;
    const safe = isMobile
      ? { minX: 6, maxX: size.x - 6, minY: 6, maxY: size.y - 6 }
      : { minX: 300, maxX: size.x - 314, minY: 14, maxY: size.y - 24 };
    const maxLen = size.x >= 1380 ? 17 : 13;
    const items = receptors.map((r, idx) => {
      const urgent = r.etaMin <= 30;
      const html = isMobile
        ? '<div class="map-site-badge' + (urgent ? ' is-urgent' : '') + '">' + (idx + 1) + '</div>'
        : '<div class="map-site-pill' + (urgent ? ' is-urgent' : '') + '">' +
            facilitySvg(r.type, 10) +
            '<span>' + escapeHtml(shortSiteName(r.name, maxLen)) + '</span>' +
            '<span class="pill-dist">' + r.distKm.toFixed(1) + ' km</span>' +
          '</div>';
      return {
        anchorPx: map.latLngToContainerPoint([r.lat, r.lon]),
        html,
        estW: isMobile ? 20 : 140,
        estH: isMobile ? 20 : 22,
        leaderColor: urgent ? 'rgba(239, 68, 68, 0.72)' : 'rgba(156, 163, 175, 0.72)',
        tooltip: '<strong>#' + (idx + 1) + ' ' + escapeHtml(r.name) + '</strong> (' + r.type + ')<br>' + r.distKm.toFixed(2) + ' km · ETA ' + r.etaMin + ' min',
      };
    });
    placeCollisionAwareLabels(map, layerGroup, items, safe, []);
  }

  function layoutDetourCallouts() {
    const map = state.detourMap;
    if (!map || !state.detourLayers || !state.detourLayers.callouts) return;
    const size = map.getSize();
    if (size.x < 40 || size.y < 40) return;
    const isMobile = window.innerWidth <= 980;
    const isNarrowDesktop = !isMobile && window.innerWidth < 1380;
    const safe = isMobile
      ? { minX: 6, maxX: size.x - 6, minY: 6, maxY: size.y - 6 }
      : { minX: 300, maxX: size.x - 314, minY: 14, maxY: size.y - 158 };

    const rts = activeRoutes();
    const city = activeCity();
    const cmp = PE.describeRouteComparison(rts.shortest, rts.detour, state.shortScore, state.detourScore);
    const detCoords = rts.detour.coords;
    const shoCoords = rts.shortest.coords;
    const detAnchorLL = detCoords[Math.floor(detCoords.length * 0.58)] || routeMidpoint(detCoords);
    const shoAnchorLL = shoCoords[Math.floor(shoCoords.length * 0.22)] || routeMidpoint(shoCoords);

    const items = [
      {
        kind: 'route',
        anchorPx: map.latLngToContainerPoint(detAnchorLL),
        preferDx: 1,
        preferDy: -1,
        estW: isMobile ? 116 : 154,
        estH: isMobile ? 40 : 52,
        leaderColor: cmp.detourLeaderColor,
        html:
          '<div class="map-route-card ' + cmp.detourMapCardClass + '">' +
            '<strong>' + cmp.detourMapTitle + '</strong>' +
            '<span>' + rts.detour.distanceKm.toFixed(2) + ' km · ' + rts.detour.durationMin.toFixed(1) + ' min</span>' +
            '<small>' + state.detourScore.exposureMin.toFixed(1) + ' min smoke · ' + cmp.detourMapNote + '</small>' +
          '</div>',
      },
      {
        kind: 'route',
        anchorPx: map.latLngToContainerPoint(shoAnchorLL),
        preferDx: -1,
        preferDy: 1,
        estW: isMobile ? 116 : 154,
        estH: isMobile ? 40 : 52,
        leaderColor: cmp.shortLeaderColor,
        html:
          '<div class="map-route-card ' + cmp.shortMapCardClass + '">' +
            '<strong>' + cmp.shortMapTitle + '</strong>' +
            '<span>' + rts.shortest.distanceKm.toFixed(2) + ' km · ' + rts.shortest.durationMin.toFixed(1) + ' min</span>' +
            '<small>' + state.shortScore.exposureMin.toFixed(1) + ' min smoke · ' + cmp.shortMapNote + '</small>' +
          '</div>',
      },
    ];

    const maxLen = isNarrowDesktop ? 13 : 17;
    state.affectedReceptors.forEach((r, idx) => {
      const urgent = r.etaMin <= 30;
      const html = isMobile
        ? '<div class="map-site-badge' + (urgent ? ' is-urgent' : '') + '">' + (idx + 1) + '</div>'
        : '<div class="map-site-pill' + (isNarrowDesktop ? ' is-compact' : '') + (urgent ? ' is-urgent' : '') + '">' +
            facilitySvg(r.type, isNarrowDesktop ? 9 : 10) +
            '<span>' + escapeHtml(shortSiteName(r.name, maxLen)) + '</span>' +
            '<span class="pill-dist">' + r.distKm.toFixed(1) + ' km</span>' +
          '</div>';
      items.push({
        kind: 'site',
        anchorPx: map.latLngToContainerPoint([r.lat, r.lon]),
        estW: isMobile ? 20 : 128,
        estH: isMobile ? 20 : 20,
        leaderColor: urgent ? 'rgba(239, 68, 68, 0.72)' : 'rgba(156, 163, 175, 0.72)',
        html,
        tooltip: '<strong>#' + (idx + 1) + ' ' + escapeHtml(r.name) + '</strong> (' + r.type + ')<br>' + r.distKm.toFixed(2) + ' km · ETA ' + r.etaMin + ' min',
      });
    });

    const extraDots = [
      map.latLngToContainerPoint([city.cluster.centroidLat, city.cluster.centroidLon]),
      map.latLngToContainerPoint(rts.start),
      map.latLngToContainerPoint(rts.end),
    ];

    placeCollisionAwareLabels(map, state.detourLayers.callouts, items, safe, extraDots);
  }

  function renderLiveMapLayers() {
    if (!state.leafletOk) {
      drawFallbackLive();
      return;
    }
    const { allDots, dualMarkers, focus } = state.liveLayers;
    allDots.clearLayers();
    dualMarkers.clearLayers();
    focus.clearLayers();

    if (state.filterMode === 'all') {
      for (const dot of state.allFireDots) {
        const strong = dot[2] >= 10 || dot[3] === 1;
        if (strong) {
          L.circleMarker([dot[0], dot[1]], {
            radius: 7,
            color: '#ef4444',
            fillColor: '#ef4444',
            fillOpacity: 0.14,
            weight: 0,
            interactive: false,
          }).addTo(allDots);
        }
        L.circleMarker([dot[0], dot[1]], {
          radius: strong ? 2.8 : 2.1,
          color: '#fca5a5',
          fillColor: '#ef4444',
          fillOpacity: strong ? 0.92 : 0.62,
          weight: 0,
        }).addTo(allDots);
      }
    }

    for (const cl of state.clusters) {
      if (!cl.dualConfirmed) continue;
      const isSel = cl.id === state.selectedCluster.id;
      if (isSel) {
        // Subtle radial glow halo matching reference aesthetic
        L.circleMarker([cl.centroidLat, cl.centroidLon], {
          radius: 26,
          color: '#ef4444',
          fillColor: '#ef4444',
          fillOpacity: 0.10,
          weight: 1,
          opacity: 0.35,
          interactive: false,
        }).addTo(dualMarkers);
        L.circleMarker([cl.centroidLat, cl.centroidLon], {
          radius: 15,
          color: '#c9a26b',
          fillColor: '#ef4444',
          fillOpacity: 0.22,
          weight: 1.2,
          opacity: 0.55,
          interactive: false,
        }).addTo(dualMarkers);
      }
      const m = L.circleMarker([cl.centroidLat, cl.centroidLon], {
        radius: isSel ? 7.5 : Math.min(7, 4.2 + Math.log2(cl.count + 1)),
        color: '#c9a26b',
        fillColor: '#ef4444',
        fillOpacity: 0.95,
        weight: isSel ? 2.6 : 1.8,
      });
      m.bindTooltip(
        '<strong>' + escapeHtml(formatClusterLabel(cl)) + '</strong><br>' +
        cl.count + ' VIIRS + ' + cl.modisCount + ' MODIS · ' + escapeHtml(cl.confidenceLabel || cl.confidence),
        { direction: 'top' }
      );
      m.on('click', () => selectCluster(cl, true));
      m.addTo(dualMarkers);
    }

    // Smoke cone polygon (muted sand-amber, legible without neon glare)
    L.polygon(state.liveCone.polygon, {
      color: '#c9a26b',
      weight: 1.8,
      fillColor: '#c9a26b',
      fillOpacity: 0.22,
    }).addTo(focus);

    if (isTopClusterSelected()) {
      for (const r of state.affectedReceptors) {
        L.circleMarker([r.lat, r.lon], {
          radius: 4.5,
          color: r.etaMin <= 30 ? '#ef4444' : '#c9a26b',
          fillColor: '#ffffff',
          fillOpacity: 0.95,
          weight: 2,
        }).bindTooltip(escapeHtml(r.name) + ' (' + r.type + ', ETA ' + r.etaMin + ' min)').addTo(focus);
      }
      if (state.zoomedCluster) {
        addStaggeredSitePills(state.liveMap, focus, state.affectedReceptors);
      }
    }
  }

  function routeMidpoint(coords) {
    if (!coords || !coords.length) return [23.75, 86.42];
    return coords[Math.floor(coords.length * 0.48)];
  }

  function renderDetourMapLayers() {
    if (!state.leafletOk) {
      drawFallbackDetour();
      return;
    }
    const { cone, routes, receptors, callouts, origin } = state.detourLayers;
    cone.clearLayers();
    routes.clearLayers();
    receptors.clearLayers();
    callouts.clearLayers();
    origin.clearLayers();

    const rts = activeRoutes();
    const city = activeCity();
    const detourBetter = state.detourScore.exposureMin < state.shortScore.exposureMin;

    // Smoke cone (city scale, muted sand-amber aligned with active city routes)
    L.polygon(state.refCone.polygon, {
      color: '#c9a26b',
      weight: 1.8,
      dashArray: '6 4',
      fillColor: '#c9a26b',
      fillOpacity: 0.22,
    }).addTo(cone);

    // Detour polyline
    L.polyline(rts.detour.coords, {
      color: detourBetter ? '#22c55e' : '#ef4444',
      weight: 4.5,
      opacity: 0.95,
      dashArray: detourBetter ? null : '7 5',
    }).addTo(routes);

    // Shortest polyline
    L.polyline(rts.shortest.coords, {
      color: detourBetter ? '#ef4444' : '#22c55e',
      weight: 4.5,
      opacity: 0.92,
      dashArray: detourBetter ? '8 5' : null,
    }).addTo(routes);

    // Start & End pins
    L.circleMarker(rts.start, { radius: 6, color: '#ffffff', fillColor: '#38bdf8', fillOpacity: 1, weight: 2 })
      .bindTooltip('Start' + (rts.startLabel ? ': ' + escapeHtml(rts.startLabel) : '')).addTo(routes);
    L.circleMarker(rts.end, { radius: 6, color: '#ffffff', fillColor: '#22c55e', fillOpacity: 1, weight: 2 })
      .bindTooltip('Destination' + (rts.endLabel ? ': ' + escapeHtml(rts.endLabel) : '')).addTo(routes);

    // Affected site markers
    const affectedIds = new Set(state.affectedReceptors.map((r) => r.id));
    for (const p of city.places) {
      if (affectedIds.has(p.id)) {
        const rec = state.affectedReceptors.find((r) => r.id === p.id);
        L.circleMarker([p.lat, p.lon], {
          radius: 5,
          color: rec && rec.etaMin <= 30 ? '#ef4444' : '#c9a26b',
          fillColor: '#ffffff',
          fillOpacity: 1,
          weight: 2.2,
        }).addTo(receptors);
      } else {
        L.circleMarker([p.lat, p.lon], {
          radius: 2.2,
          color: '#64748b',
          fillColor: '#64748b',
          fillOpacity: 0.25,
          weight: 0,
        }).addTo(receptors);
      }
    }

    // Origin cluster glow
    L.circleMarker([city.cluster.centroidLat, city.cluster.centroidLon], {
      radius: 16,
      color: '#ef4444',
      fillColor: '#ef4444',
      fillOpacity: 0.16,
      weight: 1,
      interactive: false,
    }).addTo(origin);
    L.circleMarker([city.cluster.centroidLat, city.cluster.centroidLon], {
      radius: 7,
      color: '#c9a26b',
      fillColor: '#ef4444',
      fillOpacity: 1,
      weight: 2.2,
    }).bindTooltip(escapeHtml(city.shortName) + ' ' + escapeHtml(shortClusterId(city.cluster.id)) + ' centroid: ' + escapeHtml(city.regionTitle || city.cluster.id)).addTo(origin);

    layoutDetourCallouts();
  }

  function fitDetourBounds() {
    if (!state.leafletOk || !state.detourMap) return;
    const rts = activeRoutes();
    const pts = rts.shortest.coords
      .concat(rts.detour.coords)
      .concat(state.refCone.polygon);
    const bounds = L.latLngBounds(pts);
    const isDesktop = window.innerWidth > 980;
    state.detourMap.fitBounds(bounds, isDesktop
      ? { paddingTopLeft: [325, 48], paddingBottomRight: [325, 160] }
      : { paddingTopLeft: [20, 86], paddingBottomRight: [20, 34] });
  }

  function switchCity(cityKey) {
    if (!SNAP.cities || !SNAP.cities[cityKey]) return;
    state.cityKey = cityKey;
    const city = activeCity();
    state.selectedCluster = city.cluster;
    state.windFromDeg = city.wind.fromDeg;
    state.windSpeedKmh = city.wind.speedKmh;
    state.windGustsKmh = Number.isFinite(city.wind.gustsKmh) ? city.wind.gustsKmh : null;
    state.windGustsStatus = Number.isFinite(city.wind.gustsKmh) ? 'CACHED' : 'UNAVAILABLE';
    state.windTime = city.wind.time;
    state.windStatus = 'CACHED';
    state.windClusterId = city.clusterId;
    state.modelAqi = { ...city.modelAqi };
    state.modelAqiStatus = 'MODEL';
    state.modelAqiClusterId = city.clusterId;
    state.cpcbNearest = city.cpcb.nearestValid ? { ...city.cpcb.nearestValid } : null;
    state.cpcbNearestStale = city.cpcb.nearestStale ? { ...city.cpcb.nearestStale } : null;
    state.cpcbIsDistant = Boolean(city.cpcb.isDistant);
    state.cpcbTruncated = Boolean(city.cpcb.truncated);
    state.cpcbWarning = city.cpcb.warning || '';
    state.cpcbStatus = 'CACHED';
    state.cpcbClusterId = city.clusterId;
    state.liveSourcesCount = 0;
    state.customRoute = null;
    setCustomRouteUi('', 'is-cached', '', false);
    if ($('wind-dir-slider')) $('wind-dir-slider').value = String(Math.round(city.wind.fromDeg));

    recomputeGeometry();
    renderTopBar();
    renderLivePanels();
    renderDetourPanels();
    renderBrief();
    renderLiveMapLayers();
    renderDetourMapLayers();

    if (state.screen === 'live' && state.liveMap) {
      state.zoomedCluster = true;
      $('btn-india-view').hidden = false;
      state.liveMap.invalidateSize({ animate: false });
      const sz = state.liveMap.getSize();
      if (sz.x > 0 && sz.y > 0) {
        state.liveMap.flyTo([city.cluster.centroidLat - 0.035, city.cluster.centroidLon + 0.025], city.mapZoom || 11, { duration: 0.75 });
      }
    } else if (state.screen === 'detour' && state.detourMap) {
      setTimeout(() => { state.detourMap.invalidateSize(); fitDetourBounds(); }, 60);
    }
  }

  // Fallback canvas rendering if Leaflet CDN fails offline
  function drawFallbackLive() {
    const canvas = $('fallback-map-live');
    if (canvas.hidden) return;
    const w = canvas.clientWidth || 600;
    const h = canvas.clientHeight || 400;
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0b0d12'; ctx.fillRect(0, 0, w, h);
    const toX = (lon) => ((lon - 66) / (99 - 66)) * (w - 40) + 20;
    const toY = (lat) => h - (((lat - 6.5) / (37.5 - 6.5)) * (h - 40) + 20);
    if (SNAP.indiaBoundary && SNAP.indiaBoundary.length) {
      ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 1.2; ctx.fillStyle = 'rgba(255,255,255,0.02)';
      ctx.beginPath();
      SNAP.indiaBoundary.forEach((p, i) => i ? ctx.lineTo(toX(p[1]), toY(p[0])) : ctx.moveTo(toX(p[1]), toY(p[0])));
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    if (state.filterMode === 'all') {
      ctx.fillStyle = 'rgba(239,68,68,0.65)';
      for (const d of state.allFireDots) { ctx.beginPath(); ctx.arc(toX(d[1]), toY(d[0]), 2.0, 0, Math.PI * 2); ctx.fill(); }
    }
    for (const cl of state.clusters.filter((c) => c.dualConfirmed)) {
      ctx.fillStyle = '#ef4444'; ctx.strokeStyle = '#c9a26b'; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.arc(toX(cl.centroidLon), toY(cl.centroidLat), 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }

  function drawFallbackDetour() {
    const canvas = $('fallback-map-detour');
    if (canvas.hidden) return;
    const rts = activeRoutes();
    const allPts = rts.shortest.coords.concat(rts.detour.coords).concat(state.refCone.polygon);
    let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    for (const p of allPts) {
      if (p[0] < minLat) minLat = p[0];
      if (p[0] > maxLat) maxLat = p[0];
      if (p[1] < minLon) minLon = p[1];
      if (p[1] > maxLon) maxLon = p[1];
    }
    const padLat = (maxLat - minLat) * 0.1 || 0.05;
    const padLon = (maxLon - minLon) * 0.1 || 0.05;
    minLat -= padLat; maxLat += padLat; minLon -= padLon; maxLon += padLon;
    const w = canvas.clientWidth || 600;
    const h = canvas.clientHeight || 400;
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0b0d12'; ctx.fillRect(0, 0, w, h);
    const toX = (lon) => ((lon - minLon) / (maxLon - minLon)) * (w - 60) + 30;
    const toY = (lat) => h - (((lat - minLat) / (maxLat - minLat)) * (h - 100) + 50);
    ctx.fillStyle = 'rgba(201,162,107,0.22)'; ctx.strokeStyle = '#c9a26b'; ctx.lineWidth = 1.8;
    ctx.beginPath();
    state.refCone.polygon.forEach((p, i) => i ? ctx.lineTo(toX(p[1]), toY(p[0])) : ctx.moveTo(toX(p[1]), toY(p[0])));
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#22c55e'; ctx.lineWidth = 4; ctx.beginPath();
    rts.detour.coords.forEach((p, i) => i ? ctx.lineTo(toX(p[1]), toY(p[0])) : ctx.moveTo(toX(p[1]), toY(p[0])));
    ctx.stroke();
    ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 3.5; ctx.setLineDash([6, 4]); ctx.beginPath();
    rts.shortest.coords.forEach((p, i) => i ? ctx.lineTo(toX(p[1]), toY(p[0])) : ctx.moveTo(toX(p[1]), toY(p[0])));
    ctx.stroke(); ctx.setLineDash([]);
  }

  // ============================================================
  // Interactions
  // ============================================================
  function switchScreen(name, focusVoiceAlert) {
    state.screen = name;
    const shell = document.querySelector('.app-shell');
    if (shell) shell.dataset.screen = name;
    for (const el of document.querySelectorAll('.screen')) {
      const active = el.id === 'screen-' + name;
      el.hidden = !active;
      el.classList.toggle('is-active', active);
    }
    for (const btn of document.querySelectorAll('.btab-btn')) {
      const active = btn.dataset.screen === name;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    recomputeGeometry();
    renderTopBar();
    renderLivePanels();
    renderDetourPanels();
    renderBrief();

    if (name === 'live' && state.liveMap) {
      setTimeout(() => { state.liveMap.invalidateSize(); renderLiveMapLayers(); }, 60);
    } else if (name === 'detour' && state.detourMap) {
      setTimeout(() => { state.detourMap.invalidateSize(); renderDetourMapLayers(); fitDetourBounds(); }, 60);
    } else if (name === 'live') {
      drawFallbackLive();
    } else if (name === 'detour') {
      drawFallbackDetour();
    }

    if (name === 'brief' && focusVoiceAlert) {
      setTimeout(() => {
        const box = $('brief-voice-section');
        if (box) {
          box.scrollIntoView({ behavior: 'smooth', block: 'center' });
          box.classList.add('is-highlighted');
          clearTimeout(switchScreen._hlTimer);
          switchScreen._hlTimer = setTimeout(() => box.classList.remove('is-highlighted'), 3500);
        }
      }, 90);
    }
  }

  function selectCluster(cl, zoomIn) {
    state.selectedCluster = cl;
    if (zoomIn) state.zoomedCluster = true;
    recomputeGeometry();
    renderTopBar();
    renderLivePanels();
    renderDetourPanels();
    renderBrief();
    renderLiveMapLayers();
    renderDetourMapLayers();
    if (zoomIn && state.liveMap) {
      $('btn-india-view').hidden = false;
      state.liveMap.flyTo([cl.centroidLat - 0.035, cl.centroidLon + 0.025], 12, { duration: 0.85 });
    }
  }

  function showToast(msg) {
    const t = $('refresh-toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => { t.hidden = true; }, 6500);
  }

  async function refreshLive() {
    const btn = $('btn-refresh-live');
    btn.disabled = true;
    btn.classList.add('is-busy');
    btn.setAttribute('aria-label', 'Refreshing live data');
    btn.title = 'Refreshing live data…';
    const ok = [];
    const kept = [];

    const cl = state.selectedCluster;
    const targetLat = Number.isFinite(cl.centroidLat) ? cl.centroidLat : SNAP.topCluster.centroidLat;
    const targetLon = Number.isFinite(cl.centroidLon) ? cl.centroidLon : SNAP.topCluster.centroidLon;
    const latParam = targetLat.toFixed(4);
    const lonParam = targetLon.toFixed(4);
    const clusterLabel = formatClusterLabel(cl);

    // 1. Open-Meteo Wind (uses selected cluster coordinates + live gusts)
    try {
      const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=' + latParam + '&longitude=' + lonParam + '&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m&timezone=Asia%2FKolkata');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const liveWind = PE.extractLiveWind(j.current);
      if (liveWind) {
        state.windFromDeg = liveWind.fromDeg;
        state.windSpeedKmh = liveWind.speedKmh;
        state.windGustsKmh = liveWind.gustsKmh;
        state.windGustsStatus = liveWind.gustsStatus;
        state.windTime = liveWind.time || state.windTime;
        state.windStatus = 'LIVE';
        state.windClusterId = cl.id;
        $('wind-dir-slider').value = String(Math.round(state.windFromDeg));
        ok.push('Wind');
      }
    } catch (_) {
      kept.push('Wind');
    }

    // 2. Open-Meteo Model AQI (uses selected cluster coordinates)
    try {
      const r = await fetch('https://air-quality-api.open-meteo.com/v1/air-quality?latitude=' + latParam + '&longitude=' + lonParam + '&current=pm10,pm2_5,us_aqi,sulphur_dioxide,carbon_monoxide&timezone=Asia%2FKolkata');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (j.current && j.current.us_aqi !== undefined) {
        state.modelAqi = {
          ...state.modelAqi,
          lat: targetLat,
          lon: targetLon,
          time: j.current.time + ' IST',
          usAqi: j.current.us_aqi,
          pm25: j.current.pm2_5,
          pm10: j.current.pm10,
        };
        state.modelAqiStatus = 'LIVE';
        state.modelAqiClusterId = cl.id;
        ok.push('Model AQI');
      }
    } catch (_) {
      kept.push('Model AQI');
    }

    // 3. CPCB community proxy (?limit=1000 prevents default limit=100 dropping Jharkhand!)
    try {
      const r = await fetch('https://india-air-quality-api.vercel.app/v1/aqi/latest?limit=1000');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const arr = Array.isArray(j.data) ? j.data : [];
      const pick = PE.selectNearestCpcbStation(arr, targetLat, targetLon, 25, j.meta);
      if (pick.station) {
        state.cpcbNearest = { ...pick.station, distFromDhanbadRefKm: pick.distKm };
        state.cpcbNearestStale = pick.nearestStale;
        state.cpcbIsDistant = pick.isDistant;
        state.cpcbTruncated = pick.truncated;
        state.cpcbWarning = pick.warning;
        state.cpcbStatus = 'LIVE';
        state.cpcbClusterId = cl.id;
        ok.push('CPCB proxy' + (pick.isDistant ? ' (' + pick.distKm.toFixed(0) + ' km!)' : ''));
      } else {
        state.cpcbNearest = null;
        state.cpcbNearestStale = pick.nearestStale;
        state.cpcbIsDistant = false;
        state.cpcbTruncated = pick.truncated;
        state.cpcbWarning = pick.warning || 'No valid CPCB station available';
        state.cpcbStatus = 'CACHED';
        state.cpcbClusterId = cl.id;
        kept.push('CPCB proxy');
      }
    } catch (_) {
      kept.push('CPCB proxy');
    }

    // Remaining 8 sources stay honest cached / estimate / blocked
    kept.push('FIRMS/OSM/OSRM/WorldPop/NDMA/INSAT cached; MOSDAC blocked');

    // Derive liveSourcesCount directly from actual source statuses so pill & table never disagree
    state.liveSourcesCount = [state.windStatus, state.modelAqiStatus, state.cpcbStatus]
      .filter((st) => st === 'LIVE').length;
    recomputeGeometry();
    renderTopBar();
    renderLivePanels();
    renderDetourPanels();
    renderBrief();
    renderLiveMapLayers();
    renderDetourMapLayers();

    if (ok.length > 0) {
      showToast('PARTIAL LIVE (' + state.liveSourcesCount + '/' + TOTAL_SOURCES + ') for ' + clusterLabel + ': updated ' + ok.join(', ') + '. Rest remain cached/model/estimate/blocked.');
    } else if (state.liveSourcesCount > 0) {
      showToast('Refresh failed — keeping earlier session live data (' + state.liveSourcesCount + '/' + TOTAL_SOURCES + ' live); other sources cached/blocked.');
    } else {
      showToast('Live fetch blocked/offline — safely showing honest CACHED snapshot (' + SNAP.capturedLabel + ').');
    }

    btn.disabled = false;
    btn.classList.remove('is-busy');
    btn.setAttribute('aria-label', 'Refresh live data');
    btn.title = 'Refresh live data';
  }

  // Clock icon popover toggle (keeps popover inside viewport on desktop & mobile)
  function closeTimePopover() {
    const btn = $('btn-time-toggle');
    const pop = $('time-popover');
    if (!btn || !pop || pop.hidden) return;
    pop.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  }

  function clampTimePopover() {
    const pop = $('time-popover');
    if (!pop || pop.hidden) return;
    pop.style.transform = '';
    if (window.innerWidth <= 980) {
      const btn = $('btn-time-toggle');
      if (btn) {
        const bRect = btn.getBoundingClientRect();
        pop.style.top = Math.round(bRect.bottom + 8) + 'px';
      }
      return;
    }
    const r = pop.getBoundingClientRect();
    const pad = 10;
    let dx = 0;
    if (r.left < pad) dx = pad - r.left;
    else if (r.right > window.innerWidth - pad) dx = (window.innerWidth - pad) - r.right;
    if (dx !== 0) pop.style.transform = 'translateX(' + Math.round(dx) + 'px)';
  }

  const timeToggleBtn = $('btn-time-toggle');
  if (timeToggleBtn) {
    timeToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const pop = $('time-popover');
      const nextOpen = pop.hidden;
      pop.hidden = !nextOpen;
      timeToggleBtn.setAttribute('aria-expanded', String(nextOpen));
      if (nextOpen) clampTimePopover();
    });
    document.addEventListener('click', (e) => {
      const wrap = timeToggleBtn.closest('.time-chip-wrap');
      if (wrap && !wrap.contains(e.target)) closeTimePopover();
    });
    window.addEventListener('resize', clampTimePopover);
  }

  // Event wiring
  for (const btn of document.querySelectorAll('.btab-btn')) {
    btn.addEventListener('click', () => switchScreen(btn.dataset.screen));
  }

  $('btn-filter-all').addEventListener('click', () => {
    state.filterMode = 'all';
    $('btn-filter-all').classList.add('is-active');
    $('btn-filter-all').setAttribute('aria-pressed', 'true');
    $('btn-filter-dual').classList.remove('is-active');
    $('btn-filter-dual').setAttribute('aria-pressed', 'false');
    renderLiveMapLayers();
  });

  $('btn-filter-dual').addEventListener('click', () => {
    state.filterMode = 'dual';
    $('btn-filter-dual').classList.add('is-active');
    $('btn-filter-dual').setAttribute('aria-pressed', 'true');
    $('btn-filter-all').classList.remove('is-active');
    $('btn-filter-all').setAttribute('aria-pressed', 'false');
    renderLiveMapLayers();
  });

  $('btn-inspect-dhanbad').addEventListener('click', () => {
    selectCluster(activeCity().cluster, true);
  });

  for (const btn of document.querySelectorAll('.city-btn')) {
    btn.addEventListener('click', () => switchCity(btn.dataset.city));
  }

  const crForm = $('custom-route-form');
  if (crForm) crForm.addEventListener('submit', runCustomRoute);
  const crReset = $('btn-reset-custom-route');
  if (crReset) {
    crReset.addEventListener('click', () => {
      state.customRoute = null;
      if ($('route-input-start')) $('route-input-start').value = '';
      if ($('route-input-end')) $('route-input-end').value = '';
      setCustomRouteUi('', 'is-cached', '', false);
      recomputeGeometry();
      renderDetourPanels();
      renderBrief();
      renderDetourMapLayers();
      fitDetourBounds();
    });
  }

  $('btn-india-view').addEventListener('click', () => {
    state.zoomedCluster = false;
    $('btn-india-view').hidden = true;
    if (state.liveMap) state.liveMap.flyTo([22.8, 82.0], 5, { duration: 0.7 });
    renderLiveMapLayers();
  });

  $('btn-live-alert').addEventListener('click', () => switchScreen('brief', true));
  $('btn-det-alert').addEventListener('click', () => switchScreen('brief', true));
  $('btn-go-brief-from-live').addEventListener('click', () => switchScreen('brief', false));
  $('btn-go-brief').addEventListener('click', () => switchScreen('brief', false));
  $('btn-refresh-live').addEventListener('click', refreshLive);

  // Short-first expandable panels & accordions
  [
    'btn-toggle-live-wind',
    'btn-toggle-live-aqi',
    'btn-toggle-live-conf',
    'btn-toggle-live-ndma',
    'btn-toggle-det-conf',
    'btn-toggle-det-aqi',
    'btn-toggle-det-insat',
    'btn-toggle-brief-route',
    'btn-toggle-backtest',
    'btn-toggle-limits',
  ].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('click', () => toggleControlled(id));
  });

  // Transcript toggle (hidden by default)
  $('btn-toggle-transcript').addEventListener('click', () => {
    const btn = $('btn-toggle-transcript');
    const tr = $('voice-transcript');
    const nextOpen = btn.getAttribute('aria-expanded') !== 'true';
    btn.setAttribute('aria-expanded', String(nextOpen));
    btn.textContent = nextOpen ? 'Hide transcript' : 'Show transcript';
    tr.hidden = !nextOpen;
  });

  // Data Sources drawer
  $('btn-open-sources').addEventListener('click', openSourcesDrawer);
  $('btn-close-sources').addEventListener('click', closeSourcesDrawer);
  $('sources-backdrop').addEventListener('click', closeSourcesDrawer);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('sources-drawer').hidden) closeSourcesDrawer();
      closeTimePopover();
    }
  });

  $('wind-dir-slider').addEventListener('input', (e) => {
    state.windFromDeg = Number(e.target.value) || 0;
    recomputeGeometry();
    renderLivePanels();
    renderDetourPanels();
    renderBrief();
    renderLiveMapLayers();
    renderDetourMapLayers();
  });

  const liveExpList = $('live-receptor-list');
  if (liveExpList) liveExpList.addEventListener('scroll', updateExposureScrollCue);

  $('btn-reset-wind').addEventListener('click', () => {
    const city = activeCity();
    state.windFromDeg = city.wind.fromDeg;
    state.windSpeedKmh = city.wind.speedKmh;
    state.windGustsKmh = Number.isFinite(city.wind.gustsKmh) ? city.wind.gustsKmh : null;
    state.windGustsStatus = Number.isFinite(city.wind.gustsKmh) ? 'CACHED' : 'UNAVAILABLE';
    state.windStatus = 'CACHED';
    state.windTime = city.wind.time;
    state.windClusterId = city.clusterId;
    $('wind-dir-slider').value = String(Math.round(city.wind.fromDeg));
    state.liveSourcesCount = [state.windStatus, state.modelAqiStatus, state.cpcbStatus]
      .filter((st) => st === 'LIVE').length;
    recomputeGeometry();
    renderTopBar();
    renderLivePanels();
    renderDetourPanels();
    renderBrief();
    renderLiveMapLayers();
    renderDetourMapLayers();
  });

  $('voice-lang').addEventListener('change', updateVoiceTranscript);

  function refreshVoiceCache() {
    if ('speechSynthesis' in window) {
      const list = window.speechSynthesis.getVoices();
      if (list && list.length) state.cachedVoices = list;
    }
  }
  if ('speechSynthesis' in window) {
    refreshVoiceCache();
    window.speechSynthesis.addEventListener('voiceschanged', refreshVoiceCache);
  }

  function stopAllVoicePlayback() {
    state.voicePlaySeq++;
    const audioEl = $('voice-audio');
    if (audioEl) {
      audioEl.onended = null;
      audioEl.onerror = null;
      audioEl.pause();
      try { audioEl.currentTime = 0; } catch (_) {}
    }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  }

  function playBrowserSpeechFallback(lang, text, statusEl, reasonPrefix, seq) {
    if (seq !== state.voicePlaySeq) return;
    if (!('speechSynthesis' in window)) {
      statusEl.classList.add('is-warn');
      statusEl.textContent = (reasonPrefix ? reasonPrefix + ' ' : '') + 'Browser speechSynthesis unavailable — transcript shown above.';
      return;
    }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = 0.94;
    const voices = state.cachedVoices.length ? state.cachedVoices : window.speechSynthesis.getVoices();
    const langLower = lang.toLowerCase();
    const prefix = langLower.slice(0, 2);
    const match =
      voices.find((v) => v.lang && v.lang.toLowerCase() === langLower) ||
      voices.find((v) => v.lang && (v.lang.toLowerCase().startsWith(prefix + '-') || v.lang.toLowerCase() === prefix));
    const fallbackVoice = voices.find((v) => v.default) || voices[0] || null;

    if (match) {
      u.voice = match;
      statusEl.classList.remove('is-warn');
      statusEl.textContent = (reasonPrefix ? reasonPrefix + ' ' : '') + 'Browser fallback speaking with ' + match.name + ' (' + match.lang + ').';
      u.onend = () => {
        if (seq !== state.voicePlaySeq) return;
        statusEl.classList.remove('is-warn');
        statusEl.textContent = 'Finished browser fallback playback (' + match.lang + ').';
      };
    } else {
      const fbLabel = fallbackVoice ? fallbackVoice.name + ' (' + fallbackVoice.lang + ')' : 'browser default voice';
      statusEl.classList.add('is-warn');
      statusEl.textContent = (reasonPrefix ? reasonPrefix + ' ' : '') + 'No ' + lang + ' voice installed — using fallback ' + fbLabel + '. Read transcript above.';
      u.onend = () => {
        if (seq !== state.voicePlaySeq) return;
        statusEl.classList.add('is-warn');
        statusEl.textContent = 'Fallback playback ended (' + (fallbackVoice ? fallbackVoice.lang : 'default') + ') — no ' + lang + ' voice installed on this device.';
      };
    }
    u.onerror = () => {
      if (seq !== state.voicePlaySeq) return;
      statusEl.classList.add('is-warn');
      statusEl.textContent = 'Voice unavailable on this OS for ' + lang + ' — transcript shown above.';
    };
    window.speechSynthesis.speak(u);
  }

  $('btn-voice-play').addEventListener('click', () => {
    const lang = $('voice-lang').value;
    const text = buildVoiceTranscript(lang);
    const statusEl = $('voice-status');
    const audioEl = $('voice-audio');
    $('voice-transcript').textContent = text;
    stopAllVoicePlayback();
    const seq = state.voicePlaySeq;

    const city = activeCity();
    const isTop = isTopClusterSelected();
    const isDefaultWind = PE.isDefaultWindBaseline(isTop, state.windFromDeg, state.windSpeedKmh, city.wind.fromDeg, city.wind.speedKmh);
    const clipPath = PE.resolveVoiceClipPath(state.cityKey, isDefaultWind, lang);

    if (clipPath && audioEl) {
      statusEl.classList.remove('is-warn');
      statusEl.textContent = 'Playing pre-recorded neural clip (' + lang + ' · Edge Neural TTS — Dhanbad default cone).';
      audioEl.src = clipPath;
      audioEl.onended = () => {
        if (seq !== state.voicePlaySeq) return;
        statusEl.classList.remove('is-warn');
        statusEl.textContent = 'Finished neural clip (' + lang + ' · Dhanbad default cone).';
      };
      audioEl.onerror = () => {
        if (seq !== state.voicePlaySeq) return;
        playBrowserSpeechFallback(lang, text, statusEl, 'Neural clip unavailable;', seq);
      };
      const playPromise = audioEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          if (seq !== state.voicePlaySeq) return;
          playBrowserSpeechFallback(lang, text, statusEl, 'Audio playback blocked;', seq);
        });
      }
      return;
    }

    const customNote = state.cityKey !== 'dhanbad'
      ? 'Custom city (' + city.shortName + '):'
      : 'Custom wind/cluster:';
    playBrowserSpeechFallback(lang, text, statusEl, customNote, seq);
  });

  $('btn-voice-stop').addEventListener('click', () => {
    stopAllVoicePlayback();
    const statusEl = $('voice-status');
    statusEl.classList.remove('is-warn');
    statusEl.textContent = 'Playback stopped.';
  });

  $('btn-print-brief').addEventListener('click', () => window.print());

  // Boot
  const bootShell = document.querySelector('.app-shell');
  if (bootShell) bootShell.dataset.screen = state.screen;
  recomputeGeometry();
  initLeafletMaps();
  renderTopBar();
  renderLivePanels();
  renderDetourPanels();
  renderBrief();
  renderLiveMapLayers();
  renderDetourMapLayers();
})();