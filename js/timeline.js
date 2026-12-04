/*
 * OncoTrace - links entries to the PRESCRIBED treatment plan (entered by the care team)
 * and builds the doctor summary. Every line keeps the id of the patient entry it comes from.
 */
(function (root) {
  'use strict';

  function dayDiff(a, b) { // b - a in days, ISO dates
    const [y1, m1, d1] = a.split('-').map(Number);
    const [y2, m2, d2] = b.split('-').map(Number);
    return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
  }

  /** "C2 J3" = day 3 of cycle 2 (J1 = day of the session). Null if before the first cycle or no date. */
  function cycleDay(plan, iso) {
    if (!iso || !plan || !plan.cycles || !plan.cycles.length) return null;
    const sorted = [...plan.cycles].sort((a, b) => a.start.localeCompare(b.start));
    let current = null;
    sorted.forEach((c, i) => { if (c.start <= iso) current = { n: i + 1, start: c.start }; });
    if (!current) return null;
    return { cycle: current.n, day: dayDiff(current.start, iso) + 1, label: 'C' + current.n + ' J' + (dayDiff(current.start, iso) + 1) };
  }

  /**
   * entries: confirmed entries [{id, entryDate, text, symptoms, severity, onset, medications, temperature, redflags}]
   * returns summary grouped by symptom, with source entry ids.
   */
  function summarize(plan, entries) {
    const bySymptom = {};
    const meds = [];
    const alerts = [];
    const gaps = [];
    const marks = [];
    const band = [];
    const sorted = [...entries].sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.id.localeCompare(b.id));

    sorted.forEach(e => {
      e.symptoms.forEach(s => {
        if (!bySymptom[s.id]) bySymptom[s.id] = { id: s.id, label: s.label, firstOnset: null, onsetKnown: false, points: [] };
        const g = bySymptom[s.id];
        const onset = e.onset && e.onset.date;
        if (onset && (!g.firstOnset || onset < g.firstOnset)) { g.firstOnset = onset; g.onsetKnown = true; }
        g.points.push({ entryId: e.id, date: e.entryDate, cycle: cycleDay(plan, e.entryDate), severity: e.severity, temperature: s.id === 'fever' ? e.temperature : null });
      });
      e.medications.forEach(m => meds.push({ entryId: e.id, date: e.entryDate, time: m.time, name: m.name, cycle: cycleDay(plan, e.entryDate) }));
      if (e.redflags && e.redflags.triggered) e.redflags.hits.forEach(h => alerts.push({ entryId: e.id, date: e.entryDate, rule: h.id, reason: h.reason }));
      if (e.sensor) marks.push({ entryId: e.id, date: e.entryDate, at: e.sensor.at, hr: e.sensor.hr, device: e.sensor.device, simulated: !!e.sensor.simulated, cycle: cycleDay(plan, e.entryDate), symptoms: e.symptoms.map(s => s.label) });
      if (e.band) band.push({ entryId: e.id, date: e.entryDate, at: e.at || null, device: e.band.device, seq: e.band.seq, type: e.band.type, typeLabel: e.band.typeLabel, unsync: !!e.band.unsync, cycle: cycleDay(plan, e.entryDate) });
      if (e.toDetail && !e.symptoms.length) gaps.push({ entryId: e.id, what: 'signalement au bracelet à détailler' });
      if (e.symptoms.length && !(e.onset && e.onset.date)) gaps.push({ entryId: e.id, what: 'date de début inconnue' });
      if (e.symptoms.length && (!e.severity || e.severity.level === null)) gaps.push({ entryId: e.id, what: 'intensité non précisée' });
    });

    const symptoms = Object.values(bySymptom).map(g => {
      const levels = g.points.map(p => p.severity && p.severity.level).filter(v => v !== null && v !== undefined);
      let trend = 'non évaluable';
      if (levels.length >= 2) trend = levels[levels.length - 1] > levels[0] ? 'en hausse' : levels[levels.length - 1] < levels[0] ? 'en baisse' : 'stable';
      return { ...g, onsetCycle: cycleDay(plan, g.firstOnset), trend };
    });

    return { generatedFrom: sorted.length, symptoms, meds, alerts, gaps, marks, band };
  }

  const api = { cycleDay, summarize, dayDiff };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.OTTimeline = api;
})(typeof self !== 'undefined' ? self : this);
