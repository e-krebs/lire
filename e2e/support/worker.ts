import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK } from "jose";
// Miniflare's own classes: outboundService speaks its undici Request and Response.
import { convertV4MiniflareOptions, Miniflare, Response, type Request } from "miniflare";
import { expect, test as base } from "@playwright/test";

// Reserved .test names: every outbound fetch lands in outboundService, and nothing reaches a real
// Access team or NewsBlur.
const TEAM_DOMAIN = "access.test";
const NEWSBLUR_HOST = "https://newsblur.test";
const AUDIENCE = "lire-e2e";
export const OWNER = "owner@example.com";
const USERNAME = "owner";
export const CLIENT_SECRET = "e2e-secret";
export const ACCESS_TOKEN = "access-e2e";
const USER_ID = 42;
const KID = "e2e-key";

type Keys = { privateKey: CryptoKey; publicJwk: JWK };

export const signAccessToken = async ({
  key,
  email = OWNER,
  audience = AUDIENCE,
}: {
  key: CryptoKey;
  email?: string;
  audience?: string;
}): Promise<string> =>
  new SignJWT({ email })
    .setProtectedHeader({ alg: "RS256", kid: KID })
    .setIssuer(`https://${TEAM_DOMAIN}`)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(key);

// Bodies are read eagerly, before the worker's request is gone.
type OutboundCall = {
  url: string;
  body: string;
  cookie: string | null;
  authorization: string | null;
};

const tokenEndpoint = (call: OutboundCall): Response => {
  const form = new URLSearchParams(call.body);
  if (
    form.get("client_id") !== "e2e-client" ||
    form.get("client_secret") !== CLIENT_SECRET ||
    form.get("code") !== "e2e-code"
  ) {
    return Response.json({ error: "invalid_grant" }, { status: 400 });
  }
  return Response.json({ access_token: ACCESS_TOKEN, refresh_token: "refresh-e2e" });
};
const profileEndpoint = (call: OutboundCall): Response => {
  if (call.authorization !== `Bearer ${ACCESS_TOKEN}` || call.cookie !== null)
    return Response.json({}, { status: 401 });
  return Response.json({ code: 1, user_profile: { user_id: USER_ID, username: USERNAME } });
};

type WorkerServer = {
  url: string;
  ownerToken: string;
  privateKey: CryptoKey;
  outbound: OutboundCall[];
};

export const test = base.extend<
  { worker: WorkerServer; workerClientSecret: string },
  { bundle: string; keys: Keys }
>({
  // A test can make the Worker client secret differ from the upstream registration.
  workerClientSecret: [CLIENT_SECRET, { option: true }],
  // Wrangler's own bundler, as the deploy uses; --dry-run stops before any upload.
  bundle: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright reads fixture deps from the pattern
    async ({}, use) => {
      const dir = await mkdtemp(join(tmpdir(), "lire-e2e-worker-"));
      await promisify(execFile)("yarn", ["wrangler", "deploy", "--dry-run", "--outdir", dir], {
        env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
      });
      await use(join(dir, "worker.js"));
      await rm(dir, { recursive: true, force: true });
    },
    { scope: "worker", timeout: 60_000 },
  ],
  keys: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright reads fixture deps from the pattern
    async ({}, use) => {
      const { privateKey, publicKey } = await generateKeyPair("RS256");
      await use({ privateKey, publicJwk: { ...(await exportJWK(publicKey)), kid: KID } });
    },
    { scope: "worker" },
  ],
  // One Miniflare per test, so each starts signed out with in-memory storage.
  worker: async ({ bundle, keys, workerClientSecret }, use) => {
    const outbound: OutboundCall[] = [];
    const unexpected: string[] = [];
    const mf = new Miniflare(
      convertV4MiniflareOptions({
        host: "127.0.0.1",
        port: 0,
        modules: true,
        scriptPath: bundle,
        // The bundle sits outside the repo, and workerd refuses module paths that climb out of it.
        modulesRoot: dirname(bundle),
        // Mirrors wrangler.toml.
        compatibilityDate: "2025-01-01",
        durableObjects: { NEWSBLUR_AUTH: { className: "NewsblurAuth", useSQLite: true } },
        bindings: {
          NEWSBLUR_HOST,
          NEWSBLUR_OAUTH_CLIENT_ID: "e2e-client",
          NEWSBLUR_OAUTH_CLIENT_SECRET: workerClientSecret,
          ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
          ACCESS_AUD: AUDIENCE,
          ACCESS_ALLOWED_EMAIL: OWNER,
        },
        outboundService: async (request: Request) => {
          if (request.url === `https://${TEAM_DOMAIN}/cdn-cgi/access/certs`) {
            return Response.json({ keys: [keys.publicJwk] });
          }
          const endpoint = new URL(request.url);
          if (endpoint.origin === NEWSBLUR_HOST) {
            const call: OutboundCall = {
              url: request.url,
              body: await request.clone().text(),
              cookie: request.headers.get("Cookie"),
              authorization: request.headers.get("Authorization"),
            };
            if (endpoint.pathname === "/oauth/token" && request.method === "POST") {
              outbound.push(call);
              return tokenEndpoint(call);
            }
            if (endpoint.pathname === "/social/load_user_profile" && request.method === "GET") {
              outbound.push(call);
              return profileEndpoint(call);
            }
            if (endpoint.pathname === "/reader/feeds" && request.method === "GET") {
              return Response.json({ share_ext_token: "demo0000", feeds: [], folders: [] });
            }
          }
          unexpected.push(`${request.method} ${request.url}`);
          return new Response("unexpected outbound fetch", { status: 599 });
        },
      }),
    );
    try {
      const url = (await mf.ready).origin;
      const ownerToken = await signAccessToken({ key: keys.privateKey });
      await use({ url, ownerToken, privateKey: keys.privateKey, outbound });
    } finally {
      await mf.dispose();
    }
    expect(unexpected, "unexpected outbound fetches").toEqual([]);
  },
});

export { expect };
