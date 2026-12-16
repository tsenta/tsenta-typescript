/**
 * The errors the SDK throws (sdks/SPEC.md, Errors). Each is a `TsentaError`. An answer with an
 * error status is an `APIError`, of the class its status names.
 */

/**
 * The base of every error the SDK throws. Also what the SDK refuses before sending anything: a
 * missing or malformed API key, a base URL, extra header, header value, empty member or customer,
 * path value, query value, body, `timeout` or `maxRetries` it can't use. Its message names what it
 * refused, never an API key or a header's value.
 */
export class TsentaError extends Error {
  override readonly name: string = "TsentaError";
}

/** What an `APIError` holds, as its constructor takes it. See `APIError` for each field. */
export interface APIErrorDetails {
  body: unknown;
  code: string | null;
  headers: Headers;
  message: string;
  missingFields: string[] | null;
  requestId: string | null;
  retryAfter: number | null;
  rule: string | null;
  status: number;
}

/**
 * The API answered with an error status. Its class names the status; any status without a class
 * of its own is a plain `APIError`, as is a success with no body, one that isn't JSON, or the JSON
 * `null`, where the operation promises a body. `message` is the API's message, and `toString()` is
 * `<status> <code>: <message> (request <id>)`.
 */
export class APIError extends TsentaError implements APIErrorDetails {
  override readonly name: string = "APIError";
  /** The response body: its parsed JSON, else its text. */
  readonly body: unknown;
  /** The body's `code`, or its `error` (the tools answer `{"error", "message"}`). Null when it has neither. */
  readonly code: string | null;
  /** The response headers. */
  readonly headers: Headers;
  /** The fields a `422 missing_fields`, `invalid_edit`, `invalid_answer` or `invalid_resume` names: the strings of the body's list. Null when the body has no list. */
  readonly missingFields: string[] | null;
  /** The response's `X-Request-Id`, to quote when you contact Tsenta. Null when it has none, or an empty one. */
  readonly requestId: string | null;
  /**
   * The response's `Retry-After`, in seconds. Null when it has none, or one that isn't a number of
   * seconds. A wait over 60 seconds is not retried: schedule the call again yourself.
   */
  readonly retryAfter: number | null;
  /** The password rule a `422 invalid_password` names. Null when the body names none. */
  readonly rule: string | null;
  /** The HTTP status. */
  readonly status: number;

  // `{ cause?: unknown }` rather than `ErrorOptions`, which a project whose lib is older than ES2022 lacks.
  constructor(details: APIErrorDetails, options?: { cause?: unknown }) {
    super(details.message, options);
    this.body = details.body;
    this.code = details.code;
    this.headers = details.headers;
    this.missingFields = details.missingFields;
    this.requestId = details.requestId;
    this.retryAfter = details.retryAfter;
    this.rule = details.rule;
    this.status = details.status;
  }

  /** `404 application_not_found: Application not found (request req_1)`, or `502: Bad Gateway` with no code or request ID. */
  override toString(): string {
    const code = this.code ? ` ${this.code}` : "";
    const request = this.requestId ? ` (request ${this.requestId})` : "";
    return `${this.status}${code}: ${this.message}${request}`;
  }
}

/** 400, 413 or 415: the request is malformed, too large, or not JSON. Fix it before sending it again. */
export class BadRequestError extends APIError {
  override readonly name: string = "BadRequestError";
}

/** 401: the API key is wrong, revoked, or for the other environment. */
export class AuthenticationError extends APIError {
  override readonly name: string = "AuthenticationError";
}

/** 402: the balance can't cover the application, or a customer's payment isn't recorded. */
export class PaymentRequiredError extends APIError {
  override readonly name: string = "PaymentRequiredError";
}

/** 403: the account may not do this, such as a sandbox-only call with a live key. */
export class PermissionDeniedError extends APIError {
  override readonly name: string = "PermissionDeniedError";
}

