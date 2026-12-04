/* OncoTrace - UI. All data stays in the browser (localStorage). */
(function () {
  'use strict';
  const X = window.OTExtractor, RF = window.OTRedFlags, TL = window.OTTimeline, B = window.OTBand;
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = iso => iso ? iso.split('-').reverse().join('/') : '—';
  const KEY = 'oncotrace.v1';

  let state = load();
  let proposal = null;

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.plan) {
        if (!s.band) s.band = { lastAck: 0, deviceId: null, acks: {} };
        if (!s.band.acks) s.band.acks = {};
        return s;
      }
    } catch (e) { /* ignore */ }
    return { plan: JSON.parse(JSON.stringify(window.OTDemo.plan)), entries: [], seq: 0, band: { lastAck: 0, deviceId: null, acks: {} } };
  }
  function save() { localStorage.setItem(KEY, JSON.stringify(state)); }

  // ---------- tabs ----------
  document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === b));
    document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + b.dataset.tab));
    render();
  }));

  // ---------- patient: analyze ----------
  $('#noteDate').value = X.isoDay(new Date());

  $('#analyze').addEventListener('click', async () => {
    const text = $('#note').value.trim();
    if (!text) return;
    const date = $('#noteDate').value || X.isoDay(new Date());
    const key = sessionStorage.getItem('oncotrace.key');
    $('#analyze').disabled = true;
    try {
      if (key && window.OTLLM) {
        try { proposal = await window.OTLLM.extractWithLLM(text, date, key, sessionStorage.getItem('oncotrace.model')); }
        catch (e) { proposal = X.extract(text, date); proposal.note = 'LLM indisponible (' + e.message + ') — extraction locale utilisée.'; }
      } else proposal = X.extract(text, date);
    } finally { $('#analyze').disabled = false; }
    if (pendingMark) proposal.sensor = pendingMark;
    renderProposal();
  });

  function renderProposal() {
    const box = $('#proposal');
    if (!proposal) { box.classList.add('hidden'); return; }
    const p = proposal;
    const rf = RF.check(p);
    const sevOpts = ['<option value="">Non précisée</option>'].concat(X.SEVERITY.slice().reverse().map(s => `<option value="${s.level}" ${p.severity.level === s.level ? 'selected' : ''}>${s.label}</option>`)).join('');
    box.innerHTML = `
      <div class="row between"><h2>Vérifiez avant d’enregistrer</h2><span class="tag ${p.source === 'llm' ? 'part' : 'ok'}">extraction ${p.source === 'llm' ? 'LLM' : 'locale'}</span></div>
      ${p.note ? `<p class="hint">${esc(p.note)}</p>` : ''}
      <blockquote>« ${esc(p.text)} »</blockquote>
      <div class="grid">
        <div><h3>Symptômes</h3>${X.SYMPTOMS.map(s => `<label class="chk"><input type="checkbox" data-sym="${s.id}" ${p.symptoms.some(x => x.id === s.id) ? 'checked' : ''}> ${s.label}</label>`).join('')}</div>
        <div>
          <h3>Depuis quand ?</h3>
          <input type="date" id="pOnset" value="${p.onset.date || ''}"> <span class="hint">${p.onset.date ? '(' + esc(p.onset.how) + ')' : 'non précisé — laissez vide si vous ne savez pas'}</span>
          <h3>Intensité (votre ressenti)</h3><select id="pSev">${sevOpts}</select>
          <h3>Température mesurée (°C)</h3><input type="number" step="0.1" id="pTemp" value="${p.temperature ?? ''}" placeholder="—">
          <h3>Médicaments pris</h3>
          <input type="text" id="pMeds" value="${esc(p.medications.map(m => m.name + (m.time ? ' @' + m.time : '')).join(', '))}" placeholder="ex. ondansetron @14:00">
          <p class="hint">On note ce que vous avez pris. OncoTrace ne conseille aucun médicament.</p>
        </div>
      </div>
      <div id="pAlert"></div>
      ${p.missing.length ? `<p class="missing">À préciser si possible : ${p.missing.map(esc).join(' · ')}</p>` : ''}
      <div class="row"><button id="confirm" class="primary">Confirmer et enregistrer</button><button id="cancel" class="ghost">Annuler</button></div>`;
    box.classList.remove('hidden');
    const sync = () => { readForm(); $('#pAlert').innerHTML = alertHtml(RF.check(proposal)); };
    box.querySelectorAll('input,select').forEach(i => i.addEventListener('change', sync));
    $('#pAlert').innerHTML = alertHtml(rf);
    $('#confirm').addEventListener('click', confirmEntry);
    $('#cancel').addEventListener('click', () => { proposal = null; renderProposal(); });
  }

  function readForm() {
    const p = proposal;
    p.symptoms = X.SYMPTOMS.filter(s => document.querySelector(`[data-sym="${s.id}"]`).checked).map(s => ({ id: s.id, label: s.label }));
    const od = $('#pOnset').value; p.onset = od ? { date: od, how: p.onset.date === od ? p.onset.how : 'saisi par le patient' } : { date: null, how: 'non précisée' };
    const sv = Number($('#pSev').value); const s = X.SEVERITY.find(x => x.level === sv);
    p.severity = s ? { level: s.level, label: s.label } : { level: null, label: 'Non précisée' };
    const t = parseFloat($('#pTemp').value); p.temperature = isNaN(t) ? null : t;
    p.medications = $('#pMeds').value.split(',').map(x => x.trim()).filter(Boolean).map(x => { const [name, time] = x.split('@').map(y => y.trim()); return { name, time: time || null }; });
  }

  function alertHtml(rf) {
    if (!rf.triggered) return `<p class="hint">Aucune règle d’alerte déclenchée (règles v${rf.version}). Cela ne veut pas dire que tout va bien : en cas de doute, appelez votre service.</p>`;
    return `<div class="alert"><b>⚠ ${esc(rf.message)}</b><br><small>${esc(state.plan.contact || '')}</small>
      <ul>${rf.hits.map(h => `<li>${esc(h.reason)} <small>[${h.id}] ${esc(h.source)}</small></li>`).join('')}</ul></div>`;
  }

  function confirmEntry() {
    readForm();
    addEntry(proposal);
    if (proposal.sensor) clearMark();
    proposal = null; $('#note').value = '';
    renderProposal(); render();
  }

  function addEntry(p) {
    state.seq += 1;
    const e = { id: 'E' + state.seq, entryDate: p.entryDate, text: p.text, source: p.source, symptoms: p.symptoms, onset: p.onset, severity: p.severity, temperature: p.temperature, medications: p.medications, confirmedByPatient: true };
    if (p.at) e.at = p.at;
    if (p.sensor) e.sensor = p.sensor;
    if (p.band) e.band = p.band;
    if (p.toDetail) e.toDetail = true;
    e.redflags = RF.check(e);
    state.entries.push(e); save();
    return e;
  }

  // ---------- journal ----------
  function renderJournal() {
    const list = [...state.entries].sort((a, b) => b.entryDate.localeCompare(a.entryDate) || b.id.localeCompare(a.id));
    $('#journal').innerHTML = list.length ? list.map(e => {
      const c = TL.cycleDay(state.plan, e.entryDate);
      return `<li class="${e.redflags.triggered ? 'flag' : ''}">
        <div class="row between"><b>${fmt(e.entryDate)} ${c ? `<span class="tag">${c.label}</span>` : ''}</b><small>#${e.id} · ${e.source}${e.at ? ' · ' + hhmmss(e.at) : ''}</small></div>
        <div class="quote">« ${esc(e.text)} »</div>
        <div>${e.symptoms.map(s => `<span class="chip">${esc(s.label)}</span>`).join('')}
             ${e.medications.map(m => `<span class="chip med">💊 ${esc(m.name)}${m.time ? ' ' + esc(m.time) : ''}</span>`).join('')}
             ${e.temperature !== null ? `<span class="chip">${e.temperature} °C</span>` : ''}
             <span class="chip light">intensité : ${esc(e.severity.label)}</span>
             <span class="chip light">début : ${e.onset.date ? fmt(e.onset.date) : 'inconnu'}</span>
             ${e.sensor ? `<span class="chip hr">♥ ${e.sensor.hr ?? '--'} bpm à ${hhmm(e.sensor.at)} · ${esc(e.sensor.device)}</span>` : ''}
             ${e.band ? `<span class="chip band">⌚ ${esc(e.band.typeLabel || 'appui')} · n°${e.band.seq}${e.band.unsync ? ' · heure à resynchroniser' : ''}</span>` : ''}
             ${e.toDetail ? '<span class="chip warn">à détailler</span>' : ''}
             ${e.redflags.triggered ? '<span class="chip red">alerte affichée</span>' : ''}</div></li>`;
    }).join('') : '<p class="hint">Aucune entrée pour l’instant.</p>';
  }

  $('#loadDemo').addEventListener('click', () => {
    const band = state.band;
    state = { plan: JSON.parse(JSON.stringify(window.OTDemo.plan)), entries: [], seq: 0, band: band || { lastAck: 0 } };
    window.OTDemo.notes.forEach(n => addEntry(X.extract(n.text, n.date)));
    bandLast = null;
    $('#noteDate').value = '2026-11-30';
    render();
  });
  $('#reset').addEventListener('click', () => {
    if (confirm('Effacer toutes les entrées ?')) {
      state.entries = [];
      state.seq = 0;
      bandLast = null;
      save();
      render();
    }
  });

  // ---------- doctor summary ----------
  function src(id) { return `<a href="#" class="src" data-id="${id}">#${id}</a>`; }

  function renderSummary() {
    const s = TL.summarize(state.plan, state.entries);
    const p = window.OTDemo.patient;
    $('#summary').innerHTML = `
      <div class="row between"><h2>Résumé pour la consultation</h2><button class="ghost" onclick="window.print()">Imprimer</button></div>
      <p class="hint">${esc(p.alias)} · ${esc(state.plan.protocol)} · cycles : ${state.plan.cycles.map(c => fmt(c.start)).join(', ')}<br>
      Généré à partir de <b>${s.generatedFrom}</b> entrées <b>confirmées par le patient</b>. Aucune interprétation : chaque ligne renvoie à la note d’origine.</p>
      ${s.alerts.length ? `<h3>Alertes affichées au patient</h3><ul class="alerts">${s.alerts.map(a => `<li>${fmt(a.date)} — ${esc(a.reason)} <small>[${a.rule}]</small> ${src(a.entryId)}</li>`).join('')}</ul>` : ''}
      ${s.marks.length ? `<h3>Signalements au bracelet (fréquence cardiaque au moment du signalement — contexte, non interprété)</h3>
        <table><tr><th>Moment</th><th>FC (médiane 30 s)</th><th>Capteur</th><th>Ce que le patient a décrit</th></tr>
        ${s.marks.map(m => `<tr><td>${fmt(m.date)} ${hhmm(m.at)}${m.cycle ? ' (' + m.cycle.label + ')' : ''}</td><td>${m.hr ?? '—'} bpm</td><td>${esc(m.device)}${m.simulated ? ' <span class="tag sim">simulé</span>' : ''}</td><td>${m.symptoms.length ? m.symptoms.map(esc).join(', ') : '<span class="missing">à détailler</span>'} ${src(m.entryId)}</td></tr>`).join('')}</table>` : ''}
      ${s.band.length ? `<h3>Appuis sur le bracelet (faits bruts, sans interprétation)</h3>
        <table><tr><th>Moment</th><th>Appareil</th><th>N°</th><th>Horodatage</th><th>Source</th></tr>
        ${s.band.map(b => `<tr><td>${fmt(b.date)} ${b.at ? hhmmss(b.at) : '—'}${b.cycle ? ' (' + b.cycle.label + ')' : ''}</td><td>${esc(b.device)}</td><td>${b.seq}</td><td>${b.unsync ? '<span class="missing">à resynchroniser</span>' : 'synchronisé'}</td><td>${src(b.entryId)}</td></tr>`).join('')}</table>` : ''}
      <h3>Symptômes rapportés</h3>
      ${s.symptoms.length ? `<table><tr><th>Symptôme</th><th>Début</th><th>Évolution (intensité rapportée)</th><th>Tendance</th></tr>
        ${s.symptoms.map(g => `<tr><td><b>${esc(g.label)}</b></td>
          <td>${g.onsetKnown ? fmt(g.firstOnset) + (g.onsetCycle ? ` <span class="tag">${g.onsetCycle.label}</span>` : '') : '<span class="missing">date inconnue</span>'}</td>
          <td>${g.points.map(pt => `${fmt(pt.date)}${pt.cycle ? ' (' + pt.cycle.label + ')' : ''} : ${esc(pt.severity.label)}${pt.temperature !== null ? ' · ' + pt.temperature + ' °C' : ''} ${src(pt.entryId)}`).join('<br>')}</td>
          <td>${g.trend}</td></tr>`).join('')}</table>` : '<p class="hint">Aucun symptôme.</p>'}
      <h3>Médicaments pris (déclarés par le patient)</h3>
      ${s.meds.length ? `<ul>${s.meds.map(m => `<li>${fmt(m.date)}${m.cycle ? ' (' + m.cycle.label + ')' : ''}${m.time ? ' à ' + esc(m.time) : ''} — ${esc(m.name)} ${src(m.entryId)}</li>`).join('')}</ul>` : '<p class="hint">Aucun.</p>'}
      <h3>Données manquantes</h3>
      ${s.gaps.length ? `<ul>${s.gaps.map(g => `<li class="missing">${esc(g.what)} ${src(g.entryId)}</li>`).join('')}</ul>` : '<p class="hint">Aucune.</p>'}
      <p class="foot">Outil d’aide au récit du patient. Ne constitue ni un diagnostic ni une évaluation clinique. Règles d’alerte v${RF.RULES_VERSION}.</p>`;
  }

  document.addEventListener('click', ev => {
    const a = ev.target.closest('.src');
    const pop = $('#srcPop');
    if (!a) { pop.classList.add('hidden'); return; }
    ev.preventDefault();
    const e = state.entries.find(x => x.id === a.dataset.id);
    if (!e) return;
    pop.innerHTML = `<b>Note #${e.id} — ${fmt(e.entryDate)}</b><br>« ${esc(e.text)} »<br><small>Confirmée par le patient · extraction ${e.source}</small>`;
    const r = a.getBoundingClientRect();
    pop.style.left = Math.min(r.left + window.scrollX, window.innerWidth - 340) + 'px';
    pop.style.top = (r.bottom + window.scrollY + 6) + 'px';
    pop.classList.remove('hidden');
  });

  // ---------- plan ----------
  function renderPlan() {
    $('#protocol').value = state.plan.protocol || '';
    $('#contact').value = state.plan.contact || '';
    $('#cycles').innerHTML = state.plan.cycles.map((c, i) => `<li>Cycle ${i + 1} — J1 : ${fmt(c.start)} <button class="ghost small" data-del="${i}">retirer</button></li>`).join('');
    $('#cycles').querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { state.plan.cycles.splice(Number(b.dataset.del), 1); save(); render(); }));
  }
  $('#protocol').addEventListener('change', e => { state.plan.protocol = e.target.value; save(); });
  $('#contact').addEventListener('change', e => { state.plan.contact = e.target.value; save(); });
  $('#addCycle').addEventListener('click', () => { const v = $('#newCycle').value; if (v) { state.plan.cycles.push({ start: v }); state.plan.cycles.sort((a, b) => a.start.localeCompare(b.start)); save(); render(); } });
  $('#apiKey').value = sessionStorage.getItem('oncotrace.key') || '';
  $('#saveKey').addEventListener('click', () => {
    const k = $('#apiKey').value.trim();
    if (k) sessionStorage.setItem('oncotrace.key', k); else sessionStorage.removeItem('oncotrace.key');
    sessionStorage.setItem('oncotrace.model', $('#model').value.trim());
    alert(k ? 'Extraction LLM activée pour cet onglet.' : 'Extraction locale uniquement.');
  });

  // ---------- voice (Web Speech API, if available) ----------
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { $('#mic').disabled = true; $('#mic').title = 'Dictée non disponible dans ce navigateur'; }
  $('#mic').addEventListener('click', () => {
    if (!SR) return;
    const r = new SR(); r.lang = $('#micLang').value; r.interimResults = false;
    $('#mic').textContent = '… écoute';
    r.onresult = ev => { $('#note').value = ($('#note').value + ' ' + ev.results[0][0].transcript).trim(); };
    r.onend = () => { $('#mic').textContent = '🎤 Dicter'; };
    r.start();
  });

  // ---------- live wearable (Fitbit Air "Share heart rate" = standard BLE HR service) ----------
  const S = window.OTSensor;
  const buf = S.createBuffer(5 * 60 * 1000);
  let live = null; // { source, device }
  let pendingMark = null;

  const sensor = S.createSensor(r => {
    buf.push(r.t, r.bpm);
    live = { source: r.source, device: r.device };
    $('#sBpm').textContent = r.bpm;
    drawChart();
  }, st => {
    const el = $('#sStatus');
    if (st.state === 'live') { el.textContent = (st.source === 'sim' ? 'simulé' : 'en direct') + ' · ' + st.name; el.className = 'tag ' + (st.source === 'sim' ? 'sim' : 'ok'); }
    else if (st.state === 'connecting') { el.textContent = 'connexion…'; el.className = 'tag part'; }
    else { el.textContent = 'déconnecté'; el.className = 'tag'; live = null; }
  });

  $('#sConnect').addEventListener('click', async () => {
    try { await sensor.connectBluetooth(); }
    catch (e) { if (e.name !== 'NotFoundError') alert('Connexion impossible : ' + e.message); }
  });
  $('#sSim').addEventListener('click', () => sensor.startSimulation());
  $('#sStop').addEventListener('click', () => sensor.stop());

  function drawChart() {
    const c = $('#sChart'), g = c.getContext('2d'), pts = buf.points();
    const W = c.width, H = c.height;
    g.clearRect(0, 0, W, H);
    if (pts.length < 2) return;
    const t1 = pts[pts.length - 1].t, t0 = t1 - 5 * 60 * 1000;
    const lo = 40, hi = 160;
    g.strokeStyle = '#e3e6eb'; g.lineWidth = 1;
    [60, 100, 140].forEach(v => { const y = H - (v - lo) / (hi - lo) * H; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); g.fillStyle = '#9aa3b0'; g.font = '10px sans-serif'; g.fillText(v, 2, y - 2); });
    g.strokeStyle = live && live.source === 'sim' ? '#2f4aa0' : '#b42318'; g.lineWidth = 2; g.beginPath();
    pts.forEach((p, i) => { const x = (p.t - t0) / (t1 - t0) * W, y = H - (p.bpm - lo) / (hi - lo) * H; i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.stroke();
    if (pendingMark && pendingMark.at >= t0) { const x = (pendingMark.at - t0) / (t1 - t0) * W; g.strokeStyle = '#0f6e6e'; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); g.setLineDash([]); }
  }

  $('#markNow').addEventListener('click', () => {
    const now = Date.now();
    pendingMark = {
      at: now,
      hr: live ? buf.median(now, 30000) : null,
      device: live ? live.device : 'aucun capteur connecté',
      simulated: !!(live && live.source === 'sim')
    };
    $('#noteDate').value = X.isoDay(new Date(now));
    $('#markBox').innerHTML = `<div class="mark">● Signalé à <b>${hhmm(now)}</b> · FC <b>${pendingMark.hr ?? '—'}</b> bpm (${esc(pendingMark.device)}).
      Décrivez-le ci-dessous puis « Analyser » — ou <button id="saveMark" class="ghost small">enregistrer à détailler plus tard</button> <button id="dropMark" class="ghost small">annuler</button></div>`;
    $('#markBox').classList.remove('hidden');
    $('#saveMark').addEventListener('click', () => {
      addEntry({ entryDate: X.isoDay(new Date(now)), text: '(signalement au bracelet, sans détail)', source: 'bracelet', symptoms: [], onset: { date: X.isoDay(new Date(now)), how: 'marqué au bracelet' }, severity: { level: null, label: 'Non précisée' }, temperature: null, medications: [], sensor: pendingMark, toDetail: true });
      clearMark(); render();
    });
    $('#dropMark').addEventListener('click', clearMark);
    $('#note').focus();
    drawChart();
  });

  function clearMark() { pendingMark = null; $('#markBox').classList.add('hidden'); $('#markBox').innerHTML = ''; }
  function hhmm(t) { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
  function hhmmss(t) { const d = new Date(t); return hhmm(t) + ':' + String(d.getSeconds()).padStart(2, '0'); }

  // ---------- OncoTrace button band (custom BLE service) ----------
  let bandLink = null;
  let bandMode = null;
  let bandLast = null;
  let bandReceiver = B.createReceiver({ lastAck: (state.band && state.band.lastAck) || 0 });

  function bandState() {
    if (!state.band) state.band = { lastAck: 0, deviceId: null, acks: {} };
    if (!state.band.acks) state.band.acks = {};
    return state.band;
  }

  function saveBandAck() {
    const s = bandState();
    s.lastAck = bandReceiver.ack;
    if (s.deviceId) s.acks[s.deviceId] = bandReceiver.ack;
    save();
  }

  function sendBandAck(seq) {
    if (!bandLink || !seq) return;
    try {
      const p = bandLink.ack(seq);
      if (p && typeof p.catch === 'function') p.catch(e => console.warn('Ack bracelet :', e.message));
    } catch (e) { console.warn('Ack bracelet :', e.message); }
  }

  function setBandStatus(st) {
    const tag = $('#bStatus');
    const meta = $('#bMeta');

    if (st.state === 'connected') {
      tag.textContent = st.simulated ? 'simulé' : 'connecté';
      tag.className = 'tag ' + (st.simulated ? 'sim' : 'ok');
      const bits = [st.name || 'OncoTrace Band'];
      if (st.battery != null) bits.push('batterie ' + st.battery + ' %');
      if (st.queueDepth != null) bits.push(st.queueDepth + ' en attente');
      bits.push(st.synced ? 'heure synchronisée' : 'heure non synchronisée');
      if (st.lowBatt) bits.push('batterie faible');
      meta.textContent = bits.join(' · ');
    } else if (st.state === 'connecting') {
      tag.textContent = 'connexion…';
      tag.className = 'tag part';
      meta.textContent = st.name || 'Recherche du bracelet…';
    } else {
      tag.textContent = 'déconnecté';
      tag.className = 'tag';
      meta.textContent = 'Aucun bracelet connecté. Le simulateur utilise le même protocole.';
    }

    if (st.id) {
      const s = bandState();
      if (s.deviceId !== st.id) {
        s.deviceId = st.id;
        bandReceiver.reset(s.acks[st.id] || 0);
        bandLast = null;
        save();
      }

      // The band keeps unacknowledged events in flash. If the app storage was
      // cleared, the missing sequence numbers were acknowledged earlier and no
      // longer exist on the band: resume from the oldest event still queued
      // instead of waiting forever for a gap that cannot be filled.
      if (st.state === 'connected' && st.lastSeq != null && st.queueDepth != null) {
        if (st.lastSeq < bandReceiver.ack) {
          // Flash was erased / board reflashed: sequence numbers restarted.
          bandReceiver.reset(0);
          saveBandAck();
        } else {
          const baseline = Math.max(0, st.lastSeq - st.queueDepth);
          if (baseline > bandReceiver.ack) {
            bandReceiver.reset(baseline);
            saveBandAck();
          }
        }
      }
    }
    renderBandLast();
  }

  function bandEventTime(ev) {
    const now = Date.now();
    const t = ev.t * 1000;
    const plausible = !ev.unsync && t >= Date.UTC(2020, 0, 1) && t <= now + 86400000;
    return { at: plausible ? t : now, unsync: ev.unsync || !plausible };
  }

  function handleBandEvent(ev) {
    const before = bandReceiver.ack;
    const result = bandReceiver.receive(ev);
    const when = bandEventTime(ev);
    const linkName = (bandLink && bandLink.name) || 'OncoTrace Band';

    if (result.stored && ev.type === B.EVENTS.PRESS) {
      bandLast = { at: when.at, seq: ev.seq, unsync: when.unsync, name: linkName };
      addEntry({
        entryDate: X.isoDay(new Date(when.at)),
        at: when.at,
        text: '(appui sur le bracelet, sans détail)',
        source: 'bracelet',
        symptoms: [],
        onset: { date: X.isoDay(new Date(when.at)), how: 'appui sur le bracelet' },
        severity: { level: null, label: 'Non précisée' },
        temperature: null,
        medications: [],
        toDetail: true,
        band: {
          device: linkName,
          seq: ev.seq,
          type: ev.type,
          typeLabel: ev.typeLabel,
          t: ev.t,
          unsync: when.unsync,
          replayed: ev.replayed,
          lowBatt: ev.lowBatt
        }
      });
      render();
    }

    if (result.ack > 0) {
      sendBandAck(result.ack);
      if (result.ack > before) saveBandAck();
    }
    renderBandLast();
  }

  function renderBandLast() {
    const last = bandLast || (() => {
      const entries = state.entries.filter(e => e.band).sort((a, b) => (b.at || 0) - (a.at || 0));
      return entries[0] ? { at: entries[0].at, seq: entries[0].band.seq, unsync: entries[0].band.unsync, name: entries[0].band.device } : null;
    })();
    const value = $('#bLast');
    const detail = $('#bDetail');
    if (!last) {
      value.textContent = '—';
      detail.textContent = 'Aucun appui reçu pour l’instant.';
      return;
    }
    value.textContent = hhmmss(last.at);
    detail.textContent = `appui n°${last.seq} · ${last.unsync ? 'heure à resynchroniser' : 'horodaté par le bracelet'} · ${last.name}`;
  }

  async function connectBand() {
    if (!B) return;
    if (bandLink) { try { bandLink.disconnect(); } catch (e) { /* ignore */ } }
    bandMode = 'ble';
    bandLink = B.createLink({ onEvent: handleBandEvent, onStatus: setBandStatus, onError: e => console.warn('Bracelet :', e.message) });
    try {
      await bandLink.connect();
    } catch (e) {
      bandLink = null;
      bandMode = null;
      setBandStatus({ state: 'disconnected' });
      if (e.name !== 'NotFoundError') alert('Connexion bracelet impossible : ' + e.message);
    }
  }

  function simulateBandPress() {
    if (!B) return;
    if (bandMode !== 'sim' || !bandLink) {
      if (bandLink) { try { bandLink.disconnect(); } catch (e) { /* ignore */ } }
      bandMode = 'sim';
      const startSeq = (bandState().acks['sim-band'] || 0) + 1;
      bandLink = B.createSimulator({ onEvent: handleBandEvent, onStatus: setBandStatus, startSeq });
      bandLink.connect();
    }
    bandLink.press();
  }

  function stopBand() {
    if (bandLink) { try { bandLink.disconnect(); } catch (e) { /* ignore */ } }
    bandLink = null;
    bandMode = null;
    setBandStatus({ state: 'disconnected' });
  }

  $('#bConnect').addEventListener('click', connectBand);
  $('#bSim').addEventListener('click', simulateBandPress);
  $('#bStop').addEventListener('click', stopBand);
  if (!navigator.bluetooth) {
    $('#bConnect').disabled = true;
    $('#bConnect').title = 'Web Bluetooth indisponible : utilisez Chrome/Edge sur localhost ou https';
  }

  function render() { renderJournal(); renderSummary(); renderPlan(); renderBandLast(); }
  render();
})();
