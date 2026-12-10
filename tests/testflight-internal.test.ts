import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { readFile } from "node:fs/promises";
import { ApiError, appleToken, distribute, type Api } from "../scripts/testflight-internal.ts";

const GROUP = { id: "g1", attributes: { name: "Internal Testers", isInternalGroup: true, hasAccessToAllBuilds: false } };

interface Scenario {
  /** processingState seen on each poll; undefined means Apple does not list the build yet. */
  processing?: (string | undefined)[];
  internalStates?: string[];
  groups?: unknown[];
  inGroup?: boolean;
  /** Status codes the add call fails with before it succeeds. */
  addFailures?: number[];
  pollFailures?: number[];
}

function fakeApple(scenario: Scenario = {}) {
  const processing = [...(scenario.processing ?? ["VALID"])];
  const internal = [...(scenario.internalStates ?? ["IN_BETA_TESTING"])];
  const addFailures = [...(scenario.addFailures ?? [])];
  const pollFailures = [...(scenario.pollFailures ?? [])];
  const calls: string[] = [];
  let added = scenario.inGroup ?? false;
  const next = <T>(list: T[]): T => (list.length > 1 ? list.shift()! : list[0]!);

  const api: Api = async (method, path, body) => {
    calls.push(`${method} ${path}`);
    if (path.startsWith("/apps?")) return { data: [{ id: "app1" }] };
    if (path.startsWith("/betaGroups?")) return { data: scenario.groups ?? [GROUP] };
    if (path.startsWith("/builds?filter[betaGroups]")) return { data: added ? [{ id: "b1" }] : [] };
    if (path.startsWith("/builds?filter[app]")) {
      const status = pollFailures.shift();
      if (status) throw new ApiError(status, "busy");
      const state = next(processing);
      return { data: state ? [{ id: "b1", attributes: { processingState: state } }] : [] };
    }
    if (method === "POST" && path === "/betaGroups/g1/relationships/builds") {
      assert.deepEqual(body, { data: [{ type: "builds", id: "b1" }] });
      const status = addFailures.shift();
      if (status) throw new ApiError(status, "not yet");
      added = true;
      return {};
    }
    if (path === "/builds/b1/buildBetaDetail") return { data: { attributes: { internalBuildState: next(internal) } } };
    throw new Error(`unexpected call ${method} ${path}`);
  };
  return { api, calls, isAdded: () => added };
}

function run(apple: ReturnType<typeof fakeApple>) {
  let clock = 0;
  return distribute({
    api: apple.api,
    bundleId: "com.altixcode.omnimail",
    buildNumber: "83",
    timeoutMs: 60_000,
    intervalMs: 10_000,
    now: () => clock,
    sleep: async (ms) => void (clock += ms),
    log: () => {},
  });
}

const adds = (calls: string[]) => calls.filter((c) => c.startsWith("POST")).length;

test("waits until Apple has processed the build before adding it", async () => {
  const apple = fakeApple({ processing: [undefined, "PROCESSING", "PROCESSING", "VALID"] });
  await run(apple);
  assert.equal(apple.isAdded(), true);
  assert.equal(adds(apple.calls), 1);
  const firstAdd = apple.calls.findIndex((c) => c.startsWith("POST"));
  assert.equal(apple.calls.slice(0, firstAdd).filter((c) => c.startsWith("GET /builds?filter[app]")).length, 4);
});

test("retries when Apple refuses the add or is briefly unavailable", async () => {
  const apple = fakeApple({ addFailures: [422, 422, 500], pollFailures: [429, 503] });
  await run(apple);
  assert.equal(apple.isAdded(), true);
  assert.equal(adds(apple.calls), 4);
});

test("waits for the build to be reported as in beta testing", async () => {
  const apple = fakeApple({ internalStates: ["PROCESSING", "READY_FOR_BETA_TESTING", "IN_BETA_TESTING"] });
  await run(apple);
  assert.equal(apple.calls.filter((c) => c.endsWith("/buildBetaDetail")).length, 3);
});

test("does not add a build the group already has", async () => {
  const apple = fakeApple({ inGroup: true });
  await run(apple);
  assert.equal(adds(apple.calls), 0);
});

test("does not add to a group that receives every build", async () => {
  const apple = fakeApple({ groups: [{ ...GROUP, attributes: { ...GROUP.attributes, hasAccessToAllBuilds: true } }] });
  await run(apple);
  assert.equal(adds(apple.calls), 0);
});

test("never removes anything from the group", async () => {
  const apple = fakeApple();
  await run(apple);
  assert.deepEqual(apple.calls.filter((c) => c.startsWith("DELETE")), []);
});

test("fails loudly when testers cannot get the build", async () => {
  await assert.rejects(run(fakeApple({ processing: ["INVALID"] })), /INVALID/);
  await assert.rejects(run(fakeApple({ processing: ["PROCESSING"] })), /Timed out/);
  await assert.rejects(run(fakeApple({ groups: [] })), /no internal/i);
  await assert.rejects(run(fakeApple({ internalStates: ["MISSING_EXPORT_COMPLIANCE"] })), /MISSING_EXPORT_COMPLIANCE/);
  await assert.rejects(run(fakeApple({ addFailures: Array(20).fill(422) })), /Timed out/);
});

test("does not retry a request Apple rejects as unauthorized", async () => {
  const apple = fakeApple({ pollFailures: [401] });
  await assert.rejects(run(apple), /401/);
});

test("signs an App Store Connect token Apple can verify", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const [header, payload, signature] = appleToken({ keyId: "KID", issuerId: "ISS", privateKey: pem }, 1_000_000).split(".");
  const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());
  assert.deepEqual(decode(header!), { alg: "ES256", kid: "KID", typ: "JWT" });
  assert.deepEqual(decode(payload!), { iss: "ISS", iat: 1000, exp: 1600, aud: "appstoreconnect-v1" });
  const signed = Buffer.from(`${header}.${payload}`);
  assert.equal(verify("sha256", signed, { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature!, "base64url")), true);
});

test("CI adds every uploaded iOS build in its own job, and a failure shows", async () => {
  const workflow = await readFile(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8");
  const job = workflow.slice(workflow.indexOf("\n  testflight-internal:"), workflow.indexOf("\n  build-android:"));
  assert.match(job, /needs: build-ios/);
  assert.match(job, /node scripts\/testflight-internal\.ts/);
  assert.match(job, /needs\.build-ios\.outputs\.app_build/);
  assert.doesNotMatch(job, /continue-on-error/);
  assert.doesNotMatch(workflow, /tf_autolink/);
});
