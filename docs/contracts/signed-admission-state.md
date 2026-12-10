# État de l'admission signée côté Solar (gel LSDP/2.0)

> **Statut : implémenté en branche `Anaïs-Recherche-solar-lsdp-2`,
> 2026-12-09 (chantier capsule signée).** Format
> `lsdp-signed-capsule/1` : voir
> [signed-capsule-1.md](./signed-capsule-1.md), implémentation
> `src/scenes/signed-capsule.ts`, vérification branchée sur le chemin
> antenne (`sceneLibraryResolver` + `verifySceneSourceCapsule`), bypass
> `provenance` fermé (`NativeSceneAssets` re-vérifie le digest).
> Non activé en production : aucune racine de confiance de production
> n'est configurée, `capsuleTrustStore` est opt-in ; sans racine, le
> comportement legacy s'applique (documenté, à retirer à l'activation).

## Ce que Solar fait aujourd'hui

- `requireLSML` (`src/scenes/native-document.ts`, lignes 21–35) ne vérifie
  que le **format** : présence d'un `scene_version` et d'une
  `layout`. Il ne re-calcule **aucun hash** du document et ne vérifie
  **aucune signature**. Un document dont le `stateHash` annoncé ne
  correspond pas au contenu passe ce contrôle.
- `NativeSceneAssets` possède un bypass `provenance`
  (`native-document.ts:218-225`) : un document marqué d'une provenance
  de confiance **saute entièrement le contrôle d'identité Blue**. Ce
  bypass est le trou le plus large : il contourne le seul contrôle
  existant, sans qu'aucune preuve (signature, digest) soit exigée en
  échange.
- `decodeSceneSource` (`src/scenes/cache.ts`, lignes 343–394) vérifie le
  `transport_digest` de la capsule `solar.scene-cache.v1` — intégrité
  de transport, pas une admission signée : pas de clé, pas d'émetteur,
  pas de révocation.

## Ce qu'il faudrait fermer

1. **Re-calculer le hash** du document LSML à l'admission et le
   comparer au hash annoncé (`stateHash` / `scene_version`) avant tout
   rendu — aujourd'hui le hash est cru sur parole.
2. **Vérifier une signature** sur le bundle (document + hash) contre
   une racine de confiance explicite, avant de charger le document.
3. **Supprimer ou encadrer le bypass `provenance`** : soit il disparaît,
   soit il exige la même preuve qu'une admission normale (signature
   valide + émetteur autorisé), jamais une simple marque.
4. **Refuser par défaut** tout document sans admission vérifiable
   (fail-closed), au lieu d'admettre par défaut comme aujourd'hui.

## Ce qui manque (hors de Solar, à trancher avant d'implémenter)

- **Format de capsule** : comment un bundle signé est-il encodé
  (enveloppe, champs signés, algorithme de signature, encodage du
  hash) ? Absent du gel LSDP/2.0 / LSML 1.2.
- **Racine de confiance** : qui signe (quelle clé, quel émetteur), où
  vit la clé publique, comment elle tourne et comment elle est
  révoquée ? Absent du gel.
- **Politique d'admission** : quels émetteurs sont autorisés pour
  quelles scènes, et qui décide (Prism ? Solar ? le serveur ?) ?
- **D-9 bloque le hash canonique** : tant que la règle 5 (arrondi des
  nombres) n'est pas confirmée par Mathias, le hash d'un document
  contenant un entier > 2^53 n'est pas défini de façon stable côté
  Solar (`nativeTreeHash` rejette, `JSON.stringify` arrondit — voir
  [ADR-003](../adr/ADR-003-lsdp-tcp-only.md)). Une signature sur un
  hash instable ne prouve rien.

## Conséquence

Tant que ces quatre points ne sont pas tranchés, **toute admission
signée implémentée côté Solar serait une implémentation d'un format
inventé** — incompatible par construction avec ce que le gel
finira par spécifier. D'où le choix : documenter, ne pas coder.
