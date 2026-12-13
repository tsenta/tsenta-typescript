/**
 * The Tsenta client: its configuration, and the request pipeline every generated method sends
 * through, with timeouts, retries and idempotency keys (sdks/SPEC.md, Client configuration,
 * Requests, Responses and Retries).
 */
import { APIConnectionError, APIError, APITimeoutError, errorFromResponse, TsentaError, withoutByteOrderMark } from "./errors.js";
import { LIVE_BASE_URL, SANDBOX_BASE_URL, VERSION } from "./generated/meta.js";
import { Resources } from "./generated/resources.js";
import { bodyText, type HttpMethod, type Operation, pathOf, queryString, type RequestOptions } from "./request.js";

/** A `fetch` the client sends its requests with: the platform's, or one you pass in. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** How a client is set up. Every setting is optional. */
export interface ClientOptions {
  /**
   * Your partner API key. Left out, the client reads the `TSENTA_PARTNER_KEY` environment variable.
   * Surrounding whitespace is dropped (what `trim()` removes), such as the line break a key read
   * from a file ends in. A key you pass that is then empty throws `TsentaError` and never falls back
   * to the environment's, which might be a live key. So does a key with any other character outside
   * `!` to `~`.
   */
  apiKey?: string;
  /**
   * The API's base URL. Defaults to the sandbox for an `sk_test_` key, and to the live API for any
   * other, as does one that is empty after dropping its surrounding whitespace. Trailing slashes are
   * dropped, and anything but an absolute `http` or `https` URL with no user, query or fragment
   * throws `TsentaError`.
   */
  baseUrl?: string;
  /**
   * Headers sent with every request. One never replaces a header the SDK sets on that request
   * (`Authorization`, `Accept`, `User-Agent`, `Content-Type`, `Idempotency-Key`, `X-Request-Id`)
   * or a header option given to the call. Any other is sent as given, such as an `X-Request-Id` on
   * a call with no `requestId`. Names compare in any case. A name HTTP doesn't allow, one HTTP
   * manages itself (`Connection`, `Content-Length`, `Expect`, `Host`, `Keep-Alive`,
   * `Proxy-Connection`, `TE`, `Trailer`, `Transfer-Encoding`, `Upgrade`), or a value with anything
   * but tab and the characters from space to `~`, throws `TsentaError`.
   */
  defaultHeaders?: Record<string, string>;
  /** The `fetch` to send requests with. Defaults to the platform's. It is called on its own, never as a method, so `window.fetch` works as it is. */
  fetch?: Fetch;
  /** How many times to retry a failure that is safe to repeat: a whole number from 0. Defaults to 2, so a call makes at most 3 attempts. */
  maxRetries?: number;
  /** How long one attempt may take, in milliseconds: above 0 and at most 2147483647. Defaults to 60 seconds. */
  timeout?: number;
}

