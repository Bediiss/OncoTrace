# OncoTrace — Hack’n’Heal 2026 · Track 01 Cancérologie · Axe B

> **Le patient raconte, l’IA structure, le patient confirme, le médecin décide.**

OncoTrace aide un patient sous chimiothérapie ou radiothérapie à noter, chez lui, **ses symptômes et les médicaments pris, datés et rattachés à son cycle de traitement** (ex. « C2 J3 »), en français, en darija ou en arabe. Avant la consultation, l’application produit un **résumé chronologique pour le médecin où chaque ligne renvoie à la note d’origine du patient**.

⚠️ Prototype. Données **fictives** uniquement. Aucun diagnostic, aucun triage, aucune prescription, aucune modification du protocole.

## Lancer la démo (aucune installation)

Ouvrir `index.html` dans Chrome ou Edge → **Charger le cas fictif « Hédi »** → onglet **Médecin**.

Tests : `node --test tests/all.test.js` (Node ≥ 18, aucune dépendance).


## Bracelet connecté : Fitbit Air en direct (MVP)

Le Fitbit Air diffuse sa fréquence cardiaque via le **service Bluetooth LE standard Heart Rate (0x180D)** quand on active *Google Health › Connexions › appareil › Partager la fréquence cardiaque*. OncoTrace la lit **en direct** dans Chrome/Edge (Web Bluetooth, sur `localhost` ou https), sans rétro-ingénierie ni API privée.

