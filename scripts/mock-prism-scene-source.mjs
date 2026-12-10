// Mock Prism scene source (Bastion B8 local replay).
//
// Serves the decision-A HTTP contract from
// `docs/development/prism-scene-source.md` on loopback, so Solar's real
// adapter (`fetchPrismRegistry`, `prismSceneResolver`, the
// `OrionSceneControl` consumer) can be exercised over real HTTP instead
// of an injected fetch:
//
// - `GET /scene-registry` — registry v1 JSON (`validateRegistry` shape).
// - `GET /scenes/{scene_id}?version={scene_version}` — raw LSML JSON
//   bytes for the exact revision, 404 when unknown.
//
// The mock is deliberately dumb: it serves exactly the scenes it was
// constructed with and nothing else. It is not Prism, and a pass here
// does not close B8 — see `docs/runbooks/bastion-b2-b8-evidence.md`.
import { createServer as createHttpServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Start the mock Prism scene source. Options:
 * - port (0 = ephemeral), registry (v1 object, served verbatim),
 *   documents: Map / object `scene_id` -> `scene_version` -> LSML object,
 *   failRegistryWith (status to answer instead of the registry),
 *   failScenesWith (status to answer instead of bundles).
 * Returns { baseUrl, port, requests, down(), up(), stop() }.
 */
export function startMockPrismSceneSource(options = {}) {
  const registry = options.registry ?? {
    version: 1,
    lanes: {
      program: { target: "scene" },
      preview: { target: "solar/preview" },
    },
    scenes: {},
    counterKey: "__mock.counter",
    counterTotal: 1,
  };
  const documents = options.documents ?? {};
  let down = false;
  const requests = [];
  const server = createHttpServer((req, res) => {
    requests.push({ method: req.method, url: req.url, at: Date.now() });
    const sendJson = (status, body) => {
      const bytes = Buffer.from(JSON.stringify(body));
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(bytes);
    };
    if (down) {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ code: "MOCK_PRISM_DOWN" }));
      return;
    }
    const url = new URL(req.url, "http://prism.mock");
    if (req.method === "GET" && url.pathname === "/scene-registry") {
      if (options.failRegistryWith) {
        sendJson(options.failRegistryWith, { code: "MOCK_REGISTRY_FAILURE" });
        return;
      }
      sendJson(200, registry);
      return;
    }
    const sceneMatch = /^\/scenes\/([^/]+)$/.exec(url.pathname);
    if (req.method === "GET" && sceneMatch) {
      if (options.failScenesWith) {
        sendJson(options.failScenesWith, { code: "MOCK_SCENES_FAILURE" });
        return;
      }
      const sceneId = decodeURIComponent(sceneMatch[1]);
      const version = url.searchParams.get("version");
      const document = documents[sceneId]?.[version];
      if (!document) {
        sendJson(404, { code: "UNKNOWN_SCENE", scene_id: sceneId });
        return;
      }
      sendJson(200, document);
      return;
    }
    sendJson(404, { code: "ROUTE_NOT_FOUND" });
  });
  return new Promise((resolvePromise, reject) => {
    server.listen(options.port ?? 0, "127.0.0.1", () => {
      const address = server.address();
      resolvePromise({
        baseUrl: `http://127.0.0.1:${address.port}`,
        port: address.port,
        requests,
        down: () => {
          down = true;
        },
        up: () => {
          down = false;
        },
        stop: () =>
          new Promise((done) => {
            server.close(() => done());
          }),
      });
    });
    server.on("error", reject);
  });
}

// CLI: serve a mock Prism scene source for manual replay / the PC
// procedure. Serves an empty registry (no scenes) unless --registry
// points at a JSON file. Prints { baseUrl, port } and stays alive.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = new Map();
  for (let i = 2; i < process.argv.length; i += 2)
    args.set(process.argv[i], process.argv[i + 1]);
  const { readFileSync } = await import("node:fs");
  const registry = args.get("--registry")
    ? JSON.parse(readFileSync(args.get("--registry"), "utf8"))
    : undefined;
  const documents = args.get("--documents")
    ? JSON.parse(readFileSync(args.get("--documents"), "utf8"))
    : {};
  const mock = await startMockPrismSceneSource({
    port: Number(args.get("--port") ?? 0),
    registry,
    documents,
  });
  console.log(JSON.stringify({ baseUrl: mock.baseUrl, port: mock.port }, null, 2));
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => void mock.stop().then(() => process.exit(0)));
}
