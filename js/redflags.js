/*
 * OncoTrace - red-flag rules. DETERMINISTIC, NOT AI.
 * Each rule is versioned and cites its source. A triggered rule never says
 * "this is normal" or "this is serious": it tells the patient to contact the
 * care team / emergency services now. Thresholds must be validated by the
 * oncology team of the deploying centre before any real use.
 */
(function (root) {
  'use strict';

  const RULES_VERSION = '0.1.0-proto';

  const RULES = [
    {
      id: 'RF-FEVER-38',
      test: p => (p.temperature !== null && p.temperature >= 38.0),
      reason: p => 'Température rapportée : ' + p.temperature + ' °C (seuil ≥ 38,0 °C pendant un traitement)',
      source: 'Fièvre sous chimiothérapie = suspicion de neutropénie fébrile, urgence (ESMO 2016 Klastersky et al.; ASCO/IDSA 2018 Taplitz et al.)'
    },
    {
      id: 'RF-FEVER-UNMEASURED',
      test: p => p.symptoms.some(s => s.id === 'fever') && p.temperature === null,
      reason: () => 'Fièvre signalée sans température mesurée',
      source: 'Même référence : mesurer la température et contacter le service si ≥ 38 °C ou en cas de doute'
    },
    {
      id: 'RF-NO-FLUIDS',
      test: p => p.symptoms.some(s => s.id === 'cannot_drink'),
      reason: () => 'Impossible de boire ou de garder les liquides',
      source: 'Risque de déshydratation (consignes patient NCI « Chemotherapy and You »)'
    },
    {
      id: 'RF-BLEEDING',
      test: p => p.symptoms.some(s => s.id === 'bleeding'),
      reason: () => 'Saignement signalé',
      source: 'Consignes patient NCI « Chemotherapy and You » : appeler l’équipe en cas de saignement'
    },
    {
      id: 'RF-DYSPNEA-CHEST',
      test: p => p.symptoms.some(s => s.id === 'dyspnea' || s.id === 'chest_pain'),
      reason: () => 'Essoufflement ou douleur thoracique signalé',
      source: 'Consignes patient NCI : difficulté à respirer / douleur thoracique = appel immédiat'
    },
    {
      id: 'RF-CONFUSION',
      test: p => p.symptoms.some(s => s.id === 'confusion'),
      reason: () => 'Confusion signalée',
      source: 'Signe d’alerte général : évaluation médicale urgente'
    },
    {
      id: 'RF-SEVERE-GI',
      test: p => p.symptoms.some(s => s.id === 'vomiting' || s.id === 'diarrhea') && p.severity.level !== null && p.severity.level >= 3,
      reason: () => 'Vomissements ou diarrhée d’intensité sévère',
      source: 'Consignes patient NCI : vomissements/diarrhée importants = appeler l’équipe'
    }
  ];

  const ALERT_TEXT = 'Contactez dès maintenant votre service d’oncologie. Si vous ne pouvez pas le joindre, appelez le SAMU (190) ou allez aux urgences.';

  function check(proposal) {
    const hits = RULES.filter(r => r.test(proposal)).map(r => ({ id: r.id, reason: r.reason(proposal), source: r.source }));
    return { version: RULES_VERSION, triggered: hits.length > 0, hits, message: hits.length ? ALERT_TEXT : null };
  }

  const api = { check, RULES, RULES_VERSION, ALERT_TEXT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.OTRedFlags = api;
})(typeof self !== 'undefined' ? self : this);
