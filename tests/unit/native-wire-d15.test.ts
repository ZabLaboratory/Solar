// @vitest-environment node
import { describe, expect, it } from "vitest";
import { NATIVE_WIRE } from "../../src/server/native-server";
import {
  WIRE,
  WIRE_LEGACY,
  WIRE_SECTION3,
} from "../../vendor/lsdp-native-browser/src/browser.js";

/**
 * D-15 tranchée (chantier 2/7, 2026-12-09) : valeur unique `lsdp.v2`
 * pour le champ HELLO `wire` du binding TCP. La valeur `lsdp/2.0-tcp`
 * de la spec §3 l.139 était un erratum (corrigé côté
 * `lumencast-protocol`, branche `Anaïs-Recherche-lsdp-2-wire-d15`) ;
 * D-15, D-1, l'ADR 0001 Accepted, le tableau §2 et le titre du §3
 * disent tous `lsdp.v2`. Les deux autres noms ne sont acceptés qu'en
 * entrée, pendant la fenêtre D-15 (marqueur D15-WINDOW) ; leur retrait
 * est l'étape 5 du plan de fenêtre (ADR-003).
 */
describe("D-15 wire unique (chantier 2/7)", () => {
  it("Solar annonce lsdp.v2 et exige un manifest lsdp.v2", () => {
    expect(NATIVE_WIRE).toBe("lsdp.v2");
  });

  it("le client vendored envoie lsdp.v2", () => {
    expect(WIRE).toBe("lsdp.v2");
  });

  it("les noms transitoires restent distincts de la valeur gelée", () => {
    expect(WIRE_SECTION3).toBe("lsdp/2.0-tcp");
    expect(WIRE_LEGACY).toBe("LSDP-TCP/2.0-draft2");
    expect(new Set([WIRE, WIRE_SECTION3, WIRE_LEGACY]).size).toBe(3);
  });
});
