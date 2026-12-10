// @vitest-environment node
import { describe, expect, it } from "vitest";
import { NATIVE_WIRE } from "../../src/server/native-server";
import {
  WIRE,
  acceptsHelloWire,
} from "../../vendor/lsdp-native-browser/src/browser.js";

/**
 * D-15 corrigée (décision Mathias 2026-12-10) : le wire TCP est
 * `lsdp/2.0-tcp`, PAS `lsdp.v2` (valeur du 2026-12-09, renversée).
 * `lsdp/2.0-tcp` contient `/`, invalide comme token de sous-protocole
 * WebSocket (RFC 6455) : le token WS `lsdp.v2-ws` reste donc inchangé
 * (binding JSON texte §4, B1). Fenêtre D-15 FERMÉE (étape 5,
 * 2026-12-10) : seul `lsdp/2.0-tcp` est accepté en entrée ;
 * `lsdp.v2`, `draft2` et `LSDP-TCP/2.0-draft2` sont rejetés.
 */
describe("D-15 wire TCP (correction 2026-12-10, fenêtre fermée étape 5)", () => {
  it("Solar annonce lsdp/2.0-tcp et exige un manifest du même wire", () => {
    expect(NATIVE_WIRE).toBe("lsdp/2.0-tcp");
  });

  it("le client vendored envoie lsdp/2.0-tcp", () => {
    expect(WIRE).toBe("lsdp/2.0-tcp");
  });

  it("le client accepte uniquement le HELLO serveur lsdp/2.0-tcp", () => {
    expect(acceptsHelloWire(WIRE)).toBe(true);
  });

  it("le client rejette les anciens noms transitoires de la fenêtre D-15", () => {
    for (const name of ["lsdp.v2", "LSDP-TCP/2.0-draft2", "draft2"]) {
      expect(acceptsHelloWire(name)).toBe(false);
    }
  });

  it("le client rejette les autres noms", () => {
    for (const name of ["lsdp.v9", "lsdp/2.0", "", "LSDP-TCP/2.0-DRAFT2"]) {
      expect(acceptsHelloWire(name)).toBe(false);
    }
  });
});
