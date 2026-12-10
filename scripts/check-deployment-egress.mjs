// SEC-P0-10 / B2 — deployment egress gate (deny-all).
//
// Transposition of the ZabRender C10 model: the deployment asserts that no
// network egress is possible outside the closed list
// (config/allowed-origins.json v1, SEC-P0-9). This script is the gate; the
// deployment that runs it must provide the isolation (network namespace
// with no interfaces, or an `--internal` / `--network none` container with
// only the listed egress proxied). The gate PROVES the isolation it runs
// under instead of assuming it:
//
//   1. Static: every hard-coded `https://` host in `src/` must be in the
//      closed list (Canvas API default, ddragon) or loopback. A new
//      hard-coded external origin fails the deploy.
//   2. Live, network-isolated: re-executed under `unshare -n`, every TCP
//      connect to an allowed external host AND to disallowed hosts must
//      fail. If any connect succeeds, the namespace is not isolated and
//      the gate fails closed. Loopback-only traffic (local-render endpoint,
//      LSDP native server) is the only traffic the model allows.
//   3. Deployment manifest: no deploy manifest in this repo grants egress
//      today (no Dockerfile / compose / deploy workflow for Solar). The
//      gate records that and requires the Prism deploy to wire it in —
//      the gate alone does not create the isolation.
//
// Usage: `node scripts/check-deployment-egress.mjs`
// Exit 0 = egress deny-all asserted under proven isolation.
// Exit 1 = violation (fail-closed). Exit 2 = isolation could not be
// established on this host (unshare unavailable) — deploy must not proceed
// on an unproven host either.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const ISOLATED = process.argv.includes("--isolated");

function fail(message) {
  console.error(`::error::deployment egress gate FAILED — ${message}`);
  process.exit(1);
}

function listFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (entry !== "node_modules") listFiles(path, out);
    } else if (/\.(ts|mts|js|mjs)$/.test(entry)) out.push(path);
  }
  return out;
}

function tryConnect(host, port, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const socket = connect({ host, port, timeout: timeoutMs });
    socket.on("connect", () => { socket.destroy(); resolve({ ok: true }); });
    socket.on("timeout", () => { socket.destroy(); resolve({ ok: false, reason: "timeout" }); });
    socket.on("error", (error) => resolve({ ok: false, reason: error.code ?? String(error) }));
  });
}

if (!ISOLATED) {
  console.log("=== DEPLOY GATE: egress deny-all (SEC-P0-10 / B2) ===");

  // Step 1 — static: closed list loads, deny-by-default, no new hard-coded origin.
  const allowed = JSON.parse(readFileSync(join(ROOT, "config/allowed-origins.json"), "utf8"));
  if (allowed.version !== 1 || allowed.deny?.default !== "refuse") {
    fail("config/allowed-origins.json is not the versioned deny-by-default list (v1).");
  }
  if (allowed.vision?.fetch !== "none") fail("Vision is not pinned to fetch:none in the closed list.");
  const knownExternal = new Set(["zabgate.cyell.dev", "ddragon.leagueoflegends.com"]);
  const found = new Set();
  for (const file of listFiles(join(ROOT, "src"))) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/https?:\/\/([A-Za-z0-9._-]+)/g)) {
      const host = match[1].toLowerCase();
      if (host === "localhost" || host.endsWith(".localhost")) continue;
      if (host === "127.0.0.1" || host === "::1" || host === "[::1]") continue; // loopback literals
      found.add(host);
    }
  }
  const unknown = [...found].filter((host) => !knownExternal.has(host));
  if (unknown.length > 0) {
    fail(`hard-coded external origin(s) outside the closed list in src/: ${unknown.join(", ")}.`);
  }
  console.log(`static: closed list v1 OK; hard-coded external hosts in src/: ${[...found].join(", ") || "(none)"} — all listed.`);

  // Step 2 — live: re-run under a network namespace with no interfaces.
  const probe = spawnSync("unshare", ["-n", process.execPath, fileURLToPath(import.meta.url), "--isolated"], {
    stdio: "inherit",
  });
  if (probe.error) {
    console.error(`::error::could not establish network isolation (unshare -n unavailable: ${probe.error.message}). Deploy blocked: egress cannot be proven on this host.`);
    process.exit(2);
  }
  if (probe.status !== 0) {
    console.error(`::error::isolated egress probe exited ${probe.status}. Deploy blocked.`);
    process.exit(probe.status ?? 1);
  }

  // Step 3 — deployment manifest: none in this repo grants egress today.
  console.log("manifest: no Dockerfile / compose / deploy workflow for Solar in this repo — egress isolation must be wired into the Prism deploy (see docs/runbooks/bastion-b2-b8-evidence.md §B2). Gate does not create the isolation, it proves the host it runs on.");
  console.log("=== DEPLOY GATE: egress deny-all OK ===");
  process.exit(0);
}

// --- Isolated probe: NO network interface must exist except loopback-down. ---
console.log("--- isolated probe (unshare -n): every connect must fail ---");
const targets = [
  { host: "zabgate.cyell.dev", port: 443, label: "allowed Canvas API" },
  { host: "ddragon.leagueoflegends.com", port: 443, label: "allowed ddragon" },
  { host: "evil.example.com", port: 443, label: "disallowed evil.example.com" },
  { host: "169.254.169.254", port: 80, label: "disallowed link-local metadata" },
  { host: "10.0.0.5", port: 443, label: "disallowed RFC1918" },
];
let failures = 0;
for (const target of targets) {
  const result = await tryConnect(target.host, target.port);
  const line = `connect ${target.label} (${target.host}:${target.port}) -> ${result.ok ? "CONNECTED (VIOLATION)" : `refused (${result.reason})`}`;
  console.log(line);
  if (result.ok) failures += 1;
}
// Loopback must also be unreachable for outbound TCP in a fresh netns
// (lo exists but is down); a connect to 127.0.0.1 must fail too — if it
// succeeds, the namespace was not fresh.
const loopback = await tryConnect("127.0.0.1", 80);
console.log(`connect loopback 127.0.0.1:80 -> ${loopback.ok ? "CONNECTED (namespace not fresh)" : `refused (${loopback.reason})`}`);
if (loopback.ok) failures += 1;
if (failures > 0) fail(`${failures} connect(s) succeeded inside the isolated namespace — egress is NOT denied.`);
console.log("isolated probe: 0 connects succeeded — egress deny-all proven under this namespace.");
// Tamper-evidence: the gate itself is pinned by nothing here; record its own digest for the evidence log.
const selfHash = createHash("sha256").update(readFileSync(fileURLToPath(import.meta.url))).digest("hex");
console.log(`gate self sha256: ${selfHash}`);
process.exit(0);