const DEFAULT_TIMEOUT_MS = 60_000;
/** The longest wait `setTimeout` keeps: a longer one fires at once. */
const LONGEST_TIMEOUT_MS = 2_147_483_647;
const DEFAULT_MAX_RETRIES = 2;
/** A longer `Retry-After` is not waited for: the call fails with the error, for the caller to schedule. */
const LONGEST_RETRY_AFTER_SECONDS = 60;
const SANDBOX_KEY_PREFIX = "sk_test_";
const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";
const REQUEST_ID_HEADER = "X-Request-Id";
const USER_AGENT = `tsenta-typescript/${VERSION}`;
/** What no base URL may hold: a query or fragment, where the client's paths would land, and a backslash. */
const UNSENDABLE_IN_URL = ["?", "#", "\\"];
const TAB = 0x09;
const SPACE = 0x20;
const SLASH = 0x2f;
const DELETE = 0x7f;
/** A URL's authority, between its `scheme://` and its path: a user would be in it. */
const AUTHORITY = /^[A-Za-z][A-Za-z\d+.-]*:\/\/([^/\\]*)/;
/** Every character an API key may have: `!` to `~`. */
const API_KEY = /^[\x21-\x7E]+$/;
/** Every character a header value may have: tab, and space to `~`. */
const HEADER_VALUE = /^[\t\x20-\x7E]*$/;
/** A header name: one HTTP token. */
const HEADER_NAME = /^[\w!#$%&'*+.^`|~-]+$/;
/** Headers HTTP manages itself: as extra headers, they make a call hang or fail. */
const MANAGED_HEADERS = new Set(["connection", "content-length", "expect", "host", "keep-alive", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"]);

/**
 * Fetch options for a GET that isn't safe to repeat, such as a jobs database read, which counts its
 * jobs against the quota before answering, under Bun: a connection of its own. Bun's fetch sends a
 * GET again by itself when a reused connection breaks before any answer, though the API may have
 * acted on it, below the SDK's retries and even with none. Node's doesn't, and an edge runtime may
 * refuse an option it doesn't implement, so other runtimes get none.
 */
const OWN_CONNECTION: RequestInit = { keepalive: false };

/** One call as the pipeline sends it, attempt after attempt. */
interface Call {
  body: string | undefined;
  headers: Headers;
  idempotent: boolean;
  maxRetries: number;
  method: HttpMethod;
  noContent: boolean;
  signal: AbortSignal | undefined;
  timeout: number;
  url: string;
}

/**
 * The Tsenta partner API client. Each resource of the API is a property, and each operation a
 * method on it: `tsenta.applications.create(...)`, `tsenta.members.gmail.get(...)`.
 *
 * ```ts
 * const tsenta = new Tsenta(); // reads TSENTA_PARTNER_KEY
 * const usage = await tsenta.usage.get();
 * ```
 */
export class Tsenta extends Resources {
  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #defaultHeaders: Headers;
  readonly #fetch: Fetch;
  readonly #maxRetries: number;
  readonly #timeout: number;

  /**
   * @throws {@link TsentaError} when there is no API key (`apiKey` left out and no
   * `TSENTA_PARTNER_KEY`, or an `apiKey` that is empty), or the key, the base URL, a default
   * header, `fetch`, `timeout` or `maxRetries` is one the client can't use. The error never holds
   * the key.
   */
  constructor(options: ClientOptions = {}) {
    super();
    const apiKey = apiKeyFrom(options.apiKey);
    this.#apiKey = apiKey;
    this.#baseUrl = baseUrlFrom(options.baseUrl, apiKey);
    this.#defaultHeaders = defaultHeadersFrom(options.defaultHeaders);
    this.#fetch = fetchFrom(options.fetch);
    this.#maxRetries = checkedMaxRetries(options.maxRetries ?? DEFAULT_MAX_RETRIES);
    this.#timeout = checkedTimeout(options.timeout ?? DEFAULT_TIMEOUT_MS);
  }

  /**
   * Sends the operation's request. What it refuses before sending (a path value, query value,
   * body, header value, timeout or `maxRetries` it can't use) rejects the returned promise with a
   * `TsentaError`, as every other failure does: nothing throws before the promise is returned.
   */
  protected override async send<T>(operation: Operation, options: RequestOptions): Promise<T> {
    const call: Call = {
      body: bodyText(operation.body),
      headers: this.#headers(operation, options),
      idempotent: operation.idempotent,
      maxRetries: checkedMaxRetries(options.maxRetries ?? this.#maxRetries),
      method: operation.method,
      noContent: operation.noContent === true,
      signal: options.signal,
      timeout: checkedTimeout(options.timeout ?? this.#timeout),
      url: `${this.#baseUrl}${pathOf(operation)}${queryString(operation.query)}`,
    };
    return await this.#attempt<T>(call, 1);
  }

  /**
   * Waits before a retry, and rejects with the signal's reason as soon as it aborts. A subclass can
   * override it to record or shorten waits, as the SDK's own tests do.
   */
  protected sleep(milliseconds: number, signal: AbortSignal | undefined): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal?.reason);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, milliseconds);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  /**
   * The headers every attempt of a call sends, the idempotency key made once for the call: the
   * call's header options, then the SDK's own, then each default header neither of them set.
   * A value from the call loses surrounding spaces and tabs. An empty `requestId` or idempotency
   * key then counts as not given, and any other empty header option is refused: the API refuses an
   * empty member or customer, and leaving one out would widen the call to the whole account.
   */
  #headers(operation: Operation, options: RequestOptions): Headers {
    const headers = new Headers();
    for (const [name, given] of Object.entries(operation.headers ?? {})) {
      const value = callHeaderValue(name, given);
      const isIdempotencyKey = name.toLowerCase() === IDEMPOTENCY_KEY_HEADER.toLowerCase();
      if (value === "" && !isIdempotencyKey) {
        throw new TsentaError(`The ${name} header is empty: the API refuses an empty one, and leaving it out would widen the call to the whole account.`);
      }
      if (value) {
        headers.set(name, value);
      }
    }
    const requestId = callHeaderValue(REQUEST_ID_HEADER, options.requestId);
    if (requestId) {
      headers.set(REQUEST_ID_HEADER, requestId);
    }
    if (operation.idempotencyKey) {
      headers.set(IDEMPOTENCY_KEY_HEADER, headers.get(IDEMPOTENCY_KEY_HEADER) ?? crypto.randomUUID());
    }
    headers.set("Accept", "application/json");
    headers.set("Authorization", `Bearer ${this.#apiKey}`);
    headers.set("User-Agent", USER_AGENT);
    if (operation.body !== undefined) {
      headers.set("Content-Type", "application/json");
    }
    for (const [name, value] of this.#defaultHeaders) {
      if (!headers.has(name)) {
        headers.set(name, value);
      }
    }
    return headers;
  }

  /** Makes attempt `attempt` (1, 2, ...), then retries after a wait while the failure allows it. */
  async #attempt<T>(call: Call, attempt: number): Promise<T> {
    try {
      return await this.#exchange<T>(call);
    } catch (error) {
      const wait = retryWait(error, call, attempt);
      if (wait === null) {
        throw error;
      }
      await this.sleep(wait, call.signal);
      return this.#attempt<T>(call, attempt + 1);
    }
  }

  /** One attempt: the request, its answer read in full, and the answer as a result or an error. */
  async #exchange<T>(call: Call): Promise<T> {
    call.signal?.throwIfAborted();
    const limit = new AttemptSignal(call.timeout, call.signal);
    let response: Response;
    let text: string;
    try {
      response = await this.#fetch(call.url, {
        body: call.body,
        headers: call.headers,
        method: call.method,
        redirect: "manual",
        signal: limit.signal,
        ...(call.method === "GET" && !call.idempotent && "Bun" in globalThis ? OWN_CONNECTION : {}),
      });
      text = await response.text();
    } catch (error) {
      throw limit.failure(error);
    } finally {
      limit.dispose();
    }
    return resultOf<T>(response, text, call.noContent);
  }
}

