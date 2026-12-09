// Tests — résolution des rectangles changés (`scene-hints-resolver.ts`).
// Pulsar objectif 2, chantier 3/6 (phase 5, 2026-12-09). Couverture visée :
// 100 % du module (seuil du repo) — marche de mise en page, appariement
// des opérations, classification, bornage et déduplication.
import { describe, expect, it } from "vitest";
import type { Operation } from "fast-json-patch";
import {
  isSceneCut,
  resolveChangedRects,
} from "../../src/engine/scene-hints-resolver";
import type { NativeCompositionProjection } from "../../src/scenes/native-composition-contracts";
import type { LSMLDocument } from "../../src/scenes/native-document";

const version = `sha256:${"1".repeat(64)}`;

/**
 * Scène de test (1280×720). Rects attendus calculés à la main :
 *
 * - cadre racine (0, 0, 1280, 720) ;
 * - `stack` vertical « content » en (28, 20), 744×460, gap 8 :
 *   - titre texte (28, 20, 740, 30) — `__lit.heading` ;
 *   - `repeat` équipes (2 instances de 740×118, gap 8) en y = 58 :
 *     équipe 0 : cadre (28, 58, 740, 118), nom (38, 66, 700, 24) ;
 *     équipe 1 : cadre (28, 184, 740, 118), nom (38, 192, 700, 24) ;
 *     (le `repeat` joueurs, enfant d'un cadre, n'est PAS placé : règle
 *     de mise en page inconnue — ses opérations retombent sur le cadre
 *     d'équipe, jamais sur une position devinée) ;
 *   - image logo (28, 310, 200, 100) ;
 *   - forme sans taille (non placée, dernière — ne bloque rien) ;
 * - texte « ticker » en (100, 650, 300, 40), position pilotée par
 *   `bindAnimate["transform.translate"]` → `defaults["ticker.pos"]` ;
 * - cadre « banner » (900, 600, 300, 80) avec un enfant malformé ignoré
 *   et un texte (910, 610, 280, 30) ;
 * - cadre « caption » (1000, 100, 400, 60), texte dominant (79 %) ;
 * - `stack` sans direction (enfants non placés) ;
 * - `stack` vertical dont le 2e enfant n'a pas de taille (les suivants
 *   ne sont pas placés) ;
 * - `stack` avec un `repeat` limité à 1 instance sur 2 éléments ;
 * - `stack` avec un `repeat` sur une clé `defaults` absente ;
 * - texte dimensionné par `bindUniversal` ;
 * - texte positionné/dimensionné par `bind["position.*"/"size.*"]` ;
 * - dans le gabarit d'équipe, 4 textes à géométrie irrésolvable
 *   (index hors bornes / non entier / négatif, traversée d'un scalaire) ;
 * - enfants racine 10-26 (chemins défensifs) : nœud sans kind ni type,
 *   portée inconnue (valeur placée, taille/position/translation non
 *   placées), translation scalaire ou incomplète, stacks à repeat
 *   irrésolvable (sans bind / sans scope / items hors portée / sans
 *   gabarit), repeat vide puis gabarit sans taille, repeat horizontal,
 *   cadre sans enfants, gap non numérique, stack sans enfants, enfant
 *   non-record.
 */
