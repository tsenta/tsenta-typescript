/**
 * What a generated method hands the client: the operation's request and the caller's options,
 * and the encoders for path and query values (sdks/SPEC.md, Requests).
 */
import { TsentaError } from "./errors.js";

/** The HTTP methods the API's operations use. */
export type HttpMethod = "DELETE" | "GET" | "POST" | "PUT";

/** A query value as a method takes it: written out as text when the request is sent. */
export type QueryValue = boolean | number | string | readonly string[];

/** Settings for one call, which every method takes in its last argument. */
export interface RequestOptions {
  /** How many times to retry a failure that is safe to repeat: a whole number from 0. Defaults to the client's `maxRetries`. */
  maxRetries?: number;
  /**
   * Sent as the `X-Request-Id` header on every attempt, to match the call in your logs to Tsenta's.
   * Left out, Tsenta makes one and answers with it.
   */
  requestId?: string;
  /** Cancels the call: an attempt or a wait between attempts ends at once, and the call rejects with the signal's reason. */
  signal?: AbortSignal;
  /** How long one attempt may take, in milliseconds: above 0 and at most 2147483647. Defaults to the client's `timeout`. */
  timeout?: number;
}

/** The request one operation makes, as a generated method describes it. */
export interface Operation {
  /** The JSON body. Left out, nothing is sent: no body and no `Content-Type`. The client refuses one JSON can't hold. */
  body?: unknown;
  /**
   * The header parameters, by their name on the wire. One that is undefined is not sent. The client
   * drops a value's surrounding spaces and tabs, and refuses one that is then empty, but for an
   * empty `Idempotency-Key`, which counts as not given.
   */
  headers?: Readonly<Record<string, string | undefined>>;
  /** The operation takes an `Idempotency-Key`: the client makes one for the call when the caller gives none, or an empty one. */
  idempotencyKey?: boolean;
  /** Safe to repeat after an unknown outcome (a timeout, a 500, 502 or 504). */
  idempotent: boolean;
  /** The HTTP method. */
  method: HttpMethod;
  /** The success has no body (`204`): the call resolves with no value, and any body is ignored. */
  noContent?: boolean;
  /** The path after the base URL, with a `{name}` where each path value goes. */
  path: string;
  /** The path values, by their name in `path`. The client refuses one that is empty, `.` or `..`, and encodes the rest as one segment each. */
  pathValues?: Readonly<Record<string, string>>;
  /** The query parameters, by their name on the wire, in the order the API reference lists them. Unset values and empty lists are left out. */
  query?: readonly (readonly [string, QueryValue | null | undefined])[];
}

/** Sends an operation and resolves with its answer. The client gives one to each resource. */
export type Send = <T>(operation: Operation, options: RequestOptions) => Promise<T>;

const encoder = new TextEncoder();
const UNRESERVED = /[A-Za-z0-9._~-]/;
const EXPONENT = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/;
const PLACEHOLDER = /\{([^}]+)\}/g;
/** Path values a URL reads as a move between folders, or as no segment at all. */
const MOVES = new Set(["", ".", ".."]);

/**
 * Encodes text for a URL: every UTF-8 byte outside `A-Z a-z 0-9 - . _ ~` becomes `%XX`.
 * `encodeURIComponent` leaves `! ' ( ) *` as they are, which a path segment must not.
 */