/** 404: no such application, member, message or other resource. */
export class NotFoundError extends APIError {
  override readonly name: string = "NotFoundError";
}

/** 409: the request conflicts with the resource's state, such as `already_applied`. Don't repeat it as it is. */
export class ConflictError extends APIError {
  override readonly name: string = "ConflictError";
}

/** 410: the job closed, or the application was deleted. */
export class GoneError extends APIError {
  override readonly name: string = "GoneError";
}

/** 422: the data doesn't fit, such as `missing_fields` (see `missingFields`) or `invalid_password` (see `rule`). */
export class UnprocessableEntityError extends APIError {
  override readonly name: string = "UnprocessableEntityError";
}

/** 429: too many requests (`rate_limited`, retried after `Retry-After`), or a quota or cap was reached. */
export class RateLimitError extends APIError {
  override readonly name: string = "RateLimitError";
}

/** 500 and above: the API or the gateway in front of it failed. */
export class InternalServerError extends APIError {
  override readonly name: string = "InternalServerError";
}

/** The request failed before any answer: DNS, a refused or reset connection. */
export class APIConnectionError extends TsentaError {
  override readonly name: string = "APIConnectionError";
}

/** An attempt took longer than its timeout. */
export class APITimeoutError extends APIConnectionError {
  override readonly name: string = "APITimeoutError";
}

/** A webhook delivery's signature doesn't match its body and the signing secret. */
export class WebhookSignatureError extends TsentaError {
  override readonly name: string = "WebhookSignatureError";
}

const LONGEST_MESSAGE = 500;
const SECONDS = /^\d+(?:\.\d+)?$/;

const CLASSES = new Map<number, typeof APIError>([
  [400, BadRequestError],
  [401, AuthenticationError],
  [402, PaymentRequiredError],
  [403, PermissionDeniedError],
  [404, NotFoundError],
  [409, ConflictError],
  [410, GoneError],
  [413, BadRequestError],
  [415, BadRequestError],
  [422, UnprocessableEntityError],
  [429, RateLimitError],
]);

/** The error for an answer the SDK can't return: an error status, or a success with no body, one that isn't JSON, or `null`. */
export function errorFromResponse(response: Response, text: string, options?: { cause?: unknown }): APIError {
  const body = parseOrText(text);
  const fields = isRecord(body) ? body : {};
  const ErrorClass = response.status >= 500 ? InternalServerError : (CLASSES.get(response.status) ?? APIError);
  const details: APIErrorDetails = {
    body,
    code: nonEmptyString(fields.code) ?? nonEmptyString(fields.error) ?? null,
    headers: response.headers,
    message: nonEmptyString(fields.message) ?? (excerpt(text) || `HTTP ${response.status}`),
    missingFields: Array.isArray(fields.missingFields) ? fields.missingFields.filter((field): field is string => typeof field === "string") : null,
    requestId: response.headers.get("x-request-id") || null,
    retryAfter: retryAfterSeconds(response.headers.get("retry-after")),
    rule: nonEmptyString(fields.rule) ?? null,
    status: response.status,
  };
  return new ErrorClass(details, options);
}

function parseOrText(text: string): unknown {
  try {
    return JSON.parse(withoutByteOrderMark(text));
  } catch {
    return text;
  }
}

/** text without a byte order mark at its start, which is no part of the JSON after it: Node's fetch drops one when it decodes a body, and Bun's keeps it. */
export function withoutByteOrderMark(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** The text, trimmed, cut to at most 500 characters. */
function excerpt(text: string): string {
  return Array.from(text.trim().slice(0, LONGEST_MESSAGE * 2))
    .slice(0, LONGEST_MESSAGE)
    .join("");
}

/** A `Retry-After` of a number of seconds; null for none, or for one in another form. */
function retryAfterSeconds(value: string | null): number | null {
  const text = value?.trim() ?? "";
  return SECONDS.test(text) ? Number(text) : null;
}