const document: LSMLDocument = {
  lsml: "1.1",
  scene_id: "real-source",
  scene_version: version,
  layout: {
    kind: "frame",
    id: "root",
    size: { w: 1280, h: 720 },
    children: [
      {
        kind: "stack",
        id: "content",
        direction: "vertical",
        gap: 8,
        position: { x: 28, y: 20 },
        size: { w: 744, h: 460 },
        children: [
          {
            kind: "text",
            id: "heading",
            bind: { value: "__lit.heading" },
            size: { w: 740, h: 30 },
          },
          {
            kind: "repeat",
            id: "teams-repeat",
            bind: { items: "teams" },
            scope: "team",
            template: {
              kind: "frame",
              id: "team-template",
              size: { w: 740, h: 118 },
              children: [
                {
                  kind: "text",
                  id: "team-name",
                  bind: { value: "{team}.name" },
                  size: { w: 700, h: 24 },
                  position: { x: 10, y: 8 },
                },
                {
                  kind: "repeat",
                  id: "players-repeat",
                  bind: { items: "{team}.players" },
                  scope: "player",
                  limit: 2,
                  template: {
                    kind: "frame",
                    id: "player-template",
                    size: { w: 700, h: 28 },
                    children: [
                      {
                        kind: "text",
                        id: "player-name",
                        bind: { value: "{player}.name" },
                        size: { w: 390, h: 24 },
                        position: { x: 8, y: 2 },
                      },
                    ],
                  },
                },
                {
                  kind: "text",
                  id: "bad-oob",
                  bind: { "size.w": "{team}.players.99.x" },
                  size: { h: 20 },
                  position: { x: 10, y: 40 },
                },
                {
                  kind: "text",
                  id: "bad-nan",
                  bind: { "size.w": "{team}.players.name" },
                  size: { h: 20 },
                  position: { x: 10, y: 60 },
                },
                {
                  kind: "text",
                  id: "bad-neg",
                  bind: { "size.w": "{team}.players.-1.x" },
                  size: { h: 20 },
                  position: { x: 10, y: 80 },
                },
                {
                  kind: "text",
                  id: "bad-prim",
                  bind: { "size.w": "{team}.name.first" },
                  size: { h: 20 },
                  position: { x: 10, y: 100 },
                },
              ],
            },
          },
          {
            kind: "image",
            id: "logo",
            bind: { src: "logo" },
            size: { w: 200, h: 100 },
          },
          { kind: "shape", id: "dot" },
        ],
      },
      {
        kind: "text",
        id: "ticker",
        bind: { value: "ticker.text" },
        bindAnimate: { "transform.translate": "ticker.pos" },
        size: { w: 300, h: 40 },
      },
      {
        kind: "frame",
        id: "banner",
        position: { x: 900, y: 600 },
        size: { w: 300, h: 80 },
        children: [
          "not-a-node",
          {
            kind: "text",
            id: "banner-text",
            bind: { value: "banner.text" },
            size: { w: 280, h: 30 },
            position: { x: 10, y: 10 },
          },
        ],
      },
      {
        kind: "frame",
        id: "caption",
        position: { x: 1000, y: 100 },
        size: { w: 400, h: 60 },
        children: [
          {
            kind: "text",
            id: "caption-text",
            bind: { value: "caption.text" },
            size: { w: 380, h: 50 },
            position: { x: 10, y: 5 },
          },
        ],
      },
      {
        kind: "stack",
        id: "broken-stack",
        position: { x: 0, y: 500 },
        size: { w: 200, h: 100 },
        children: [
          {
            kind: "text",
            id: "broken-text",
            bind: { value: "broken.text" },
            size: { w: 100, h: 20 },
          },
        ],
      },
      {
        kind: "stack",
        id: "taint-stack",
        direction: "vertical",
        gap: 5,
        position: { x: 300, y: 500 },
        size: { w: 300, h: 100 },
        children: [
          {
            kind: "text",
            id: "first",
            bind: { value: "first.text" },
            size: { w: 100, h: 20 },
          },
          { kind: "shape", id: "nosize" },
          {
            kind: "text",
            id: "second",
            bind: { value: "second.text" },
            size: { w: 100, h: 20 },
          },
        ],
      },
      {
        kind: "stack",
        id: "scores",
        direction: "vertical",
        gap: 4,
        position: { x: 900, y: 20 },
        size: { w: 200, h: 300 },
        children: [
          {
            kind: "repeat",
            id: "scores-repeat",
            bind: { items: "scores" },
            scope: "s",
            limit: 1,
            template: {
              kind: "frame",
              id: "score-template",
              size: { w: 200, h: 30 },
              children: [
                {
                  kind: "text",
                  id: "score-label",
                  bind: { value: "{s}.label" },
                  size: { w: 180, h: 20 },
                  position: { x: 10, y: 5 },
                },
              ],
            },
          },
        ],
      },
      {
        kind: "stack",
        id: "ghost-stack",
        direction: "vertical",
        gap: 4,
        position: { x: 900, y: 350 },
        size: { w: 200, h: 100 },
        children: [
          {
            kind: "repeat",
            id: "ghost-repeat",
            bind: { items: "missing" },
            scope: "m",
            template: {
              kind: "frame",
              id: "ghost-template",
              size: { w: 200, h: 30 },
              children: [],
            },
          },
        ],
      },
      {
        kind: "text",
        id: "sized",
        bind: { value: "sized.text" },
        bindUniversal: { width: "box.w", height: "box.h" },
        position: { x: 1100, y: 400 },
      },
      {
        kind: "text",
        id: "bound-geo",
        bind: {
          value: "bound.text",
          "position.x": "bound.x",
          "position.y": "bound.y",
          "size.w": "bound.w",
          "size.h": "bound.h",
        },
      },
      // 10 — nœud sans kind ni type.
      {
        id: "kindless",
        size: { w: 50, h: 30 },
        position: { x: 1200, y: 680 },
      },
      // 11 — valeur liée à une portée inconnue (placé, sans boundPaths).
      {
        kind: "text",
        id: "unknown-scope",
        bind: { value: "{nope}.name" },
        size: { w: 80, h: 20 },
        position: { x: 1200, y: 640 },
      },
      // 12 — largeur pilotée par une portée inconnue (non placé).
      {
        kind: "text",
        id: "unknown-size",
        bind: { "size.w": "{nope}.w" },
        size: { h: 20 },
        position: { x: 1200, y: 600 },
      },
      // 13 — abscisse pilotée par une portée inconnue (non placé).
      {
        kind: "text",
        id: "unknown-pos",
        bind: { "position.x": "{nope}.x" },
        size: { w: 80, h: 20 },
        position: { y: 560 },
      },
      // 14 — translation pilotée par une portée inconnue (non placé).
      {
        kind: "text",
        id: "unknown-translate",
        bindAnimate: { "transform.translate": "{nope}.pos" },
        size: { w: 80, h: 20 },
        position: { x: 1200, y: 520 },
      },
      // 15 — translation vers une valeur scalaire (non placé).
      {
        kind: "text",
        id: "scalar-translate",
        bindAnimate: { "transform.translate": "ticker.text" },
        size: { w: 80, h: 20 },
        position: { x: 1200, y: 480 },
      },
      // 16 — translation vers un tableau incomplet (non placé).
      {
        kind: "text",
        id: "bad-pos-translate",
        bindAnimate: { "transform.translate": "bad.pos" },
        size: { w: 80, h: 20 },
        position: { x: 1200, y: 440 },
      },
      // 17 — repeat sans bind items.
      {
        kind: "stack",
        id: "edge-a",
        direction: "vertical",
        position: { x: 600, y: 500 },
        size: { w: 200, h: 100 },
        children: [
          {
            kind: "repeat",
            id: "no-bind-repeat",
            scope: "s",
            template: {
              kind: "frame",
              size: { w: 100, h: 30 },
              children: [],
            },
          },
        ],
      },
      // 18 — repeat sans scope.
      {
        kind: "stack",
        id: "edge-b",
        direction: "vertical",
        gap: 0,
        position: { x: 600, y: 620 },
        size: { w: 200, h: 100 },
        children: [
          {
            kind: "repeat",
            id: "no-scope-repeat",
            bind: { items: "scores" },
            template: {
              kind: "frame",
              size: { w: 100, h: 30 },
              children: [],
            },
          },
        ],
      },
      // 19 — repeat dont items pointe vers une portée inconnue.
      {
        kind: "stack",
        id: "edge-c",
        direction: "vertical",
        gap: 0,
        position: { x: 850, y: 500 },
        size: { w: 200, h: 100 },
        children: [
          {
            kind: "repeat",
            id: "bad-items-repeat",
            bind: { items: "{nope}.items" },
            scope: "s",
            template: {
              kind: "frame",
              size: { w: 100, h: 30 },
              children: [],
            },
          },
        ],
      },
      // 20 — repeat sans gabarit.
      {
        kind: "stack",
        id: "edge-d",
        direction: "vertical",
        gap: 0,
        position: { x: 850, y: 620 },
        size: { w: 200, h: 100 },
        children: [
          {
            kind: "repeat",
            id: "no-template-repeat",
            bind: { items: "scores" },
            scope: "s",
          },
        ],
      },
      // 21 — repeat vide (0 instance) puis gabarit sans taille.
      {
        kind: "stack",
        id: "empty-stack",
        direction: "vertical",
        gap: 4,
        position: { x: 1100, y: 500 },
        size: { w: 200, h: 100 },
        children: [
          {
            kind: "repeat",
            id: "empty-repeat",
            bind: { items: "empty" },
            scope: "e",
            template: {
              kind: "frame",
              size: { w: 100, h: 30 },
              children: [],
            },
          },
          {
            kind: "repeat",
            id: "nosize-template-repeat",
            bind: { items: "scores" },
            scope: "s2",
            template: { kind: "frame", children: [] },
          },
        ],
      },
      // 22 — repeat horizontal + frère texte sans bind.
      {
        kind: "stack",
        id: "h-stack",
        direction: "horizontal",
        gap: 6,
        position: { x: 100, y: 680 },
        size: { w: 400, h: 30 },
        children: [
          {
            kind: "repeat",
            id: "h-repeat",
            bind: { items: "hscores" },
            scope: "hs",
            template: {
              kind: "frame",
              size: { w: 100, h: 30 },
              children: [],
            },
          },
          { kind: "text", id: "h-plain", size: { w: 60, h: 20 } },
        ],
      },
      // 23 — cadre sans `children`.
      {
        kind: "frame",
        id: "childless",
        size: { w: 100, h: 50 },
        position: { x: 1200, y: 500 },
      },
      // 24 — stack au gap non numérique.
      {
        kind: "stack",
        id: "bad-gap",
        direction: "vertical",
        gap: "wide",
        position: { x: 1100, y: 620 },
        size: { w: 200, h: 80 },
        children: [
          {
            kind: "text",
            id: "bad-gap-text",
            bind: { value: "gap.text" },
            size: { w: 100, h: 20 },
          },
        ],
      },
      // 25 — stack sans `children`.
      {
        kind: "stack",
        id: "childless-stack",
        direction: "vertical",
        gap: 4,
        position: { x: 1000, y: 620 },
        size: { w: 100, h: 50 },
      },
      // 26 — stack dont l'enfant n'est pas un record.
      {
        kind: "stack",
        id: "mixed-stack",
        direction: "vertical",
        gap: 0,
        position: { x: 900, y: 620 },
        size: { w: 100, h: 50 },
        children: ["not-a-node"],
      },
    ],
  },
  defaults: {
    "__lit.heading": "LIVE ROSTER",
    "ticker.text": "TICKER",
    "ticker.pos": [100, 650],
    "banner.text": "BANNER",
    "caption.text": "CAPTION",
    "broken.text": "BROKEN",
    "first.text": "FIRST",
    "second.text": "SECOND",
    "sized.text": "SIZED",
    "box.w": 120,
    "box.h": 25,
    "bound.text": "BOUND",
    "bound.x": 50,
    "bound.y": 620,
    "bound.w": 150,
    "bound.h": 35,
    "bad.pos": [100],
    empty: [],
    hscores: [{ label: "H1" }, { label: "H2" }],
    logo: "assets/logo.png",
    teams: [
      {
        id: "red",
        name: "RED",
        code: "R",
        players: [
          { id: "r-a", name: "ALICE", score: "11" },
          { id: "r-b", name: "BOB", score: "22" },
          { id: "r-c", name: "CARA", score: "33" },
        ],
      },
      {
        id: "blue",
        name: "BLUE",
        code: "B",
        players: [{ id: "b-d", name: "DANA", score: "44" }],
      },
    ],
    scores: [{ label: "A" }, { label: "B" }],
  },
};

