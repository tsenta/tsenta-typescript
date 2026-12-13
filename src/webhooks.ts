/**
 * Webhook signatures (sdks/SPEC.md, Webhooks). A delivery's `X-Tsenta-Signature` header is
 * `sha256=` and the hex HMAC-SHA256 of the raw body, keyed with the webhook's signing secret.
 * These helpers need only that secret, no client or API key, and use Web Crypto, so they run on
 * Node, Bun, Deno and edge runtimes alike. Web Crypto is asynchronous, so they are too.
 */
import { WebhookSignatureError } from "./errors.js";
import type { ApplicationEvent } from "./generated/types.js";
import { WEBHOOK_SIGNATURE_PREFIX } from "./generated/meta.js";

/** A delivery's raw body, exactly as it arrived: never a body parsed and serialized again. */
export type WebhookPayload = string | Uint8Array | ArrayBuffer;

const SHA256_HEX = /^[0-9a-f]{64}$/i;
const encoder = new TextEncoder();

/**
 * Whether `signature`, a delivery's `X-Tsenta-Signature` header, signs `payload` with `secret`.
 * Answers false for a missing, malformed or wrong signature, and never throws for one: a value
 * that isn't a string (Node's headers give a `string[]` for a repeated header) is no signature.
 * The signature and the secret lose surrounding whitespace first (what `trim()` removes), such as
 * the line break a secret read from a file ends in. A secret that is then empty, or isn't a
 * string, never verifies, so a secret that failed to load can't accept an event signed with an
 * empty key. The comparison takes the same time however much of the signature matches.
 */
export async function verifySignature(payload: WebhookPayload, signature: unknown, secret: string): Promise<boolean> {
  const digest = signatureDigest(signature);
  const key = typeof secret === "string" ? secret.trim() : "";
  if (!(digest && key)) {
    return false;
  }
  const hmacKey = await crypto.subtle.importKey("raw", encoder.encode(key), { hash: "SHA-256", name: "HMAC" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", hmacKey, digest, bytesOf(payload));
}

/**
 * The event a delivery carries, once its signature checks out. Deliveries come at least once and
 * can arrive out of order, so deduplicate events by `eventId`.
 *
 * @throws {@link WebhookSignatureError} when the signature doesn't sign the payload, isn't a
 * string, or the secret is empty or isn't a string.
 * @throws SyntaxError when the signature is valid but the payload isn't JSON.
 */
export async function constructEvent(payload: WebhookPayload, signature: unknown, secret: string): Promise<ApplicationEvent> {
  if (!(await verifySignature(payload, signature, secret))) {
    throw new WebhookSignatureError("The webhook signature does not match the payload and secret.");
  }
  const text = typeof payload === "string" ? payload : new TextDecoder().decode(payload);
  return JSON.parse(text) as ApplicationEvent;
}

/** The digest a signature header carries, or null when it isn't a string of `sha256=` and 64 hex digits. */
function signatureDigest(signature: unknown): Uint8Array<ArrayBuffer> | null {
  const value = typeof signature === "string" ? signature.trim() : "";
  const hex = value.startsWith(WEBHOOK_SIGNATURE_PREFIX) ? value.slice(WEBHOOK_SIGNATURE_PREFIX.length) : "";
  if (!SHA256_HEX.test(hex)) {
    return null;
  }
  const digest = new Uint8Array(hex.length / 2);
  for (let index = 0; index < digest.length; index += 1) {
    digest[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return digest;
}

/** The payload's bytes, a string encoded as UTF-8. */
function bytesOf(payload: WebhookPayload): Uint8Array<ArrayBuffer> {
  return typeof payload === "string" ? encoder.encode(payload) : new Uint8Array(payload);
}
