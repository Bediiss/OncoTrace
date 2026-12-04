/*
 * OncoTrace - OPTIONAL LLM extractor (Claude API). Off by default.
 * Used only when the user pastes an API key in "Réglages". The LLM may only
 * return symptom ids from the closed PRO-CTCAE list; anything else is dropped.
 * Its output is a proposal: the patient confirms, red-flag rules (not the LLM) decide alerts.
 * Prototype only: a real deployment must call the API from a server, never expose a key in a browser.
 */
(function (root) {
  'use strict';

  async function extractWithLLM(text, entryIso, apiKey, model) {
    const X = root.OTExtractor;
    const ids = X.SYMPTOMS.map(s => s.id + ' = ' + s.label).join('\n');
    const system = 'Tu structures le récit d’un patient sous chimiothérapie (français, darija tunisienne ou arabe). ' +
      'Tu ne fais AUCUN diagnostic, aucune interprétation, aucun conseil. Tu recopies uniquement ce que le patient dit. ' +
      'Si une information n’est pas dite, mets null. Réponds UNIQUEMENT en JSON.';
    const user = 'Date de la note : ' + entryIso + '\nTexte du patient : """' + text + '"""\n\n' +
      'Identifiants de symptômes autorisés :\n' + ids + '\n\n' +
      'Format : {"symptoms":["id"],"onset_date":"YYYY-MM-DD"|null,"severity_level":1|2|3|4|null,' +
      '"temperature":number|null,"medications":[{"name":"...","time":"HH:MM"|null}]}';

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({ model: model || 'claude-haiku-5-5', max_tokens: 400, system, messages: [{ role: 'user', content: user }] })
    });
    if (!res.ok) throw new Error('API ' + res.status);
    const data = await res.json();
    const raw = (data.content || []).map(c => c.text || '').join('');
    const json = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));

    // Validate against the closed list; fall back to "unknown" rather than invent.
    const known = Object.fromEntries(X.SYMPTOMS.map(s => [s.id, s.label]));
    const symptoms = (json.symptoms || []).filter(id => known[id]).map(id => ({ id, label: known[id] }));
    const sev = X.SEVERITY.find(s => s.level === json.severity_level);
    const temp = typeof json.temperature === 'number' && json.temperature >= 34 && json.temperature <= 43 ? json.temperature : null;
    const onsetOk = typeof json.onset_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(json.onset_date) && json.onset_date <= entryIso;
    const missing = [];
    if (symptoms.length && !onsetOk) missing.push('date de début');
    if (symptoms.length && !sev) missing.push('intensité');
    return {
      source: 'llm', text, entryDate: entryIso, symptoms,
      medications: (json.medications || []).filter(m => m && m.name).map(m => ({ name: String(m.name).toLowerCase(), time: m.time || null })),
      temperature: temp,
      onset: onsetOk ? { date: json.onset_date, how: 'LLM' } : { date: null, how: 'non précisée' },
      severity: sev ? { level: sev.level, label: sev.label } : { level: null, label: 'Non précisée' },
      missing
    };
  }

  root.OTLLM = { extractWithLLM };
})(typeof self !== 'undefined' ? self : this);
