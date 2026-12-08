# Runbook — Qualification native, CEF et paquet installé

> **Statut — dernière vérification : 2026-12-08.** `@zablab/solar` v3.0.1.
> Verdict de référence : `PASS_LOCAL_READY_FOR_PRISM_INTEGRATION`
> (5 octobre 2026). Ce runbook décrit comment rejouer la qualification ;
> il ne requalifie rien à lui seul. Une requalification exige de relancer
> les harnais et de consigner une nouvelle preuve datée sous `evidence/`.

## 1. Portée — ce que la qualification prouve, et ne prouve pas

**Prouvé localement (5 octobre 2026) :** 512 transactions distinctes
cadencées sur 2500 ms ; 137 puis 144 états distincts / s ; 60 images / 60
valeurs de compteur vérifiées image par image ; 191–192 tests Solar,
144 tests Rust Vision + 13 tests JS ; admission Vision sans bundle de
rendu ; arrêt complet puis reprise ; caméras peer (serveur Meet réel,
caméra physique, deux viewers CEF receive-only, 10 captures) ;
installation (tarball npm dans un dossier neuf, 161 fichiers dist
identiques). Détail complet : [docs/development/maturity.md](../development/maturity.md).

**Non prouvé :** accès authentifié en production ; comportement caméra
physique hors WebRTC local ; composition Pulsar ; déploiement ; parité
pixel universelle ; borne dure 10 ms pour toutes les scènes ; scanout
physique ; WAN / TURN ; release Linux ; stabilité longue durée Pulsar.
La route source du Canvas déployé répondait 404 ; le flux mTLS /
delegation broker n'a pas été exercé.

## 2. Pré-requis

- Node `>= 22`, `npm ci`, build Solar (`npm run build`,
  `npm run check:bundle` — épingles Vision SHA-256 vérifiées).
- Checkout canonique Vision, serveur LSDP natif Rust, Prism (baselines
  Git identiques), ZabCanvas local avec vraie identité ZabAuth et vraie
  Blue publiée via ZabGate.
- Caméra physique et Pulsar CEF pour la passe compteur / caméra.
- Ne pas utiliser de verdict semé : chaque preuve doit venir d'une
  exécution réelle (cf. l'incident protocole #40 : un job qui rapporte
  `pass` sans exécuter ses scénarios est pire que pas de job).

## 3. Étapes

1. **Admission Vision sans bundle de rendu** —
   `ZabCanvas/scripts/prove-vision-source.py` : vraie identité ZabAuth,
   vraie Blue publiée via ZabGate, publication / projection / validation
   HTTP et SQL locales, verdict persisté ; 7 assets.
2. **Arrêt complet puis reprise** —
   `scripts/prove-cold-start-cef.py --capsule ...` : deux phases,
   processus neufs, 4 captures CEF 1920×1080, cache / sélection inchangés,
   zéro lecture amont hors ligne.
3. **Caméras peer** — `scripts/prove-peer-camera-cef.py` : serveur Meet
   réel, caméra physique publiée dans un Pulsar séparé, deux viewers CEF
   receive-only, 10 captures, arrivée / départ / retour / réaffectation /
   libération.
4. **Rendu des mutations (compteur / rafale)** — 512 transactions
   cadencées sur 2500 ms ; fenêtres fixes de 1000 ms ; extrait prédéclaré
   1–2 s : exactement 1 s, 60 images, 60 valeurs différentes du compteur,
   lisibles et strictement croissantes, vérifiées par lecture indépendante
   de chaque image exportée. Critère 120/s = soumission Vision suivie de
   la copie complète du front canvas (scanout physique non mesuré).
5. **Installation** — tarball npm installé dans un dossier neuf ;
   postinstall exécuté ; 161 fichiers dist identiques ; adaptateur Prism
   existant chargé en mémoire, client Orion réel et enfant récolté.
6. **Concurrence et maintenance** — Solar 192 tests / 26 fichiers,
   lint / types / reachability / pins ; Vision 144 tests Rust, 13 tests
   JavaScript, fmt / clippy / build WASM.

## 4. Consignation

- Certificat, hashes et matrice de preuves sous `evidence/` avec date et
  heure UTC, comme
  `evidence/local-20261005-final-certification/forge/20261005T123800Z-final-chain-certificate.json`.
- Toute preuve historique reste conservée sous sa phase d'origine ; le
  générateur historique du certificat est archivé et ne doit pas réécrire
  les documents courants.
- Si un critère échoue, le verdict n'est pas `PASS_LOCAL` : consigner
  l'échec, sa cause, et ce qui change avant la prochaine passe. Ne jamais
  masquer un échec par un `|| true`, un exit 0 sur `n/a`, ou un verdict
  semé.

## 5. Après la qualification

La qualification locale n'autorise ni la production ni l'on-air. Elle
autorise l'étape suivante : l'intégration Prism, selon
[prism-integration.md](prism-integration.md).
