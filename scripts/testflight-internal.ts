// Makes an uploaded iOS build installable by the internal TestFlight testers.
//
// An upload is not availability: the internal group does not receive every build,
// and Apple refuses to add one (422) while it is still processing, which can take
// many minutes. So this waits, adds, and then confirms what Apple reports.
//
//   node scripts/testflight-internal.ts <buildNumber>
//
// Needs APP_STORE_CONNECT_API_KEY_ID, _ISSUER and _CONTENT in the environment.
// It only ever adds; older builds stay in the group.

import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";

const BASE = "https://api.appstoreconnect.apple.com/v1";
const DEAD_STATES = new Set(["MISSING_EXPORT_COMPLIANCE", "PROCESSING_EXCEPTION", "EXPIRED"]);

export class ApiError extends Error {
  status: number;
  constructor(status: number, detail: string) {
    super(`App Store Connect ${status}: ${detail}`);
    this.status = status;
  }
}

export type Api = (method: "GET" | "POST", path: string, body?: unknown) => Promise<any>;

export interface Credentials {
  keyId: string;
  issuerId: string;
  privateKey: string;
}

export function appleToken({ keyId, issuerId, privateKey }: Credentials, nowMs: number): string {
  const iat = Math.floor(nowMs / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const head = encode({ alg: "ES256", kid: keyId, typ: "JWT" });
  const payload = encode({ iss: issuerId, iat, exp: iat + 600, aud: "appstoreconnect-v1" });
  const signature = sign("sha256", Buffer.from(`${head}.${payload}`), {
    key: createPrivateKey(privateKey),
    dsaEncoding: "ieee-p1363",
  });
  return `${head}.${payload}.${signature.toString("base64url")}`;
}

/** Worth another try: Apple busy or not ready yet, or the network dropped. */
function isTransient(error: unknown): boolean {
  if (error instanceof ApiError) return [409, 422, 429].includes(error.status) || error.status >= 500;
  return error instanceof Error && (error.name === "TimeoutError" || error.message === "fetch failed");
}

export interface DistributeOptions {
  api: Api;
  bundleId: string;
  buildNumber: string;
  timeoutMs: number;
  intervalMs: number;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  log: (message: string) => void;
}

export async function distribute(options: DistributeOptions): Promise<void> {
  const { api, bundleId, buildNumber, timeoutMs, intervalMs, now, sleep, log } = options;
  const deadline = now() + timeoutMs;

  /** Repeats `attempt` until it returns a value, within one deadline for the whole run. */
  async function until<T>(what: string, attempt: () => Promise<T | undefined>): Promise<T> {
    let last = "";
    for (;;) {
      try {
        const result = await attempt();
        if (result !== undefined) return result;
      } catch (error) {
        if (!isTransient(error)) throw error;
        last = (error as Error).message;
        log(`${what}: ${last}`);
      }
      if (now() >= deadline) throw new Error(`Timed out waiting for ${what}. ${last}`.trim());
      await sleep(intervalMs);
    }
  }

  const appId = await until("the app record", async () => {
    const { data } = await api("GET", `/apps?filter[bundleId]=${encodeURIComponent(bundleId)}`);
    if (!data[0]) throw new Error(`No app in App Store Connect for ${bundleId}`);
    return data[0].id as string;
  });

  const group = await until("the internal group", async () => {
    const { data } = await api("GET", `/betaGroups?filter[app]=${appId}`);
    const internal = data.find((g: any) => g.attributes.isInternalGroup);
    if (!internal) throw new Error(`${bundleId} has no internal TestFlight group`);
    return internal;
  });

  const buildId = await until(`Apple to process build ${buildNumber}`, async () => {
    const query = `/builds?filter[app]=${appId}&filter[version]=${encodeURIComponent(buildNumber)}`;
    const { data } = await api("GET", `${query}&sort=-uploadedDate&limit=1`);
    const state = data[0]?.attributes.processingState;
    if (state === "VALID") return data[0].id as string;
    if (state === "FAILED" || state === "INVALID") throw new Error(`Apple marked build ${buildNumber} ${state}`);
    log(`Build ${buildNumber}: ${state ?? "not listed yet"}`);
    return undefined;
  });

  if (!group.attributes.hasAccessToAllBuilds) {
    await until(`build ${buildNumber} to join ${group.attributes.name}`, async () => {
      const filter = `filter[betaGroups]=${group.id}&filter[app]=${appId}&filter[version]=${encodeURIComponent(buildNumber)}`;
      const { data } = await api("GET", `/builds?${filter}`);
      if (data.length === 0) {
        await api("POST", `/betaGroups/${group.id}/relationships/builds`, { data: [{ type: "builds", id: buildId }] });
      }
      return true;
    });
  }

  await until(`build ${buildNumber} to be in beta testing`, async () => {
    const { data } = await api("GET", `/builds/${buildId}/buildBetaDetail`);
    const state = data.attributes.internalBuildState as string;
    if (state === "IN_BETA_TESTING") return state;
    if (DEAD_STATES.has(state)) throw new Error(`Build ${buildNumber} cannot be tested: ${state}`);
    log(`Build ${buildNumber}: ${state}`);
    return undefined;
  });
  log(`Build ${buildNumber} is available to ${group.attributes.name}.`);
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

async function main(buildNumber: string | undefined): Promise<void> {
  if (!buildNumber) throw new Error("Usage: node scripts/testflight-internal.ts <buildNumber>");
  const credentials: Credentials = {
    keyId: requireEnv("APP_STORE_CONNECT_API_KEY_ID"),
    issuerId: requireEnv("APP_STORE_CONNECT_API_KEY_ISSUER"),
    privateKey: requireEnv("APP_STORE_CONNECT_API_KEY_CONTENT"),
  };
  const appJson = JSON.parse(readFileSync(new URL("../app.json", import.meta.url), "utf8"));

  const api: Api = async (method, path, body) => {
    const response = await fetch(`${BASE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${appleToken(credentials, Date.now())}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await response.text();
    if (!response.ok) throw new ApiError(response.status, text.slice(0, 500));
    return text ? JSON.parse(text) : {};
  };

  await distribute({
    api,
    bundleId: appJson.expo.ios.bundleIdentifier,
    buildNumber,
    timeoutMs: 45 * 60_000,
    intervalMs: 30_000,
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log: (message) => console.log(message),
  });
}

if (process.argv[1]?.endsWith("testflight-internal.ts")) {
  main(process.argv[2]).catch((error: Error) => {
    console.error(`::error::${error.message}`);
    process.exit(1);
  });
}