const op = (
  operation: Operation["op"],
  path: string,
  value?: unknown,
): Operation => ({ op: operation, path, value }) as Operation;

const resolve = (
  operations: Operation[],
  projection: NativeCompositionProjection | null = null,
  doc: LSMLDocument | null = document,
  previous: LSMLDocument | null = null,
) => resolveChangedRects(operations, projection, doc, previous);

describe("resolveChangedRects — opérations sur defaults", () => {
  it("résout un texte lié à une clé littérale", () => {
    expect(
      resolve([op("replace", "/defaults/__lit.heading", "EDITED")]),
    ).toEqual([{ x: 28, y: 20, width: 740, height: 30, cls: "text" }]);
  });

  it("résout un texte de ligne de repeat par son index", () => {
    expect(resolve([op("replace", "/defaults/teams/1/name", "BLEU")])).toEqual([
      { x: 38, y: 192, width: 700, height: 24, cls: "text" },
    ]);
    expect(resolve([op("replace", "/defaults/teams/0/name", "ROUGE")])).toEqual(
      [{ x: 38, y: 66, width: 700, height: 24, cls: "text" }],
    );
  });

  it("résout un remplacement d'objet parent vers ses textes liés", () => {
    expect(
      resolve([
        op("replace", "/defaults/teams/1", {
          id: "blue",
          name: "BLEU",
          code: "B",
          players: [],
        }),
      ]),
    ).toEqual([{ x: 38, y: 192, width: 700, height: 24, cls: "text" }]);
  });

  it("ne place pas les lignes d'un repeat imbriqué dans un cadre", () => {
    // La règle de mise en page des instances d'un repeat enfant de cadre
    // est inconnue : aucune position n'est devinée, le hint partira avec
    // le fond seul pour cette opération.
    expect(
      resolve([op("replace", "/defaults/teams/0/players/1/score", "23")]),
    ).toEqual([]);
  });

  it("respecte limit : seule la première instance existe", () => {
    expect(resolve([op("replace", "/defaults/scores/0/label", "A2")])).toEqual([
      { x: 910, y: 25, width: 180, height: 20, cls: "text" },
    ]);
    expect(resolve([op("replace", "/defaults/scores/1/label", "B2")])).toEqual(
      [],
    );
  });

  it("résout la position pilotée par un binding de translation", () => {
    expect(
      resolve([op("replace", "/defaults/ticker.pos", [120, 640])]),
    ).toEqual([{ x: 100, y: 650, width: 300, height: 40, cls: "text" }]);
  });

  it("résout la taille pilotée par bindUniversal", () => {
    expect(resolve([op("replace", "/defaults/box.w", 130)])).toEqual([
      { x: 1100, y: 400, width: 120, height: 25, cls: "text" },
    ]);
  });

  it("résout la géométrie pilotée par bind position/size", () => {
    expect(resolve([op("replace", "/defaults/bound.x", 60)])).toEqual([
      { x: 50, y: 620, width: 150, height: 35, cls: "text" },
    ]);
  });

  it("remplace tout defaults : tous les nœuds liés", () => {
    const rects = resolve([op("replace", "/defaults", {})]);
    expect(rects).toHaveLength(11);
    expect(rects.filter((rect) => rect.cls === "background")).toEqual([
      { x: 28, y: 310, width: 200, height: 100, cls: "background" },
    ]);
    expect(rects).toContainEqual({
      x: 28,
      y: 20,
      width: 740,
      height: 30,
      cls: "text",
    });
  });

  it("ignore les opérations test et les clés hors defaults/layout", () => {
    expect(
      resolve([
        op("test", "/defaults/__lit.heading", "LIVE ROSTER"),
        op("replace", "/scene_id", "other"),
        op("replace", "/x-orion", {}),
      ]),
    ).toEqual([]);
  });

  it("ignore un chemin non-chaîne sans lever", () => {
    expect(
      resolve([
        { op: "replace", path: 42, value: "x" } as unknown as Operation,
      ]),
    ).toEqual([]);
  });
});

