# Runbook — Incident rendu (Solar / Vision)

> **Statut — dernière vérification : 2026-12-08.** `@zablab/solar` v3.0.1.
> Solar n'est pas en production et n'est pas intégré à Prism : ce runbook
> couvre la qualification locale et l'intégration Prism. Il ne décrit pas
> une procédure on-air — il n'y en a pas encore.

## 1. Principes

- **Fail-closed.** Une admission de source invalide laisse la scène
  active intacte. Une transaction d'issue incertaine n'est pas réémise
  sous une nouvelle identité. Une erreur avant finalisation restaure
  l'ancien host / bridge / frame exact.
- **Ne jamais masquer.** Un reçu de dispatch ne prétend pas qu'un effet
  asynchrone est fini. Une compensation n'annule pas un effet externe
  déjà émis.
- **Geler, puis diagnostiquer.** En cas de rendu incorrect, figer la
  scène active (ne pas forcer de re-rendu compilé — il n'existe plus),
  conserver les logs de frontière, puis diagnostiquer.

## 2. Symptômes et premières actions

| Symptôme | Première action | Ne pas faire |
|---|---|---|
| Scène vide / `no active scene loaded` | Vérifier que le snapshot LSDP natif est arrivé et que le `scene_version` correspond à une révision acquise auprès de ZabCanvas | Ne pas forcer une autre révision ; ne pas deviner une source |
| Scène périmée affichée | Vérifier la fraîcheur du snapshot ; un snapshot périmé pendant la préparation du rendu est relu (4 tentatives bornées) — si les 4 échouent, l'erreur reste visible, la consigner | Ne pas réémettre la transaction sous une nouvelle identité |
| Mutations appliquées dans le désordre / resynchronisation | Vérifier les hashes intermédiaires et les ACK natifs ; dans la qualification, 512 mutations sont couvertes dans l'ordre sans resynchronisation | Ne pas accepter un état dont un hash intermédiaire a échoué |
| Contenu rejeté par Pulsar (surface / masque / blend) | C'est une limite connue, pas un incident Solar : la parité Vision → Pulsar n'est pas établie. Consigner la scène et le contenu rejeté, revenir à une scène compatible | Ne pas modifier la scène à la main pour « passer » Pulsar sans repasser par ZabCanvas |
| Caméra absente / noire | Vérifier la carte de capture hôte et les slots peer (une libération explicite de slot reste vide) ; les sources manquantes rapportent des erreurs récupérables | Ne pas réassigner un slot libéré à un autre pair sans passer par la coordination de roster |
| Route source Canvas 404 | Vérifier que le candidat Canvas est publié / déployé ; un 404 avec bearer opérateur sur un locator broker-only est le refus attendu, pas une absence d'artefacts | Ne pas conclure « artefacts manquants » sur un 404 broker-only |

## 3. Données à conserver pour le diagnostic

- `scene_version` et hash Merkle du snapshot ; transaction et état natifs
  des événements de réception / présentation.
- Hashes intermédiaires vérifiés, ACK natifs, reçus de présentation.
- Révision Vision (assets SHA-256, `public/vision/vision-assets.json`) et
  révision Solar exactes.
- Logs de frontière (raisons consignées dans le certificat de
  qualification) ; captures CEF le cas échéant.

## 4. Escalade

- Un rendu incorrect en qualification bloque le verdict `PASS_LOCAL` :
  consigner l'échec, ne pas qualifier.
- Un contenu rejeté par Pulsar de façon répétée est un work item P0
  (parité Vision → Pulsar), pas un incident à contourner en local.
- Toute suspicion de source non vérifiée (hash mismatch, manifeste Blue
  absent) est un arrêt : ne pas présenter la scène.
