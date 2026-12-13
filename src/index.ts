/**
 * The TypeScript client for the Tsenta partner API: the `Tsenta` client, its errors, the webhook
 * and review helpers, and every API type.
 *
 * @packageDocumentation
 */
import { constructEvent, verifySignature } from "./webhooks.js";

export type { ClientOptions, Fetch } from "./client.js";
export { Tsenta } from "./client.js";
export type { APIErrorDetails } from "./errors.js";
export {
  APIConnectionError,
  APIError,
  APITimeoutError,
  AuthenticationError,
  BadRequestError,
  ConflictError,
  GoneError,
  InternalServerError,
  NotFoundError,
  PaymentRequiredError,
  PermissionDeniedError,
  RateLimitError,
  TsentaError,
  UnprocessableEntityError,
  WebhookSignatureError,
} from "./errors.js";
export { LIVE_BASE_URL, SANDBOX_BASE_URL, VERSION, WEBHOOK_DELIVERY_HEADER, WEBHOOK_SIGNATURE_HEADER } from "./generated/meta.js";
export type * from "./generated/resources.js";
export type * from "./generated/types.js";
export type { QueryValue, RequestOptions } from "./request.js";
export { openFields, unansweredFields } from "./review.js";
export type { WebhookPayload } from "./webhooks.js";

/**
 * Webhook signature helpers, which need only the signing secret:
 * `await webhooks.verifySignature(rawBody, signature, secret)` answers true or false, and
 * `await webhooks.constructEvent(rawBody, signature, secret)` returns the `ApplicationEvent`.
 */
export const webhooks = { constructEvent, verifySignature };