describe("resolveChangedRects — opérations sur layout", () => {
  it("résout le nœud visé par une propriété", () => {
    expect(
      resolve([op("replace", "/layout/children/0/children/0/size/w", 700)]),
    ).toEqual([{ x: 28, y: 20, width: 740, height: 30, cls: "text" }]);
  });

  it("résout toutes les instances quand le gabarit change", () => {
    expect(
      resolve([
        op("replace", "/layout/children/0/children/1/template/size/w", 700),
      ]),
    ).toEqual([
      { x: 28, y: 58, width: 740, height: 118, cls: "background" },
      { x: 28, y: 184, width: 740, height: 118, cls: "background" },
    ]);
  });

  it("remplace tout layout : le cadre racine", () => {
    expect(resolve([op("replace", "/layout", {})])).toEqual([
      { x: 0, y: 0, width: 1280, height: 720, cls: "background" },
    ]);
  });

  it("retombe sur l'ancêtre plaçable quand l'enfant ne l'est pas", () => {
    // Texte dans une stack sans direction : seul le rectangle de la
    // stack est prouvable.
    expect(
      resolve([op("replace", "/layout/children/4/children/0/size/w", 90)]),
    ).toEqual([{ x: 0, y: 500, width: 200, height: 100, cls: "background" }]);
    // Texte après un frère sans taille : ses décalages sont improuvables.
    expect(
      resolve([op("replace", "/layout/children/5/children/2/size/w", 90)]),
    ).toEqual([{ x: 300, y: 500, width: 300, height: 100, cls: "background" }]);
    // Gabarit d'un repeat irrésolvable : la stack englobante.
    expect(
      resolve([
        op("replace", "/layout/children/7/children/0/template/size/w", 190),
      ]),
    ).toEqual([{ x: 900, y: 350, width: 200, height: 100, cls: "background" }]);
  });

  it("classe texte un conteneur à bbox texte dominante", () => {
    expect(resolve([op("replace", "/layout/children/3/size/w", 390)])).toEqual([
      { x: 1000, y: 100, width: 400, height: 60, cls: "text" },
    ]);
  });

  it("classe background une image et un conteneur à texte minoritaire", () => {
    expect(
      resolve([op("replace", "/layout/children/0/children/2/src", "b.png")]),
    ).toEqual([{ x: 28, y: 310, width: 200, height: 100, cls: "background" }]);
    expect(resolve([op("replace", "/layout/children/0/size/w", 700)])).toEqual([
      { x: 28, y: 20, width: 744, height: 460, cls: "background" },
    ]);
  });
});

