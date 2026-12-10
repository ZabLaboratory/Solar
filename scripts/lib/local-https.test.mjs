// node:test — local self-signed HTTPS helper (no Playwright, no Prism).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { get } from "node:https";
import {
  certMtimes,
  createLocalHttpsServer,
  ensureLocalHttpsCert,
} from "./local-https.mjs";

const fetchOk = (url) =>
  new Promise((resolvePromise, reject) => {
    get(url, { rejectUnauthorized: false }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () =>
        resolvePromise({
          status: res.statusCode,
          body: Buffer.concat(chunks).toString(),
        }),
      );
    }).on("error", reject);
  });

test("mints a cached 127.0.0.1/localhost cert and serves HTTPS", async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "solar-local-https-"));
  const first = ensureLocalHttpsCert(cacheDir);
  assert.match(first.cert.toString(), /BEGIN CERTIFICATE/);
  assert.match(first.key.toString(), /BEGIN PRIVATE KEY/);

  // SAN covers the loopback address and localhost.
  const san = execFileSync(
    "openssl",
    ["x509", "-in", first.certPath, "-noout", "-ext", "subjectAltName"],
    { encoding: "utf8" },
  );
  assert.match(san, /IP Address:127\.0\.0\.1/);
  assert.match(san, /DNS:localhost/);

  // Second call reuses the cached pair (no regeneration).
  const before = certMtimes(cacheDir);
  const second = ensureLocalHttpsCert(cacheDir);
  assert.deepEqual(certMtimes(cacheDir), before);
  assert.equal(second.certPath, first.certPath);
  assert.equal(second.keyPath, first.keyPath);

  // The server answers over HTTPS with the self-signed cert.
  const server = createLocalHttpsServer(cacheDir, (_req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("fixture-ok");
  });
  await new Promise((resolveListen) =>
    server.listen(0, "127.0.0.1", resolveListen),
  );
  try {
    const { port } = server.address();
    const { status, body } = await fetchOk(`https://127.0.0.1:${port}/x.png`);
    assert.equal(status, 200);
    assert.equal(body, "fixture-ok");
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose));
  }
});