/**
 * One attempt's AbortSignal: it aborts when the attempt runs past its timeout or the caller's
 * signal aborts, and says which of the two ended the attempt.
 */
class AttemptSignal {
  readonly signal: AbortSignal;
  readonly #caller: AbortSignal | undefined;
  readonly #controller = new AbortController();
  readonly #onAbort: () => void;
  readonly #timeout: number;
  readonly #timer: ReturnType<typeof setTimeout>;

  constructor(timeout: number, caller: AbortSignal | undefined) {
    this.signal = this.#controller.signal;
    this.#caller = caller;
    this.#timeout = timeout;
    this.#onAbort = () => this.#controller.abort(caller?.reason);
    this.#timer = setTimeout(() => this.#controller.abort(), timeout);
    caller?.addEventListener("abort", this.#onAbort, { once: true });
  }

  /**
   * What a failed attempt throws: the caller's abort reason, a timeout, or a connection error. The
   * attempt's signal aborts only for the caller or the timer, so once the caller is ruled out, an
   * aborted signal means the timer ran out.
   */
  failure(cause: unknown): unknown {
    if (this.#caller?.aborted) {
      return this.#caller.reason;
    }
    if (this.signal.aborted) {
      return new APITimeoutError(`The request took longer than its ${this.#timeout} ms timeout.`, { cause });
    }
    return new APIConnectionError("The request failed before the API answered.", { cause });
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.#caller?.removeEventListener("abort", this.#onAbort);
  }
}

/**
 * The result of an answer read in full: its JSON for a success, or no value for an operation that
 * answers 204, whatever the body. Where the operation promises a body, a success with none (204
 * included), with one that isn't JSON, or with the JSON `null` is an `APIError`: the type
 * promises a value.
 */
function resultOf<T>(response: Response, text: string, noContent: boolean): T {
  if (!response.ok) {
    throw errorFromResponse(response, text);
  }
  if (noContent) {
    return undefined as T;
  }
  let result: unknown;
  try {
    result = JSON.parse(withoutByteOrderMark(text));
  } catch (error) {
    throw errorFromResponse(response, text, { cause: error });
  }
  if (result === null) {
    throw errorFromResponse(response, text);
  }
  return result as T;
}

/** How long to wait before retrying a failed attempt, in milliseconds, or null to fail now. */
function retryWait(error: unknown, call: Call, attempt: number): number | null {
  if (attempt > call.maxRetries || !isRetryable(error, call.idempotent)) {
    return null;
  }
  const retryAfter = error instanceof APIError ? error.retryAfter : null;
  if (retryAfter === null) {
    return backoff(attempt);
  }
  return retryAfter <= LONGEST_RETRY_AFTER_SECONDS ? retryAfter * 1000 : null;
}

/** Whether a failure is safe to repeat: see sdks/SPEC.md, Retries. */
function isRetryable(error: unknown, idempotent: boolean): boolean {
  if (error instanceof APIConnectionError) {
    return idempotent;
  }
  if (!(error instanceof APIError)) {
    return false;
  }
  switch (error.status) {
    case 429:
      return error.code === null || error.code === "rate_limited";
    case 503:
      // The API answers 503 only before it has done anything a repeat would do again.
      return true;
    case 500:
    case 502:
    case 504:
      // A gateway's 502 or 504 can come after the API ran the request.
      return idempotent;
    default:
      return false;
  }
}

/** The wait before retry `retry` (1, 2, ...): 0.5 s doubling up to 8 s, less up to a quarter at random. */
function backoff(retry: number): number {
  return Math.min(8, 0.5 * 2 ** (retry - 1)) * (0.75 + 0.25 * Math.random()) * 1000;
}

/**
 * The key to send, without surrounding whitespace: the one given, or the environment's when none
 * is. A key given empty never falls back to the environment's, which might be a live key. No
 * error holds the key.
 */
function apiKeyFrom(given: unknown): string {
  if (given !== undefined && typeof given !== "string") {
    throw new TsentaError("The API key must be a string.");
  }
  const apiKey = (given ?? environmentKey()).trim();
  if (!apiKey) {
    throw new TsentaError(
      given === undefined ? "No API key: pass apiKey, or set the TSENTA_PARTNER_KEY environment variable." : "The API key you passed is empty: pass a key, or leave apiKey out to read TSENTA_PARTNER_KEY."
    );
  }
  if (!API_KEY.test(apiKey)) {
    throw new TsentaError("The API key has a character no API key has, such as a space, a line break or a letter outside ASCII.");
  }
  return apiKey;
}

/**
 * The base URL to send to, without surrounding whitespace and trailing slashes: the one given, or
 * the server the key picks when none is, or the one given is empty after trimming (as in Go). The key
 * picks the sandbox or live either way, so an empty one can't send a call to the other.
 */
function baseUrlFrom(given: unknown, apiKey: string): string {
  const trimmed = typeof given === "string" ? given.trim() : given;
  if (trimmed === undefined || trimmed === null || trimmed === "") {
    return apiKey.startsWith(SANDBOX_KEY_PREFIX) ? SANDBOX_BASE_URL : LIVE_BASE_URL;
  }
  const baseUrl = typeof trimmed === "string" ? withoutTrailingSlashes(trimmed) : "";
  if (!isHttpUrl(baseUrl)) {
    throw new TsentaError("The base URL must be an absolute http or https URL with no user, query or fragment, such as https://api.example.com/api/v1/partner.");
  }
  return baseUrl;
}

/**
 * Whether text is an absolute `http` or `https` URL, which has a host whenever it parses, with no
 * query or fragment for the client's paths to land in (a fragment would send every call to the base
 * URL's own path) and no user, whose password the URL would carry.
 */
function isHttpUrl(text: string): boolean {
  const authority = AUTHORITY.exec(text)?.[1];
  // An empty authority ("https:///host") or a backslash, which the parser reads as a slash, would
  // have it find the host, or a user, somewhere else than the other SDKs do.
  if (!authority || authority.includes("@") || UNSENDABLE_IN_URL.some((part) => text.includes(part)) || hasSpaceOrControl(text)) {
    return false;
  }
  try {
    // The parser also finds a user after extra slashes or a tab ("https:///user:pw@host"), which
    // the authority above doesn't hold.
    const { password, port, protocol, username } = new URL(text);
    return (protocol === "http:" || protocol === "https:") && username === "" && password === "" && port !== "0";
  } catch {
    return false;
  }
}

/** Whether text has a space or a control character, which the URL parser would drop or reject. */
function hasSpaceOrControl(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code <= SPACE || code === DELETE) {
      return true;
    }
  }
  return false;
}