describe("resolveChangedRects — remove, déduplication, bornage", () => {
  it("résout un remove contre le document précédent", () => {
    const previous = structuredClone(document);
    const next = structuredClone(document);
    const content = next.layout as Record<string, unknown>;
    const children = content.children as Array<Record<string, unknown>>;
    const stack = children[0]!;
    stack.children = (stack.children as unknown[]).slice(1);
    expect(
      resolve(
        [op("remove", "/layout/children/0/children/0")],
        null,
        next,
        previous,
      ),
    ).toEqual([{ x: 28, y: 20, width: 740, height: 30, cls: "text" }]);
  });

  it("sans document précédent, un remove ne résout que l'ancêtre restant", () => {
    // Dans le runtime, `document` est le document APRÈS le changement :
    // le nœud supprimé n'y est plus, seul son ancêtre plaçable demeure.
    const next = structuredClone(document);
    const content = next.layout as Record<string, unknown>;
    const children = content.children as Array<Record<string, unknown>>;
    const stack = children[0]!;
    stack.children = (stack.children as unknown[]).slice(1);
    expect(
      resolve([op("remove", "/layout/children/0/children/0")], null, next),
    ).toEqual([{ x: 28, y: 20, width: 744, height: 460, cls: "background" }]);
  });

  it("sans document, seules les suppressions contre le précédent comptent", () => {
    expect(
      resolve(
        [op("remove", "/layout/children/0/children/0")],
        null,
        null,
        document,
      ),
    ).toEqual([{ x: 28, y: 20, width: 740, height: 30, cls: "text" }]);
    expect(
      resolve(
        [op("replace", "/defaults/__lit.heading", "EDITED")],
        null,
        null,
        document,
      ),
    ).toEqual([]);
    expect(resolve([], null, null, null)).toEqual([]);
  });

  it("déduplique les doublons exacts et les rectangles contenus", () => {
    const rects = resolve([
      op("replace", "/defaults/__lit.heading", "A"),
      op("replace", "/defaults/__lit.heading", "B"),
      op("replace", "/layout/children/3/size/w", 390),
      op("replace", "/layout/children/3/children/0/size/w", 370),
    ]);
    // Le texte de caption (380×50) est contenu dans son cadre (400×60),
    // même classe texte : seul le cadre est gardé.
    expect(rects).toEqual([
      { x: 1000, y: 100, width: 400, height: 60, cls: "text" },
      { x: 28, y: 20, width: 740, height: 30, cls: "text" },
    ]);
  });

  it("garde un rectangle contenu quand la classe diffère", () => {
    const rects = resolve([
      op("replace", "/layout/children/0/size/w", 700),
      op("replace", "/defaults/__lit.heading", "A"),
    ]);
    expect(rects).toEqual([
      { x: 28, y: 20, width: 744, height: 460, cls: "background" },
      { x: 28, y: 20, width: 740, height: 30, cls: "text" },
    ]);
  });

  it("borne les rectangles au viewport de la projection", () => {
    const projection: NativeCompositionProjection = {
      coordinateSpace: "global-scene-texels",
      atlasSize: { width: 640, height: 360 },
      width: 640,
      height: 360,
      viewport: { width: 640, height: 360 },
      groups: [],
      surfaces: [],
    };
    const rects = resolve(
      [
        op("replace", "/defaults/__lit.heading", "A"),
        op("replace", "/defaults/banner.text", "B"),
      ],
      projection,
    );
    expect(rects).toEqual([
      { x: 28, y: 20, width: 612, height: 30, cls: "text" },
    ]);
  });

  it("sans projection valide, aucun rectangle n'est émis", () => {
    const projection = {
      coordinateSpace: "global-scene-texels",
      atlasSize: { width: 640, height: 360 },
      width: 640,
      height: 360,
      viewport: { width: Number.NaN, height: 360 },
      groups: [],
      surfaces: [],
    } as unknown as NativeCompositionProjection;
    expect(
      resolve([op("replace", "/defaults/__lit.heading", "A")], projection),
    ).toEqual([]);
  });

  it("sans opération ni layout, rien n'est résolu", () => {
    expect(resolve([])).toEqual([]);
    const noLayout = { ...document, layout: undefined } as LSMLDocument;
    expect(
      resolve([op("replace", "/defaults/__lit.heading", "A")], null, noLayout),
    ).toEqual([]);
  });
});