function percentEncode(text: string): string {
  let encoded = "";
  for (const byte of encoder.encode(text)) {
    const character = String.fromCharCode(byte);
    encoded += byte < 0x80 && UNRESERVED.test(character) ? character : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return encoded;
}

/**
 * The operation's path with each path value in its place, encoded as one segment: `app/1 ü!` is
 * `app%2F1%20%C3%BC%21`.
 *
 * @throws {@link TsentaError} for a path value that isn't a string, or is `""`, `.` or `..`: a URL
 * resolves those as a move between folders, so `members.gmail.disconnect(".")` would reach
 * `DELETE /users/gmail`. No Tsenta ID is one of them.
 */
export function pathOf(operation: Operation): string {
  return operation.path.replace(PLACEHOLDER, (_placeholder, name: string) => {
    const value: unknown = operation.pathValues?.[name];
    if (typeof value !== "string") {
      throw new TsentaError(`The path value ${name} must be a string.`);
    }
    if (MOVES.has(value)) {
      throw new TsentaError(`The path value ${name} can't be ${JSON.stringify(value)}: the request would reach another resource.`);
    }
    return percentEncode(value);
  });
}

/**
 * The query string for the values that are set, `?` included, or an empty string when none is.
 * Unset values and empty lists are left out.
 *
 * @throws {@link TsentaError} for a number that isn't finite, which no query value can say, or a
 * value of another type.
 */
export function queryString(query: Operation["query"]): string {
  const pairs: string[] = [];
  for (const [name, value] of query ?? []) {
    const text = queryText(name, value);
    if (text !== undefined) {
      pairs.push(`${percentEncode(name)}=${percentEncode(text)}`);
    }
  }
  return pairs.length > 0 ? `?${pairs.join("&")}` : "";
}

/** A query value as text (a list joined with commas, a number in plain decimal), or undefined to leave it out. */
function queryText(name: string, value: unknown): string | undefined {
  if (value === null || value === undefined) {
    return;
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "boolean") {
    return String(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TsentaError(`The query value ${name} is ${value}: a number must be finite.`);
    }
    return plainNumber(value);
  }
  if (Array.isArray(value)) {
    return value.length > 0 ? value.join(",") : undefined;
  }
  throw new TsentaError(`The query value ${name} must be a string, a number, a boolean or a list of strings.`);
}

/**
 * The body as compact JSON, or undefined for no body.
 *
 * @throws {@link TsentaError} for a body JSON can't hold: NaN or an infinity, which `JSON.stringify`
 * would send as `null` (the API reads that as the field left out), a BigInt, a function or symbol,
 * which it would leave out, or a cycle.
 */
export function bodyText(body: unknown): string | undefined {
  if (body === undefined) {
    return;
  }
  let text: string | undefined;
  try {
    text = JSON.stringify(body, jsonValue);
  } catch (error) {
    if (error instanceof TsentaError) {
      throw error;
    }
    throw new TsentaError("The request body can't be sent as JSON: it refers to itself, or a value in it can't be written as JSON.", { cause: error });
  }
  if (text === undefined) {
    throw new TsentaError("The request body can't be sent as JSON: it has no JSON form.");
  }
  return text;
}

/** `JSON.stringify`'s replacer: it refuses what JSON has no form for, rather than send it as `null`, leave it out, or fail without saying where. */
function jsonValue(key: string, value: unknown): unknown {
  const kind = withoutJsonForm(value);
  if (kind !== undefined) {
    const where = key === "" ? "the body" : `the value at ${JSON.stringify(key)}`;
    throw new TsentaError(`The request body can't be sent as JSON: ${where} is ${kind}, which JSON has no form for.`);
  }
  return value;
}

/** What a value JSON has no form for is (`NaN`, `a BigInt`), or undefined for a value it has one for. */
function withoutJsonForm(value: unknown): string | undefined {
  switch (typeof value) {
    case "number":
      return Number.isFinite(value) ? undefined : String(value);
    case "bigint":
      return "a BigInt";
    case "function":
      return "a function";
    case "symbol":
      return "a symbol";
    default:
      return;
  }
}

/** A number in plain decimal, never with an exponent: `1e21` is `1000000000000000000000`, `5e-7` is `0.0000005`. */
function plainNumber(value: number): string {
  const text = String(value);
  const match = EXPONENT.exec(text);
  if (!match) {
    return text;
  }
  const [, sign = "", whole = "", fraction = "", exponent = "0"] = match;
  const digits = `${whole}${fraction}`;
  const point = whole.length + Number(exponent);
  if (point <= 0) {
    return `${sign}0.${"0".repeat(-point)}${digits}`;
  }
  if (point >= digits.length) {
    return `${sign}${digits}${"0".repeat(point - digits.length)}`;
  }
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}