- **« Je ressens quelque chose maintenant »** : horodate le signalement et y joint la FC (médiane des 30 dernières secondes). Le patient le décrit tout de suite ou l’enregistre « à détailler ».
- Le résumé médecin affiche une table *Signalements au bracelet* (moment, cycle, FC, ce que le patient a décrit, lien #E).
- **Sécurité** : la FC au poignet est un **contexte**. Elle ne déclenche, n’annule ni ne remplace aucune alerte (test dédié). Pas d’inférence de fièvre à partir du capteur.
- Mode **simulé** clairement étiqueté si aucun bracelet n’est disponible.
- Lancer : `python -m http.server 8765` dans le dossier, puis ouvrir `http://localhost:8765` dans Chrome → « Connecter le bracelet ».
- Code : `js/sensor.js` (décodage 0x2A37 testé : 8/16 bits, contact, énergie, intervalles RR).

## Bracelet OncoTrace · bouton (MVP matériel + simulateur)

Le bracelet est un **bouton horodaté**, pas un capteur médical. Un appui crée un
événement `PRESS`, le met en file dans la mémoire flash du bracelet, puis le
notifie à l’application. L’application le stocke et renvoie un **acquittement** ;
le bracelet ne supprime que ce qui a été acquitté. Il ne dit jamais qu’une dose
a été prise.

- **Démo sans matériel** : ouvrir `http://localhost:8765` (voir plus bas), puis
  **Simuler un appui** dans la carte « Bracelet OncoTrace · bouton ». L’appui
  apparaît dans le journal comme « à détailler » et dans le résumé médecin.
- **Avec le matériel** : firmware Seeed XIAO nRF52840 dans
  `firmware/oncotrace_band/`, câblage et flash dans `firmware/README.md`.
- **BLE** : service GATT custom (UUID `4f4e434f-…`), paquet de 12 octets, Ack,
  synchronisation de l’heure, statut. Détails dans `firmware/README.md` et
  `js/band.js`.
- **Sécurité** : par défaut, seules les écritures (heure, Ack) d’une liaison
  appairée sont acceptées. Le bracelet ne stocke ni nom ni donnée clinique.
- **Limites** : la boîte à pilules, le planning et la mesure de batterie ne sont
  pas implémentés dans ce MVP. Le sommeil profond et l’autonomie ne sont pas
  mesurés. Validation clinique : non réalisée.

Fichiers : `js/band.js` (protocole + Web Bluetooth + simulateur),
`firmware/oncotrace_band/oncotrace_band.ino` (firmware), `tests/all.test.js`
(paquet, CRC, Ack, doublons, résumé).

## Le problème (Annexe A)

> Le patient sous chimiothérapie ou radiothérapie a besoin de retrouver quand ses symptômes sont apparus, comment ils ont évolué et quels médicaments il a pris, parce que son médecin a besoin d’un récit précis pour comprendre son évolution, mais aujourd’hui il se fie à sa mémoire et à des notes dispersées, sans lien avec ses dates de traitement.

## Pourquoi c’est pertinent

Le suivi électronique des symptômes rapportés par le patient (PRO) pendant la chimiothérapie a été associé à une meilleure qualité de vie, moins de passages aux urgences et une survie globale plus longue dans un essai randomisé (Basch et al., *J Clin Oncol* 2016 ; *JAMA* 2017). OncoTrace reprend ce principe avec un vocabulaire issu du **PRO-CTCAE** (NCI), une saisie en langage courant tunisien, et un résumé centré sur la chronologie.

## Parcours démo (cas fictif « Hédi », 55 ans, cycles J1 = 09/11, 23/11, 07/12)

| Jour | Note du patient | Ce que fait OncoTrace |
|---|---|---|
| 24/11 (C2 J2) | « 3andi ghatyen men el bera7, chwaya » | Nausées · début 23/11 · légère |
| 25/11 (C2 J3) | « nausées fortes depuis 2 jours, khdhit ondansetron à 14h » | Nausées · sévère · médicament à 14:00 |
| 26/11 (C2 J4) | « ta3ban barcha lyoum » | Fatigue · sévère |
| 27/11 (C2 J5) | « fourmillements dans les doigts » | **Cas incomplet** : date et intensité inconnues → signalées, jamais inventées |
| 28/11 (C2 J6) | « nausées un peu, fatigue modérée » | Nausées + fatigue |
| 29/11 (C2 J7) | « skhana 38,4 ce soir » | **Alerte par règle** : contacter le service / SAMU 190 |

## Architecture

```
 Patient (texte / dictée)                      Équipe soignante (simulé)
          │                                              │
          ▼                                              ▼
 ┌──────────────────────┐                     ┌────────────────────┐
 │ Extraction            │  proposition        │ Plan prescrit       │
 │ • locale (lexique     │────────┐            │ (dates des cycles,  │
 │   PRO-CTCAE FR/darija/│        │            │  contact du service)│
 │   arabe) — défaut     │        ▼            └─────────┬──────────┘
 │ • LLM Claude (option, │  ┌──────────────┐            │
 │   liste fermée)       │  │ Confirmation │            │
 └──────────────────────┘  │ par le patient│            │
                            └──────┬───────┘            │
                                   ▼                    │
                     ┌───────────────────────┐          │
                     │ Règles d’alerte        │          │
                     │ (déterministes, v0.1)  │          │
                     └──────────┬────────────┘          │
                                ▼                       ▼
                     ┌──────────────────────────────────────┐
                     │ Journal (localStorage) → Timeline      │
                     │ (C#J#) → Résumé médecin avec sources   │
                     └──────────────────────────────────────┘
```

| Fichier | Rôle |
|---|---|
| `js/extractor.js` | Texte libre → proposition structurée (symptôme PRO-CTCAE, date de début, intensité ressentie, température, médicaments). Ne devine jamais une donnée absente. |
| `js/llm.js` | Option : extraction par Claude, sortie validée contre la liste fermée de symptômes. Désactivée sans clé. |
| `js/redflags.js` | Règles d’alerte versionnées et sourcées. **Pas d’IA dans la décision d’alerte.** |
| `js/timeline.js` | Rattachement au cycle (J1 = jour de séance), regroupement par symptôme, tendance, données manquantes. |
| `js/app.js` | Interface : Patient / Médecin / Plan (soignant) / Limites. |
| `js/band.js` | Protocole du bracelet bouton : paquet 12 octets, CRC, Ack, Web Bluetooth, simulateur. |
| `js/demo.js` | Cas fictif. |
| `tests/all.test.js` | 27 tests : extraction FR/darija/arabe, cas incomplet, cas sensible (fièvre sans mesure), règles, cycles, résumé, paquet/Ack du bracelet, simulateur. |

### Rôle de l’IA, et ses garde-fous
- L’IA **structure** les mots du patient ; elle n’interprète pas, ne grade pas cliniquement, ne conseille pas.
- Sortie **toujours confirmée** par le patient (formulaire modifiable).
- Liste fermée de symptômes : un terme inconnu est rejeté plutôt qu’inventé.
- Les alertes viennent de **règles**, pas du modèle.
- Chaque ligne du résumé pointe vers la note d’origine (#E1, #E2…).

## Règles d’alerte (v0.1.0-proto — à valider par l’équipe d’oncologie)

| Règle | Déclencheur | Source |
|---|---|---|
| RF-FEVER-38 | Température ≥ 38,0 °C | Neutropénie fébrile : ESMO 2016 (Klastersky), ASCO/IDSA 2018 (Taplitz) |
| RF-FEVER-UNMEASURED | « fièvre » sans mesure | idem — mesurer et appeler |
| RF-NO-FLUIDS | Impossible de boire | NCI *Chemotherapy and You* |
| RF-BLEEDING | Saignement | NCI *Chemotherapy and You* |
| RF-DYSPNEA-CHEST | Essoufflement / douleur thoracique | NCI |
| RF-CONFUSION | Confusion | signe d’alerte général |
| RF-SEVERE-GI | Vomissements/diarrhée sévères | NCI |

Message affiché : « Contactez dès maintenant votre service d’oncologie. Si vous ne pouvez pas le joindre, appelez le SAMU (190) ou allez aux urgences. » En l’absence d’alerte, l’application **ne dit jamais « c’est normal »**.

## Statut des fonctions

| Fonction | Statut |
|---|---|
| Extraction locale FR / darija / arabe | ✅ réalisé, testé |
| Extraction LLM (Claude) | 🟡 optionnel, non évalué sur un jeu de test |
| Confirmation patient | ✅ réalisé |
| Règles d’alerte | ✅ réalisé, testé |
| Rattachement au cycle / résumé médecin avec sources | ✅ réalisé, testé |
| Plan saisi par l’équipe soignante | 🔵 simulé (pas d’intégration hospitalière) |
| Fréquence cardiaque en direct (Fitbit Air, BLE standard) | ✅ réalisé — contexte uniquement, aucune alerte |
| Bracelet bouton BLE (appui horodaté, file + Ack) | ✅ firmware + app + simulateur ; batterie non mesurée |
| Dictée vocale | 🟡 partiel (Web Speech API du navigateur ; darija limitée) |
| Validation clinique | ❌ non réalisée — seuils et lexique à valider par un oncologue |

## Limites connues
- Lexique limité (16 symptômes) ; une seule intensité par note ; darija en écriture latine variable.
- Stockage local au navigateur uniquement ; pas de comptes ni de partage sécurisé.
- La clé API (option LLM) est saisie dans le navigateur : **acceptable pour une démo, pas pour un déploiement** (il faut un serveur).

## Confidentialité
Données fictives. En déploiement : hébergement conforme à la **loi n° 2004-63** (protection des données personnelles) et au cadre tunisien de la télémédecine, consentement du patient, partage du résumé décidé par le patient, accès limité à l’équipe soignante.

## Coûts et passage à l’échelle (estimations, non mesurées)
- Version actuelle : site statique, coût d’hébergement ≈ 0.
- Option LLM : quelques centaines de tokens par note → coût faible par patient et par cycle ; extraction locale disponible hors ligne.
- Déploiement : backend sécurisé, comptes soignants, lexique darija enrichi avec des patients et infirmiers, évaluation sur un jeu annoté.

## Références
- Basch E. et al. *J Clin Oncol* 2016;34:557-565 ; *JAMA* 2017;318:197-198.
- NCI PRO-CTCAE — healthcaredelivery.cancer.gov/pro-ctcae
- Klastersky J. et al. ESMO Clinical Practice Guidelines, febrile neutropenia, *Ann Oncol* 2016.
- Taplitz R.A. et al. ASCO/IDSA outpatient management of fever and neutropenia, *J Clin Oncol* 2018.
- NCI, *Chemotherapy and You*.
