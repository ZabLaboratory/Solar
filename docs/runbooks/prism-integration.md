# Runbook — Intégration Prism de Solar

> **Statut — dernière vérification : 2026-12-08.** `@zablab/solar` v3.0.1,
> verdict `PASS_LOCAL_READY_FOR_PRISM_INTEGRATION` (5 octobre 2026).
> **L'intégration Prism reste à faire.** Ce runbook est le plan de
> l'intégration ; aucune de ses étapes n'est revendiquée comme faite.

## 0. Pré-requis (gates d'entrée)

- [ ] Qualification locale rejouée et `PASS_LOCAL` consigné sur le
  candidat exact (mêmes hashes Solar / Vision / serveur natif).
- [ ] Assets Vision régénérés depuis la source `lumencast-vision`
  configurée et épinglés SHA-256 (`npm run check:bundle` vert).
- [ ] Candidat ZabCanvas publié / déployé : la route source du Canvas
  déployé répond depuis le 2026-12-10 (401 `AUTH_REQUIRED` anonyme,
  404 `RESOURCE_NOT_FOUND` sémantique sur hash bidon — B5, re-probé
  en live) ; reste l'acquisition authentifiée d'un vrai asset avant
  toute acquisition distante par Prism.
- [ ] Bundles Solar vendus périmés dans Prism purgés (Prism #784,
  v0.2.9–12) : Solar ne doit être consommé que par manifeste / paquet
  vérifié, jamais par bundle vendu périmé.

## 1. Étapes d'intégration (ordre)

1. Projeter l'inventaire complet des assets, notamment les polices, dans
   le LSML immuable, appeler la validation Canvas en mode Vision et
   récupérer les capsules admises.
2. Posséder le serveur natif packagé commun : origins, readiness,
   propagation TCP / WS, reprise, logout et arrêt de l'application.
   L'hôte applicatif possède l'instance unique (`@zablab/solar/server`) ;
   le navigateur ne crée jamais de processus.
3. Synchroniser source / assets / programme / déclarations au lancement,
   dans un stockage stable par compte ; réutiliser les exports Solar et
   le catalogue Orion existants. Choisir le cache commun par compte
   (le cache disque immuable est qualifié entre processus ; la persistance
   interprocessus du cache IndexedDB n'est pas prouvée).
4. Obtenir et renouveler les références via le flux broker autorisé
   existant. **Exercer le flux mTLS / delegation broker** — il ne l'a
   pas été dans la qualification locale. Expiration et renouvellement
   restent des décisions d'intégration applicative.
5. Muter la sélection souhaitée du LSML `orion.scene-control.v1` pour
   Program / Preview, puis suivre `observed` et l'acquittement du
   renderer. Program et Preview utilisent des ressources distinctes,
   stables par rôle.
6. Consommer les commandes, états stream-rules / Marker et erreurs Orion ;
   distribuer les capacités de capture et les rooms viewer.
7. Prouver le cycle complet de l'application installée et sa mise à jour.

## 2. Gates de sortie (tout doit être vert)

- [ ] Cycle complet installé : lancement → synchronisation → sélection
  Program / Preview → mutation live → arrêt, puis reprise à froid,
  sur l'application Prism installée (pas seulement en dev).
- [ ] Flux mTLS / delegation broker exercé de bout en bout, avec
  expiration / renouvellement des références (5 minutes) observés.
- [ ] Acquisition distante de la source Canvas (route déployée, plus de
  404) avec vérification `scene_version` et manifeste Blue.
- [ ] Mise à jour de l'application installée prouvée (nouveaux assets
  Vision épinglés, ancien état abandonné proprement).
- [ ] Preuve consignée sous `evidence/` avec date, hashes et verdict
  explicite. Un verdict `PASS_PRISM_INTEGRATION` ne couvre que Prism ;
  il n'est pas un verdict de production.

## 3. Ce qui reste hors de ce runbook

- La parité Vision → Pulsar (Pulsar rejette surfaces / masques / blends
  non supportés) — chantier séparé, voir
  [PROPOSITION-SOLAR-VISION.md](../../PROPOSITION-SOLAR-VISION.md).
- La parité pixel universelle et la borne 10 ms — chantier séparé.
- La convergence LSDP/1 ↔ LSDP-TCP/2.0-draft2 — décision d'écosystème.
- La production / l'on-air : aucune étape ici n'autorise un live.
