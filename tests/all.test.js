// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const X = require('../js/extractor.js');
const RF = require('../js/redflags.js');
const TL = require('../js/timeline.js');

const D = '2026-11-25';
const ids = p => p.symptoms.map(s => s.id).sort();

// ---------- extractor ----------
test('darija: nausea since yesterday, mild', () => {
  const p = X.extract('3andi ghatyen men el bera7, chwaya', D);
  assert.deepEqual(ids(p), ['nausea']);
  assert.equal(p.onset.date, '2026-11-24');
  assert.equal(p.severity.level, 1);
});

test('French: strong nausea for 2 days + medication with time', () => {
  const p = X.extract('nausées fortes depuis 2 jours, khdhit ondansetron à 14h', D);
  assert.deepEqual(ids(p), ['nausea']);
  assert.equal(p.onset.date, '2026-11-23');
  assert.equal(p.severity.level, 3);
  assert.deepEqual(p.medications, [{ name: 'ondansetron', time: '14:00' }]);
});

test('Arabic script: fatigue today', () => {
  const p = X.extract('تعبان برشا اليوم', D);
  assert.deepEqual(ids(p), ['fatigue']);
  assert.equal(p.onset.date, D);
  assert.equal(p.severity.level, 3);
});

test('temperature is parsed with comma decimal', () => {
  const p = X.extract('skhana 38,4 ce soir', D);
  assert.equal(p.temperature, 38.4);
  assert.ok(ids(p).includes('fever'));
});

test('INCOMPLETE case: no date and no intensity are reported missing, never invented', () => {
  const p = X.extract('fourmillements dans les doigts', D);
  assert.deepEqual(ids(p), ['neuropathy']);
  assert.equal(p.onset.date, null);
  assert.equal(p.severity.level, null);
  assert.ok(p.missing.includes('date de début'));
  assert.ok(p.missing.includes('intensité'));
});

test('unrecognized text produces no symptom and asks to clarify', () => {
  const p = X.extract('bonjour', D);
  assert.equal(p.symptoms.length, 0);
  assert.equal(p.missing.length, 1);
});

test('medication without "took" verb keeps name but no time is guessed', () => {
  const p = X.extract('on m’a donné du paracetamol 10h', D);
  assert.deepEqual(p.medications, [{ name: 'paracetamol', time: null }]);
});

// ---------- red flags ----------
test('fever >= 38 triggers alert', () => {
  const r = RF.check(X.extract('fièvre 38,2', D));
  assert.ok(r.triggered);
  assert.ok(r.hits.some(h => h.id === 'RF-FEVER-38'));
  assert.match(r.message, /Contactez/);
});

test('37.5 does not trigger the 38 rule', () => {
  const r = RF.check(X.extract('température 37,5', D));
  assert.ok(!r.hits.some(h => h.id === 'RF-FEVER-38'));
});

test('SENSITIVE: fever reported without measurement still alerts', () => {
  const r = RF.check(X.extract('3andi skhana', D));
  assert.ok(r.hits.some(h => h.id === 'RF-FEVER-UNMEASURED'));
});

test('cannot drink, bleeding, breathlessness each alert', () => {
  assert.ok(RF.check(X.extract('je ne peux pas boire', D)).triggered);
  assert.ok(RF.check(X.extract('saignement du nez', D)).triggered);
  assert.ok(RF.check(X.extract('je suis essoufflé', D)).triggered);
});

test('mild nausea: no alert, and the app never says "normal"', () => {
  const r = RF.check(X.extract('nausée légère', D));
  assert.equal(r.triggered, false);
  assert.equal(r.message, null);
  const allText = RF.RULES.map(x => x.source).join(' ') + RF.ALERT_TEXT;
  assert.doesNotMatch(allText, /normal/i);
});

// ---------- timeline ----------
const plan = { cycles: [{ start: '2026-11-09' }, { start: '2026-11-23' }] };

test('cycle day: J1 is the session day', () => {
  assert.equal(TL.cycleDay(plan, '2026-11-23').label, 'C2 J1');
  assert.equal(TL.cycleDay(plan, '2026-11-25').label, 'C2 J3');
  assert.equal(TL.cycleDay(plan, '2026-11-15').label, 'C1 J7');
  assert.equal(TL.cycleDay(plan, '2026-11-01'), null);
  assert.equal(TL.cycleDay(plan, null), null);
});

test('summary keeps source ids, earliest onset, trend and gaps', () => {
  const e1 = { id: 'E1', ...X.extract('ghatyen chwaya lyoum', '2026-11-24') };
  const e2 = { id: 'E2', ...X.extract('nausées fortes depuis 2 jours', '2026-11-25') };
  const e3 = { id: 'E3', ...X.extract('fourmillements', '2026-11-26') };
  [e1, e2, e3].forEach(e => { e.redflags = RF.check(e); });
  const s = TL.summarize(plan, [e3, e2, e1]);
  const nausea = s.symptoms.find(g => g.id === 'nausea');
  assert.equal(nausea.firstOnset, '2026-11-23');
  assert.equal(nausea.onsetCycle.label, 'C2 J1');
  assert.deepEqual(nausea.points.map(p => p.entryId), ['E1', 'E2']);
  assert.equal(nausea.trend, 'en hausse');
  assert.ok(s.gaps.some(g => g.entryId === 'E3' && /date/.test(g.what)));
  const neuro = s.symptoms.find(g => g.id === 'neuropathy');
  assert.equal(neuro.onsetKnown, false);
});
