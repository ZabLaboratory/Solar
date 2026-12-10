// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  NATIVE_WIRE,
  NATIVE_WIRE_ACCEPTED,
} from "../../src/server/native-server";
import {
  WIRE,
  WIRE_DRAFT2,
  WIRE_LEGACY,
  WIRE_PREVIOUS,
  acceptsHelloWire,
} from "../../vendor/lsdp-native-browser/src/browser.js";

/**
 * D-15 corrigée (décision Mathias 2026-12-10) : le wire TCP est
 * `lsdp/2.0-tcp`, PAS `lsdp.v2` (valeur du 2026-12-09, renversée).
 * `lsdp/2.0-tcp` contient `/`, invalide comme token de sous-protocole
 * WebSocket (RFC 6455) : le token WS `lsdp.v2-ws` reste donc inchangé
 * (binding JSON texte §4, B1). En entrée, pendant la fenêtre D-15
 * (D15-WINDOW), `lsdp.v2`, `draft2` et `LSDP-TCP/2.0-draft2` restent
 * acceptés ; leur retrait est l'étape 5 du plan de fenêtre (ADR-003).
 */
describe("D-15 wire TCP (correction 2026-12-10)", () => {
  it("Solar annonce lsdp/2.0-tcp et exige un manifest du même wire", () => {
    expect(NATIVE_WIRE).toBe("lsdp/2.0-tcp");
  });

  it("le client vendored envoie lsdp/2.0-tcp", () => {
    expect(WIRE).toBe("lsdp/2.0-tcp");
  });

  it("les noms transitoires restent distincts de la valeur annoncée", () => {
    expect(WIRE_PREVIOUS).toBe("lsdp.v2");
    expect(WIRE_LEGACY).toBe("LSDP-TCP/2.0-draft2");
    expect(WIRE_DRAFT2).toBe("draft2");
    expect(new Set([WIRE, WIRE_PREVIOUS, WIRE_LEGACY, WIRE_DRAFT2]).size).toBe(
      4,
    );
  });

  it("le client accepte les HELLO serveur transitoires, refuse les autres", () => {
    for (const name of [WIRE, WIRE_PREVIOUS, WIRE_LEGACY, WIRE_DRAFT2]) {
      expect(acceptsHelloWire(name)).toBe(true);
    }
    for (const name of ["lsdp.v9", "lsdp/2.0", "", "LSDP-TCP/2.0-DRAFT2"]) {
      expect(acceptsHelloWire(name)).toBe(false);
    }
  });

  it("le serveur accepte les mêmes noms en entrée (manifest)", () => {
    expect([...NATIVE_WIRE_ACCEPTED]).toEqual([
      "lsdp/2.0-tcp",
      "lsdp.v2",
      "LSDP-TCP/2.0-draft2",
      "draft2",
    ]);
  });
});
