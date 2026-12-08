// Solar host LSDP throughput on Linux: applies N counter mutations through
// the real lsdpd binary + SolarReceptionServer + BrowserLSDP, measures
// applied mutations/s. Same scene and same counter key as the Vision runs.
// Usage: node solar-lsdp-throughput.mjs <lsdpd-bin> <scene.lsmlz> <count>
import { readFile } from "node:fs/promises";
import { unzipSync, strFromU8 } from "fflate";
import { randomBytes } from "node:crypto";
import { startNative, readNative, nativeTreeHash } from "./native-lsdp-tools.mjs";
import { BrowserLSDP } from "../vendor/lsdp-native-browser/src/browser.js";

const [bin, scenePath, countArg] = process.argv.slice(2);
const N = Number(countArg ?? 300);
const seed = JSON.parse(strFromU8(unzipSync(await readFile(scenePath))["scene.lsml"]));
const native = await startNative(bin, seed, "http://127.0.0.1:8099");
const writer = new BrowserLSDP(native.url);
const reader = new BrowserLSDP(native.url);
try {
  await Promise.all([writer.ready, reader.ready]);
  let baseline = await readNative(reader);
  let pendingResolve;
  reader.options.onTransaction = async (event) => {
    if (event.kind === "applied_change") {
      // The only op we send is replace /defaults/<key>; apply it locally
      // and recompute the normative hash, exactly like test-native-lsdp.mjs.
      for (const op of event.mutation.operations) {
        if (op.op === "replace" && op.path.startsWith("/defaults/")) {
          baseline.state.defaults[op.path.slice("/defaults/".length)] = op.value;
        }
      }
      baseline = { state: baseline.state, stateHash: nativeTreeHash(baseline.state) };
      pendingResolve?.(event);
    }
    return { level: "applied", transactionId: event.mutation.id };
  };
  await reader.transaction({ kind: "subscribe", target: "scene", stateHash: baseline.stateHash });
  const key = "__lit.text.text_msxz43eh_1";
  const t0 = process.hrtime.bigint();
  let applied = 0;
  for (let i = 1; i <= N; i++) {
    const id = randomBytes(16).toString("hex");
    const observed = new Promise((resolve, reject) => {
      pendingResolve = resolve;
      setTimeout(() => reject(new Error(`no applied_change for mutation ${i}`)), 10_000);
    });
    const receipt = await Promise.all([
      writer.transaction({
        format: "lsdp.apply/1", id, target: "scene",
        beforeHash: baseline.stateHash,
        operations: [{ op: "replace", path: `/defaults/${key}`, value: `${String(i).padStart(4, "0")}/0512` }],
        require: "applied",
      }),
      observed,
    ]).then(([r]) => r);
    if (receipt?.level !== "applied") throw new Error(`mutation ${i} not applied: ${JSON.stringify(receipt)}`);
    applied++;
  }
  const wallMs = Number(process.hrtime.bigint() - t0) / 1e6;
  const final = await readNative(reader);
  const expected = `${String(N).padStart(4, "0")}/0512`;
  const ok = final.state?.defaults?.[key] === expected && final.stateHash === baseline.stateHash;
  console.log(JSON.stringify({
    verdict: ok ? "PASS" : "FAIL", applied, count: N, wallMs: +wallMs.toFixed(1),
    mutationsPerS: +(applied / (wallMs / 1000)).toFixed(1),
    finalCounter: final.state?.defaults?.[key], expected,
    stateHash: final.stateHash, localHash: baseline.stateHash,
  }, null, 2));
  if (!ok) process.exit(1);
} finally {
  reader.close(); writer.close(); await native.stop();
}
