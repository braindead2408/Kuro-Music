import { env } from "cloudflare:workers";
import { cookies } from "next/headers";

export const SESSION_COOKIE_NAME = "kuro_dash_session";
const SESSION_TTL_SEC = 30 * 86400;

interface WorkerSecretsEnv {
  UPDATE_SECRET?: string;
  DASHBOARD_SECRET?: string;
}

function getConfiguredSecrets(): string[] {
  const e = env as unknown as WorkerSecretsEnv;
  const list: string[] = [];
  if (typeof e.DASHBOARD_SECRET === "string" && e.DASHBOARD_SECRET.trim()) {
    list.push(e.DASHBOARD_SECRET.trim());
  }
  if (typeof e.UPDATE_SECRET === "string" && e.UPDATE_SECRET.trim()) {
    list.push(e.UPDATE_SECRET.trim());
  }
  return list;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

export async function verifySecretToken(provided: string): Promise<boolean> {
  const candidate = provided.trim();
  if (!candidate) return false;
  const secrets = getConfiguredSecrets();
  if (secrets.length === 0) return false;

  const enc = new TextEncoder();
  const candDigest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(candidate)));
  for (const secret of secrets) {
    const secDigest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(secret)));
    if (constantTimeEqual(candDigest, secDigest)) {
      return true;
    }
  }
  return false;
}

async function getHmacKey(): Promise<CryptoKey | null> {
  const secrets = getConfiguredSecrets();
  const root = secrets[0];
  if (!root) return null;
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    "raw",
    enc.encode(`kuro-dash-hmac:${root}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function createSessionCookieValue(): Promise<string | null> {
  const key = await getHmacKey();
  if (!key) return null;
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const payload = String(exp);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return `${payload}.${bytesToHex(new Uint8Array(sig))}`;
}

export async function verifySessionCookieValue(raw: string | undefined): Promise<boolean> {
  if (!raw || !raw.includes(".")) return false;
  const [payload, hexSig] = raw.split(".", 2);
  if (!payload || !hexSig || !/^\d+$/.test(payload) || !/^[0-9a-f]+$/i.test(hexSig)) {
    return false;
  }
  const exp = Number(payload);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const key = await getHmacKey();
  if (!key) return false;

  const expectedSig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload))
  );
  const providedSig = new Uint8Array(hexSig.length / 2);
  for (let i = 0; i < providedSig.length; i += 1) {
    providedSig[i] = Number.parseInt(hexSig.slice(i * 2, i * 2 + 2), 16);
  }
  return constantTimeEqual(expectedSig, providedSig);
}

export async function isDashboardAuthenticated(): Promise<boolean> {
  try {
    const store = await cookies();
    const token = store.get(SESSION_COOKIE_NAME)?.value;
    return await verifySessionCookieValue(token);
  } catch {
    return false;
  }
}

export function hasAuthSecretConfigured(): boolean {
  return getConfiguredSecrets().length > 0;
}
