/* OncoTrace - FICTIONAL demo case. No real patient data. */
(function (root) {
  'use strict';
  const DEMO = {
    patient: { alias: 'Hédi (fictif)', age: 55, context: 'Cancer du côlon, chimiothérapie adjuvante — cas entièrement fictif' },
    plan: {
      enteredBy: 'Infirmière coordinatrice (simulé)',
      protocol: 'Protocole fictif, cycles tous les 14 jours',
      cycles: [{ start: '2026-11-09' }, { start: '2026-11-23' }, { start: '2026-12-07' }],
      contact: 'Service d’oncologie (numéro fictif) : 71 000 000'
    },
    notes: [
      { date: '2026-11-24', text: '3andi ghatyen men el bera7, chwaya' },
      { date: '2026-11-25', text: 'nausées fortes depuis 2 jours, khdhit ondansetron à 14h' },
      { date: '2026-11-26', text: 'ta3ban barcha lyoum' },
      { date: '2026-11-27', text: "fourmillements dans les doigts" },
      { date: '2026-11-28', text: 'nausées un peu, fatigue modérée' },
      { date: '2026-11-29', text: 'skhana 38,4 ce soir' }
    ]
  };
  root.OTDemo = DEMO;
})(typeof self !== 'undefined' ? self : this);