/**
 * text without the spaces and tabs around it. An index walk, not a regex: one anchored at the end
 * would scan a long run of inner spaces again from each of its positions, in quadratic time.
 */
function withoutSurroundingSpaces(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isSpaceOrTab(text.charCodeAt(start))) {
    start += 1;
  }
  while (end > start && isSpaceOrTab(text.charCodeAt(end - 1))) {
    end -= 1;
  }
  return text.slice(start, end);
}

function isSpaceOrTab(code: number): boolean {
  return code === SPACE || code === TAB;
}

/** text without its trailing slashes, by an index walk for the same reason. */
function withoutTrailingSlashes(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === SLASH) {
    end -= 1;
  }
  return text.slice(0, end);
}

/** `TSENTA_PARTNER_KEY`, where the runtime has an environment the SDK may read. */
function environmentKey(): string {
  try {
    return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.TSENTA_PARTNER_KEY ?? "";
  } catch {
    // Deno, run without --allow-env, refuses to read it.
    return "";
  }
}

/** The default headers, each name and value checked. */
function defaultHeadersFrom(given: Readonly<Record<string, string>> | undefined): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(given ?? {})) {
    if (!HEADER_NAME.test(name)) {
      throw new TsentaError(`defaultHeaders has a name HTTP doesn't allow: ${JSON.stringify(name)}.`);
    }
    if (MANAGED_HEADERS.has(name.toLowerCase())) {
      throw new TsentaError(`defaultHeaders can't set ${name}: HTTP manages it, and setting it would make every call hang or fail.`);
    }
    headers.set(name, checkedHeaderValue(name, value));
  }
  return headers;
}

