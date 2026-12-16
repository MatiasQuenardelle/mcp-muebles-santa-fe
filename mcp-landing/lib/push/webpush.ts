// Copiado de zapia-cloudflare (src/lib/web-push.ts), el panel de Nubera, donde
// está probado contra el vector del RFC 8291. Sin dependencias: solo WebCrypto.

/**
 * Web Push sent straight from the Worker, with WebCrypto only (the `web-push` package needs
 * Node's https/crypto and doesn't run on Workers).
 *
 * - Payload encryption: RFC 8291 (aes128gcm content coding, RFC 8188).
 * - Server identity: VAPID, RFC 8292 (an ES256 JWT signed with our private key).
 *
 * Keys are base64url: VAPID_PUBLIC_KEY is the raw 65-byte P-256 point the browser gets as
 * `applicationServerKey`; VAPID_PRIVATE_KEY is the 32-byte private scalar `d`.
 * Generate a pair with `node scripts/vapid-keys.mjs`.
 */

export interface PushSubscriptionKeys {
  endpoint: string;
  /** Browser's public key (base64url, 65 bytes uncompressed P-256). */
  p256dh: string;
  /** Auth secret (base64url, 16 bytes). */
  auth: string;
}

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  /** mailto: or https: contact the push services can reach us at. */
  subject: string;
}

const enc = new TextEncoder();

export function b64urlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(text: string): Uint8Array<ArrayBuffer> {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

async function hmac(key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

/** HKDF with a single output block (every length we need is ≤ 32 bytes). */
async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array, length: number) {
  const prk = await hmac(salt, ikm);
  const okm = await hmac(prk, concat(info, new Uint8Array([1])));
  return okm.slice(0, length);
}

function publicJwk(raw: Uint8Array): JsonWebKey {
  return { kty: "EC", crv: "P-256", x: b64urlEncode(raw.slice(1, 33)), y: b64urlEncode(raw.slice(33, 65)), ext: true };
}

/** Test hook: RFC 8291's example fixes the salt and the sender's key pair. */
export interface EncryptOverrides {
  salt?: Uint8Array<ArrayBuffer>;
  /** Sender key pair as raw public point + private scalar, both base64url. */
  senderKeys?: { publicKey: string; privateKey: string };
}

/** Encrypts `plaintext` for one subscription: the aes128gcm body to POST to the endpoint. */
export async function encryptPayload(
  sub: Pick<PushSubscriptionKeys, "p256dh" | "auth">,
  plaintext: Uint8Array,
  overrides: EncryptOverrides = {}
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = b64urlDecode(sub.p256dh);
  const authSecret = b64urlDecode(sub.auth);
  const salt = overrides.salt ?? crypto.getRandomValues(new Uint8Array(16));

  let asPrivate: CryptoKey;
  let asPublic: Uint8Array<ArrayBuffer>;
  if (overrides.senderKeys) {
    asPublic = b64urlDecode(overrides.senderKeys.publicKey);
    asPrivate = await crypto.subtle.importKey(
      "jwk",
      { ...publicJwk(asPublic), d: overrides.senderKeys.privateKey },
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveBits"]
    );
  } else {
    const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
    ])) as CryptoKeyPair;
    asPrivate = pair.privateKey;
    asPublic = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  }

  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asPrivate, 256)
  );

  // RFC 8291 §3.4: IKM from the ECDH secret, the auth secret and both public keys.
  const ikm = await hkdf(authSecret, ecdhSecret, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  // One record: plaintext + 0x02 delimiter (last record), no padding.
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(plaintext, new Uint8Array([2])))
  );

  // RFC 8188 header: salt(16) | record size(4) | key id length(1) | key id (our public key).
  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096);
  return concat(salt, recordSize, new Uint8Array([asPublic.length]), asPublic, cipher);
}

/** VAPID `Authorization` header value for an endpoint's origin. */
export async function vapidAuthorization(endpoint: string, vapid: VapidKeys, now = Date.now()): Promise<string> {
  const header = b64urlEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64urlEncode(
    enc.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(now / 1000) + 12 * 60 * 60,
        sub: vapid.subject,
      })
    )
  );
  const signingKey = await crypto.subtle.importKey(
    "jwk",
    { ...publicJwk(b64urlDecode(vapid.publicKey)), d: vapid.privateKey },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  // WebCrypto already returns the raw r||s form JWS wants.
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signingKey, enc.encode(`${header}.${claims}`))
  );
  return `vapid t=${header}.${claims}.${b64urlEncode(signature)}, k=${vapid.publicKey}`;
}

export interface SendResult {
  ok: boolean;
  status: number;
  /** The push service says this subscription is dead (unsubscribed / expired): delete it. */
  gone: boolean;
}

/** Sends one notification. Never throws. */
export async function sendWebPush(
  sub: PushSubscriptionKeys,
  payload: unknown,
  vapid: VapidKeys,
  opts: { ttlSeconds?: number; urgency?: "very-low" | "low" | "normal" | "high"; topic?: string } = {}
): Promise<SendResult> {
  try {
    const body = await encryptPayload(sub, enc.encode(JSON.stringify(payload)));
    const headers: Record<string, string> = {
      Authorization: await vapidAuthorization(sub.endpoint, vapid),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(opts.ttlSeconds ?? 4 * 60 * 60),
      Urgency: opts.urgency ?? "high",
    };
    // Same topic replaces a notification still waiting in the push service.
    if (opts.topic) headers.Topic = opts.topic.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
    const res = await fetch(sub.endpoint, { method: "POST", headers, body, signal: AbortSignal.timeout(8_000) });
    if (!res.ok) console.error(`[web-push] ${res.status} from ${new URL(sub.endpoint).host}: ${(await res.text()).slice(0, 300)}`);
    return { ok: res.ok, status: res.status, gone: res.status === 404 || res.status === 410 };
  } catch (err) {
    console.error("[web-push] send failed:", err);
    return { ok: false, status: 0, gone: false };
  }
}