describe("resolveChangedRects — chemins défensifs", () => {
  it("abandonne les bindings de taille irrésolvables", () => {
    // Index hors bornes dans le tableau des joueurs.
    expect(
      resolve([op("replace", "/defaults/teams/0/players/99/x", 1)]),
    ).toEqual([]);
    // Segment non entier face à un tableau.
    expect(
      resolve([op("replace", "/defaults/teams/0/players/name", "x")]),
    ).toEqual([]);
    // Index négatif.
    expect(
      resolve([op("replace", "/defaults/teams/0/players/-1/x", 1)]),
    ).toEqual([]);
    // Traversée d'un scalaire (le nom d'équipe est une chaîne) : le
    // nœud n'est pas placé — l'opération sur le chemin parent retombe
    // sur le cadre d'équipe (règle d'appariement : chemin parent ou
    // enfant d'un boundPath).
    expect(
      resolve([
        op(
          "replace",
          "/layout/children/0/children/1/template/children/5/size/w",
          90,
        ),
      ]),
    ).toEqual([
      { x: 28, y: 58, width: 740, height: 118, cls: "background" },
      { x: 28, y: 184, width: 740, height: 118, cls: "background" },
    ]);
    // Translation vers un tableau incomplet : le nœud n'est pas placé.
    expect(resolve([op("replace", "/defaults/bad.pos", [120])])).toEqual([]);
  });

  it("place un nœud sans kind ni type (kind vide → background)", () => {
    expect(resolve([op("replace", "/layout/children/10/size/w", 60)])).toEqual([
      { x: 1200, y: 680, width: 50, height: 30, cls: "background" },
    ]);
  });

  it("place un nœud dont le binding de valeur a une portée inconnue", () => {
    expect(resolve([op("replace", "/layout/children/11/size/w", 90)])).toEqual([
      { x: 1200, y: 640, width: 80, height: 20, cls: "text" },
    ]);
  });

  it("retombe sur la racine quand la géométrie est improuvable", () => {
    const root = { x: 0, y: 0, width: 1280, height: 720, cls: "background" };
    // Largeur pilotée par une portée inconnue.
    expect(resolve([op("replace", "/layout/children/12/size/w", 90)])).toEqual([
      root,
    ]);
    // Abscisse pilotée par une portée inconnue.
    expect(
      resolve([op("replace", "/layout/children/13/position/x", 10)]),
    ).toEqual([root]);
    // Translation pilotée par une portée inconnue.
    expect(resolve([op("replace", "/layout/children/14/size/w", 90)])).toEqual([
      root,
    ]);
    // Translation vers une valeur scalaire (pas un tableau).
    expect(resolve([op("replace", "/layout/children/15/size/w", 90)])).toEqual([
      root,
    ]);
    // Translation vers un tableau incomplet ([100] sans y).
    expect(resolve([op("replace", "/layout/children/16/size/w", 90)])).toEqual([
      root,
    ]);
  });

  it("retombe sur la stack quand le repeat est irrésolvable", () => {
    // Sans bind items.
    expect(
      resolve([
        op("replace", "/layout/children/17/children/0/template/size/w", 90),
      ]),
    ).toEqual([{ x: 600, y: 500, width: 200, height: 100, cls: "background" }]);
    // Sans scope.
    expect(
      resolve([
        op("replace", "/layout/children/18/children/0/template/size/w", 90),
      ]),
    ).toEqual([{ x: 600, y: 620, width: 200, height: 100, cls: "background" }]);
    // Items vers une portée inconnue.
    expect(
      resolve([
        op("replace", "/layout/children/19/children/0/template/size/w", 90),
      ]),
    ).toEqual([{ x: 850, y: 500, width: 200, height: 100, cls: "background" }]);
    // Sans gabarit.
    expect(
      resolve([
        op("replace", "/layout/children/20/children/0/template/size/w", 90),
      ]),
    ).toEqual([{ x: 850, y: 620, width: 200, height: 100, cls: "background" }]);
  });

  it("place zéro instance pour un repeat vide, abandonne un gabarit sans taille", () => {
    const stack = {
      x: 1100,
      y: 500,
      width: 200,
      height: 100,
      cls: "background",
    };
    expect(
      resolve([
        op("replace", "/layout/children/21/children/0/template/size/w", 90),
      ]),
    ).toEqual([stack]);
    expect(
      resolve([
        op("replace", "/layout/children/21/children/1/template/size/w", 90),
      ]),
    ).toEqual([stack]);
  });

  it("place les instances d'un repeat horizontal et ses frères", () => {
    expect(
      resolve([
        op("replace", "/layout/children/22/children/0/template/size/w", 90),
      ]),
    ).toEqual([
      { x: 100, y: 680, width: 100, height: 30, cls: "background" },
      { x: 206, y: 680, width: 100, height: 30, cls: "background" },
    ]);
    expect(
      resolve([op("replace", "/layout/children/22/children/1/size/w", 70)]),
    ).toEqual([{ x: 312, y: 680, width: 60, height: 20, cls: "text" }]);
  });

  it("marche sans enfants : cadre sans enfants, gap invalide, stack sans enfants, enfant non-record", () => {
    // Cadre sans `children`.
    expect(resolve([op("replace", "/layout/children/23/size/w", 90)])).toEqual([
      { x: 1200, y: 500, width: 100, height: 50, cls: "background" },
    ]);
    // Stack avec un gap non numérique : enfants non placés.
    expect(
      resolve([op("replace", "/layout/children/24/children/0/size/w", 90)]),
    ).toEqual([{ x: 1100, y: 620, width: 200, height: 80, cls: "background" }]);
    // Stack sans `children`.
    expect(resolve([op("replace", "/layout/children/25/size/w", 90)])).toEqual([
      { x: 1000, y: 620, width: 100, height: 50, cls: "background" },
    ]);
    // Stack dont l'enfant n'est pas un record.
    expect(
      resolve([op("replace", "/layout/children/26/children/0/size/w", 90)]),
    ).toEqual([{ x: 900, y: 620, width: 100, height: 50, cls: "background" }]);
  });

  it("retombe sur la racine pour un chemin layout inexistant, rien sans layout", () => {
    expect(resolve([op("replace", "/layout/children/99/size/w", 90)])).toEqual([
      { x: 0, y: 0, width: 1280, height: 720, cls: "background" },
    ]);
    const noLayout = { ...document, layout: undefined } as LSMLDocument;
    expect(
      resolve([op("replace", "/layout/children/0/size/w", 90)], null, noLayout),
    ).toEqual([]);
  });

  it("abandonne un rectangle aux coordonnées non finies (débordement)", () => {
    const huge = 1e308;
    const overflow: LSMLDocument = {
      lsml: "1.1",
      scene_id: "overflow",
      scene_version: version,
      layout: {
        kind: "frame",
        size: { w: 1280, h: 720 },
        children: [
          {
            kind: "frame",
            position: { x: huge, y: 0 },
            size: { w: 100, h: 100 },
            children: [
              {
                kind: "text",
                id: "huge-text",
                bind: { value: "huge.text" },
                size: { w: 50, h: 20 },
                position: { x: huge, y: 0 },
              },
            ],
          },
          {
            kind: "text",
            id: "ok-text",
            bind: { value: "ok.text" },
            size: { w: 50, h: 20 },
            position: { x: 10, y: 10 },
          },
        ],
      },
      defaults: { "huge.text": "HUGE", "ok.text": "OK" },
    };
    // 1e308 + 1e308 = Infinity : le rectangle est abandonné, pas deviné.
    expect(
      resolve([op("replace", "/defaults/huge.text", "H")], null, overflow),
    ).toEqual([]);
    expect(
      resolve([op("replace", "/defaults/ok.text", "O")], null, overflow),
    ).toEqual([{ x: 10, y: 10, width: 50, height: 20, cls: "text" }]);
  });
});

describe("isSceneCut", () => {
  it("vrai pour document et coordinated, faux sinon", () => {
    expect(isSceneCut("document")).toBe(true);
    expect(isSceneCut("coordinated")).toBe(true);
    expect(isSceneCut("patch")).toBe(false);
    expect(isSceneCut("unchanged")).toBe(false);
    expect(isSceneCut("autre")).toBe(false);
  });
});