/** A header value from the call, without surrounding spaces and tabs, or undefined when it isn't given. */
function callHeaderValue(name: string, value: unknown): string | undefined {
  if (value === undefined) {
    return;
  }
  return checkedHeaderValue(name, typeof value === "string" ? withoutSurroundingSpaces(value) : value);
}

/**
 * A header value the client may send: text with only tab and the characters from space to `~`.
 * The error names the header, never the value.
 */
function checkedHeaderValue(name: string, value: unknown): string {
  if (typeof value !== "string") {
    throw new TsentaError(`The ${name} header's value must be a string.`);
  }
  if (!HEADER_VALUE.test(value)) {
    throw new TsentaError(`The ${name} header's value can hold only tab and the characters from space to "~", not a line break, another control character or a letter outside ASCII.`);
  }
  return value;
}

/** The `fetch` to call: the one given, called on its own so it never runs as a method of anything, or the platform's. */
function fetchFrom(given: unknown): Fetch {
  if (given === undefined || given === null) {
    return (url, init) => fetch(url, init);
  }
  if (typeof given !== "function") {
    throw new TsentaError("fetch must be a function.");
  }
  const custom = given as Fetch;
  return (url, init) => custom(url, init);
}

/** A timeout the client can keep: a number of milliseconds above 0 and at most 2147483647. */
function checkedTimeout(timeout: unknown): number {
  if (typeof timeout !== "number" || !(timeout > 0 && timeout <= LONGEST_TIMEOUT_MS)) {
    throw new TsentaError(`timeout must be a number of milliseconds above 0 and at most ${LONGEST_TIMEOUT_MS}.`);
  }
  return timeout;
}

/** A number of retries: a whole number from 0. */
function checkedMaxRetries(maxRetries: unknown): number {
  if (typeof maxRetries !== "number" || !Number.isInteger(maxRetries) || maxRetries < 0) {
    throw new TsentaError("maxRetries must be a whole number from 0.");
  }
  return maxRetries;
}
