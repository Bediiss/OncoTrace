/*
 * OncoTrace - local extractor (deterministic, no network).
 * Turns a free-text patient note (French / Tunisian darija in Latin script / Arabic)
 * into a STRUCTURED PROPOSAL. The patient must confirm it before it is saved.
 * It never interprets, grades clinically or diagnoses: it only maps words to
 * PRO-CTCAE symptom terms, an onset date, a patient-reported severity and medications.
 */
(function (root) {
  'use strict';

  // Symptom lexicon -> PRO-CTCAE term (NCI PRO-CTCAE, French labels simplified).
  const SYMPTOMS = [
    { id: 'nausea', label: 'Nausées', words: ['nausee', 'nausees', 'envie de vomir', 'mal au coeur', 'ghatyen', 'ghathyen', 'ghatayen', 'gheti', 'غثيان', 'نغثي'] },
    { id: 'vomiting', label: 'Vomissements', words: ['vomi', 'vomis', 'vomit', 'vomissement', 'vomissements', 'nrajja3', 'rajja3t', 'ترجيع', 'تقيؤ', 'نرجع'] },
    { id: 'fatigue', label: 'Fatigue', words: ['fatigue', 'fatiguee', 'epuise', 'epuisee', 'ta3ban', 'ta3bana', 'te3eb', 'ta3b', 'تعبان', 'تعب'] },
    { id: 'pain', label: 'Douleur', words: ['douleur', 'douleurs', 'mal a', 'mal au', 'mal aux', 'yoja3ni', 'woja3', 'wja3', 'وجيعة', 'وجع', 'ألم'] },
    { id: 'diarrhea', label: 'Diarrhée', words: ['diarrhee', 'diarrhees', 'selles liquides', 'كرش ماشية', 'إسهال', 'karch machya', 'kersh mechya'] },
    { id: 'constipation', label: 'Constipation', words: ['constipation', 'constipe', 'constipee', 'imsek', 'إمساك'] },
    { id: 'fever', label: 'Fièvre', words: ['fievre', 'temperature', 'skhana', 's5ana', 'skhoun', 'سخانة', 'حمى', 'حرارة'] },
    { id: 'mucositis', label: 'Plaies dans la bouche', words: ['aphte', 'aphtes', 'plaies dans la bouche', 'bouche', 'mucite', 'fommi', 'فمي', 'فم'] },
    { id: 'neuropathy', label: 'Engourdissements / picotements', words: ['fourmillement', 'fourmillements', 'picotement', 'picotements', 'engourdi', 'engourdissement', 'neuropathie', 'tnamel', 'تنمل'] },
    { id: 'dyspnea', label: 'Essoufflement', words: ['essouffle', 'essoufflee', 'essoufflement', 'souffle court', 'du mal a respirer', 'n9as nfas', 'nefs', 'ضيق تنفس', 'نفس'] },
    { id: 'bleeding', label: 'Saignement', words: ['saigne', 'saignement', 'saignements', 'sang', 'dam', 'دم', 'نزيف'] },
    { id: 'appetite', label: "Perte d'appétit", words: ["perte d'appetit", 'pas faim', 'mange pas', "plus d'appetit", 'ma nakelch', 'chahia', 'شهية', 'ما ناكلش'] },
    { id: 'rash', label: 'Éruption cutanée', words: ['eruption', 'boutons', 'rougeur', 'rougeurs', 'demangeaison', 'demangeaisons', '7akka', 'حكة'] },
    { id: 'cannot_drink', label: 'Impossible de boire / manger', words: ['peux pas boire', 'peut pas boire', 'rien garder', 'ne garde rien', 'ma najamch nochrob', 'ma najjemch nochrob', 'ما نجمش نشرب'] },
    { id: 'chest_pain', label: 'Douleur thoracique', words: ['douleur thoracique', 'mal a la poitrine', 'poitrine', 'sadri', 'صدري'] },
    { id: 'confusion', label: 'Confusion', words: ['confus', 'confuse', 'confusion', 'desoriente', 'desorientee'] }
  ];

  // Patient-reported severity (PRO-CTCAE wording: aucune / légère / modérée / sévère / très sévère).
  const SEVERITY = [
    { level: 4, label: 'Très sévère', words: ['tres fort', 'tres forte', 'insupportable', 'tres severe', 'barcha barcha', 'yesser yesser', 'برشا برشا'] },
    { level: 3, label: 'Sévère', words: ['fort', 'forte', 'forts', 'fortes', 'severe', 'severes', 'intense', 'intenses', 'beaucoup', 'barcha', 'yesser', 'برشا', 'ياسر'] },
    { level: 2, label: 'Modérée', words: ['modere', 'moderee', 'moyen', 'moyenne', 'assez', 'mtawsset', 'متوسط'] },
    { level: 1, label: 'Légère', words: ['leger', 'legere', 'un peu', 'peu', 'chwaya', 'chouia', 'chwia', 'شوية', 'خفيف'] }
  ];

  // Medications are only RECORDED as the patient reports them. No suggestion is ever made.
  const MEDS = ['ondansetron', 'zophren', 'metoclopramide', 'primperan', 'domperidone', 'motilium', 'paracetamol', 'doliprane', 'efferalgan', 'loperamide', 'imodium', 'aprepitant', 'emend', 'dexamethasone', 'omeprazole', 'smecta'];
  const TOOK_WORDS = ['pris', 'prise', 'avale', 'khdhit', 'khdit', 'خذيت', 'شربت', 'chrebt'];

  function normalize(text) {
    return (' ' + String(text || '') + ' ')
      .toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '') // strip French accents (keeps Arabic letters)
      .replace(/[’`]/g, "'")
      .replace(/\s+/g, ' ');
  }

  function hasWord(norm, w) {
    const n = normalize(w).trim();
    if (/[؀-ۿ]/.test(n)) return norm.includes(n); // Arabic: substring match
    const re = new RegExp('(^|[^a-z0-9])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)');
    return re.test(norm);
  }

  function isoDay(d) {
    const x = new Date(d);
    return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
  }
  function addDays(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    const x = new Date(y, m - 1, d + n);
    return isoDay(x);
  }

  // Onset date relative to the moment the note is written. Null = unknown (never invented).
  function extractOnset(norm, entryIso) {
    let m = norm.match(/(?:depuis|ca fait|men|من)\s*(\d{1,2})\s*(?:jours?|ayem|ayam|نهار|أيام|ايام)/);
    if (m) return { date: addDays(entryIso, -Number(m[1])), how: 'depuis ' + m[1] + ' jour(s)' };
    m = norm.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
    if (m) {
      const y = m[3] ? (m[3].length === 2 ? '20' + m[3] : m[3]) : entryIso.slice(0, 4);
      return { date: y + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0'), how: 'date écrite' };
    }
    if (/avant-hier|avant hier|awel el bera7|awwel lbera7|أول البارح/.test(norm)) return { date: addDays(entryIso, -2), how: 'avant-hier' };
    if (/hier|el bera7|lbera7|elbera7|البارح/.test(norm)) return { date: addDays(entryIso, -1), how: 'hier' };
    if (/aujourd'hui|aujourdhui|ce matin|ce soir|cet apres-midi|lyoum|elyoum|sbe7|lyouma|اليوم|الصباح/.test(norm)) return { date: entryIso, how: "aujourd'hui" };
    return { date: null, how: 'non précisée' };
  }

  function extractTemperature(norm) {
    const m = norm.match(/(\d{2})(?:[.,](\d))?\s*(?:°|degres?|deg\b|c\b)/) || norm.match(/(?:fievre|temperature|skhana|سخانة|حرارة)[^0-9]{0,12}(\d{2})(?:[.,](\d))?/);
    if (!m) return null;
    const v = Number(m[1] + '.' + (m[2] || '0'));
    return v >= 34 && v <= 43 ? v : null;
  }

  function extractTime(norm) {
    const m = norm.match(/(\d{1,2})\s*(?:h|:)\s*(\d{2})?/);
    if (!m) return null;
    const h = Number(m[1]);
    if (h > 23) return null;
    return String(h).padStart(2, '0') + ':' + (m[2] || '00');
  }

  function extractSeverity(norm) {
    for (const s of SEVERITY) if (s.words.some(w => hasWord(norm, w))) return { level: s.level, label: s.label };
    return { level: null, label: 'Non précisée' };
  }

  /**
   * @param {string} text  patient's own words
   * @param {string} entryIso  YYYY-MM-DD of when the note is written
   * @returns proposal {symptoms[], medications[], temperature, onset, severity, missing[]}
   */
  function extract(text, entryIso) {
    const norm = normalize(text);
    const symptoms = SYMPTOMS.filter(s => s.words.some(w => hasWord(norm, w))).map(s => ({ id: s.id, label: s.label }));
    const temperature = extractTemperature(norm);
    if (temperature !== null && !symptoms.some(s => s.id === 'fever') && temperature >= 38) symptoms.push({ id: 'fever', label: 'Fièvre' });
    // "mal au ventre" etc. should not also produce "bouche"-type false positives: keep it simple & transparent.
    const tookSomething = TOOK_WORDS.some(w => hasWord(norm, w));
    const medications = MEDS.filter(m => hasWord(norm, m)).map(name => ({ name, time: tookSomething ? extractTime(norm) : null }));
    const onset = extractOnset(norm, entryIso);
    const severity = extractSeverity(norm);
    const missing = [];
    if (symptoms.length && !onset.date) missing.push('date de début');
    if (symptoms.length && severity.level === null) missing.push('intensité');
    if (symptoms.some(s => s.id === 'fever') && temperature === null) missing.push('température mesurée');
    if (!symptoms.length && !medications.length) missing.push('aucun symptôme ni médicament reconnu — merci de préciser');
    return { source: 'local', text: String(text), entryDate: entryIso, symptoms, medications, temperature, onset, severity, missing };
  }

  const api = { extract, normalize, SYMPTOMS, SEVERITY, MEDS, addDays, isoDay };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.OTExtractor = api;
})(typeof self !== 'undefined' ? self : this);
