# Tsenta TypeScript SDK

A typed client for the Tsenta partner API: apply to jobs for your members, answer their screening questions, review filled forms before they're submitted, read their Tsenta inbox, and verify webhooks.

It is generated from the API's OpenAPI document, so every operation, request and response has a type, and it carries no rules of its own: the API checks your data and the SDK sends it, retries what is safe to retry and types what comes back. It has no runtime dependencies and runs on Node 20+, Bun, Deno and edge runtimes, anywhere with `fetch` and Web Crypto.

## Install

```sh
npm install @tsenta/sdk
```

The package supports both `import` and `require` with shared types and a single copy of the SDK.

## Quick start

```ts
import { Tsenta } from "@tsenta/sdk";

const tsenta = new Tsenta(); // reads TSENTA_PARTNER_KEY

const { applicationId } = await tsenta.applications.create({
  externalUserId: "member_123",
  jobUrl: "https://jobs.example.com/tsenta-partner-sandbox/warehouse-associate-night-oakland",
  candidate: {
    firstName: "Jordan",
    lastName: "Lee",
    email: "jordan.lee@apply.example.com",
    phone: "+13125550123",
    zip: "60616",
  },
});

// The application runs in the background. Webhooks tell you when it changes, or read it:
const application = await tsenta.applications.get(applicationId);

if (application.status === "NEEDS_ANSWERS") {
  await tsenta.applications.answer(applicationId, {
    answers: (application.questions ?? []).map((question) => ({ questionId: question.questionId, value: "yes" })),
  });
}
```

Requests and responses are the API's JSON, key for key, so any JSON example in the API documentation is valid input. Timestamps stay RFC 3339 strings, and keys the SDK doesn't know yet are kept.

## Configuration

```ts
const tsenta = new Tsenta({
  apiKey: "sk_test_...", // default: the TSENTA_PARTNER_KEY environment variable
  timeout: 30_000, // milliseconds per attempt, default 60 seconds
  maxRetries: 3, // default 2, so at most 3 attempts
});
```

| Option | Default | |
| --- | --- | --- |
| `apiKey` | `TSENTA_PARTNER_KEY` | Your partner key. Surrounding whitespace is dropped (what `trim()` removes), such as the line break a key read from a file ends in. Only a key left out reads the environment: a key you pass that is then empty throws `TsentaError` and never falls back to `TSENTA_PARTNER_KEY`, which might be a live key. So does a client with no key, or with a key that has any other character outside `!` to `~`. The error never holds the key. |
| `baseUrl` | from the key | The sandbox (`SANDBOX_BASE_URL`) for an `sk_test_` key, the live API (`LIVE_BASE_URL`) for any other. Surrounding whitespace and trailing slashes are dropped, an empty one counts as not given, and anything else but an absolute `http` or `https` URL with no user, query or fragment throws `TsentaError`. |
| `timeout` | `60000` | How long one attempt may take, in milliseconds: above 0 and at most 2147483647. |
| `maxRetries` | `2` | How many times to retry a failure that is safe to repeat: a whole number from 0. |
| `fetch` | the platform's | The `fetch` to send requests with, for a proxy, logging or tests. It is called on its own, never as a method, so `window.fetch` works as it is. |
| `defaultHeaders` | none | Headers sent with every request. One never replaces a header the SDK sets on that request (`Authorization`, `Accept`, `User-Agent`, `Content-Type`, `Idempotency-Key`, `X-Request-Id`) or a header option given to the call. Any other is sent as given, such as an `X-Request-Id` on a call with no `requestId`. Names compare in any case. |

A setting the client can't use throws `TsentaError` when the client is made: a key or base URL as above, a `timeout` or `maxRetries` out of range, a header value with a character it can't send (below), or a `defaultHeaders` name HTTP doesn't allow or manages itself (`Connection`, `Content-Length`, `Expect`, `Host`, `Keep-Alive`, `Proxy-Connection`, `TE`, `Trailer`, `Transfer-Encoding` and `Upgrade`, which would make every call hang or fail).

If you resell to customers of your own, every method takes a `customer` option (`X-Tsenta-Customer`): each customer has a request limit of its own, so one busy customer never uses up another's. For a client that sends one customer on every call, put it in that client's `defaultHeaders`. A `customer` option given to a call replaces it:

```ts
const forCustomer = new Tsenta({ defaultHeaders: { "X-Tsenta-Customer": "cust_123" } });
```

Every method takes an options object last. It has `requestId` (sent as `X-Request-Id`, to match a call in your logs to Tsenta's), `timeout`, `maxRetries` and an `AbortSignal` as `signal`, and the headers the operation declares: `idempotencyKey`, `member` and `customer`.

```ts
const controller = new AbortController();
const usage = await tsenta.usage.get({ requestId: "sync-42", timeout: 5_000, signal: controller.signal });
```

The SDK refuses these before sending anything, with a `TsentaError` that names what it refused and never a header's value:

- A header value with anything but tab and the characters from space to `~` (`requestId`, `member`, `customer`, `idempotencyKey` and every default header). No Tsenta ID has any other, such as a line break or a letter outside ASCII. A value you give a call loses its surrounding spaces and tabs first.
- An empty `member` or `customer`, or one of only spaces and tabs, as an option or the tools' `member` argument. The API refuses an empty one, and leaving it out would widen the call from one member, or one customer, to your whole account. An empty `requestId` or `idempotencyKey` counts as not given instead.
- A path value of `""`, `.` or `..`, which a URL reads as a move to another resource: `members.gmail.disconnect(".")` would otherwise reach `DELETE /users/gmail`.
- A query number that isn't finite, and a body JSON can't hold: NaN or an infinity anywhere, a BigInt, a function, or a body that refers to itself. `JSON.stringify` would send NaN as `null`, which the API reads as the field left out. An empty list in a query is left out.

A method never throws when you call it: its promise rejects with the error, as with any other, and an `...All` iterator's `next()` does.

## Resources and methods

Arguments come in this order: path values, then a required header (the tools' `member`), then the body or the query, then the options.

| Method | Request | What it does |
| --- | --- | --- |
| `applications.create(body, options?)` | `POST /applications` | Accept an application and reserve prepaid credit. |
| `applications.check(body)` | `POST /applications/check` | Check which job URLs an application would be accepted for. |
| `applications.get(applicationId)` | `GET /applications/{applicationId}` | Read the latest application event. |
| `applications.answer(applicationId, body)` | `POST /applications/{applicationId}/answers` | Answer screening questions and resume the application. |
| `applications.review(applicationId, body)` | `POST /applications/{applicationId}/review` | Approve, with edits, or reject a filled form waiting for review. |
| `recommendations.search(body)`, `searchAll` | `POST /recommendations` | Find eligible jobs within a ZIP radius. |
| `catalog.searchJobs(query?)`, `searchJobsAll` | `GET /catalog/jobs` | Search the jobs database within a posting window. |
| `catalog.getJob(listingId)` | `GET /catalog/jobs/{listingId}` | Read one job and its description. |
| `catalog.usage()` | `GET /catalog/usage` | Read jobs database access and quota. |
| `members.delete(externalUserId)` | `DELETE /users/{externalUserId}` | Purge the member, revoking their Gmail, deleting their application password and removing their Tsenta inbox and its mail, while keeping billing totals and the digests that prevent application replay. |
| `members.gmail.createConnectLink(externalUserId, body?)` | `POST /users/{externalUserId}/gmail/connect-links` | Make a link for the member to connect their own Gmail. |
| `members.gmail.get(externalUserId)` | `GET /users/{externalUserId}/gmail` | Read whether the member's Gmail is connected. |
| `members.gmail.disconnect(externalUserId)` | `DELETE /users/{externalUserId}/gmail` | Disconnect the member's Gmail. |
| `members.applicationPassword.get(externalUserId)` | `GET /users/{externalUserId}/application-password` | Read the member's application password. |
| `members.applicationPassword.set(externalUserId, body)` | `PUT /users/{externalUserId}/application-password` | Set your own password, or have Tsenta make one. |
| `members.mailSource.get(externalUserId)` | `GET /users/{externalUserId}/mail-source` | Read where Tsenta reads the member's employer mail. |
| `members.mailSource.set(externalUserId, body)` | `PUT /users/{externalUserId}/mail-source` | Choose where Tsenta reads it. |
| `members.inbox.get(externalUserId)` | `GET /users/{externalUserId}/inbox` | Read the member's Tsenta inbox. |
| `members.inbox.create(externalUserId, body?)` | `POST /users/{externalUserId}/inbox` | Create the member's Tsenta inbox, or read it if it exists. |
| `members.inbox.sendSandboxMessage(externalUserId, body)` | `POST /users/{externalUserId}/inbox/sandbox-messages` | Sandbox only: send the inbox a synthetic employer email. |
| `inbox.messages.list(query?)`, `listAll` | `GET /inbox/messages` | List your members' inbox mail, oldest first. |
| `inbox.messages.get(messageId)` | `GET /inbox/messages/{messageId}` | Read one message, with its text and HTML. |
| `customers.payments.get(customerId, query)` | `GET /customers/{customerId}/payments` | Read which of a customer's applications are paid for. |
| `customers.payments.record(customerId, body)` | `POST /customers/{customerId}/payments` | Record a customer's payment before you approve. |
| `usage.get()` | `GET /usage` | Read your prepaid balance and usage, in USD cents. |
| `credit.purchases.list()` | `GET /credit/purchases` | List your 50 most recent credit purchases. |
| `credit.purchases.create(body)` | `POST /credit/purchases` | Start buying credit by card. |
| `credit.purchases.get(purchaseId)` | `GET /credit/purchases/{purchaseId}` | Read one credit purchase. |
| `tools.list(member)` | `GET /tools` | List the compatibility tools, each with whether it only reads. |
| `tools.run(name, member, body)` | `POST /tools/{name}` | Run one of them for an existing member. |

Each method returns a promise of the response's type. The two deletes, `members.delete` and `members.gmail.disconnect`, answer `204` and resolve with nothing, whatever the body. Any other method rejects with an `APIError` when a success has no body, one that isn't JSON, or `null`, since its type promises a value. Every type is exported, along with an options type per method (`CreateApplicationOptions`, ...).

## Pagination

Recommendations, the jobs database search and inbox messages come in pages. Each has an `...All` method that takes the same arguments and iterates every item of every page, asking for the next page while the API says there is one:

```ts
for await (const message of tsenta.inbox.messages.listAll({ externalUserId: "member_123" })) {
  console.log(message.messageId, message.receivedAt);
}
```

It sends the cursor with the same filters (recommendations leave out `page`), stops if the API hands back a cursor it already sent, counting a `cursor` you started from as sent, and stops asking once your loop breaks. Each `...All` returns an async generator: it asks for one page at a time, even when `next()` is called again before the last call settles, and it runs once, so call the method again to start over. To keep a cursor between polls, read page by page with `list`, `search` or `searchJobs` and their `nextCursor`. Do the same for a long jobs database search: an `...All` iterator stops at the first error, and starting it over counts the pages it read against your quota again, while sending the failed page's cursor again counts only that page.

## Errors

The API's errors are thrown as `APIError`, or the subclass for their status:

| Class | Status |
| --- | --- |
| `BadRequestError` | 400, 413, 415 |
| `AuthenticationError` | 401 |
| `PaymentRequiredError` | 402 |
| `PermissionDeniedError` | 403 |
| `NotFoundError` | 404 |
| `ConflictError` | 409 |
| `GoneError` | 410 |
| `UnprocessableEntityError` | 422 |
| `RateLimitError` | 429 |
| `InternalServerError` | 500 and above |
| `APIError` | any other status, and a success with no body, one that isn't JSON, or `null`, where the method promises a value |

An `APIError` has the `status`, the API's `code` and `message`, the response's `requestId` (quote it when you contact Tsenta about a call), `missingFields` (for `422 missing_fields`, `invalid_edit`, `invalid_answer` and `invalid_resume`: the strings of the body's list), `rule` (for `422 invalid_password`), `retryAfter` in seconds, the parsed `body` and the response `headers`. A piece the response doesn't have, such as an empty `X-Request-Id`, is `null`. Its `toString()` reads like `404 application_not_found: Application not found (request req_1)`.

A request that gets no answer throws `APIConnectionError`, and an attempt that runs past its timeout `APITimeoutError`, a kind of `APIConnectionError`. A call cancelled with its `signal` rejects with the signal's reason. Every error the SDK makes is a `TsentaError`, and a plain `TsentaError` is something the SDK refused before sending: a setting the client can't use, or a header value, an empty member or customer, a path value, query value or body (see Configuration).

```ts
import { APIError, ConflictError } from "@tsenta/sdk";

try {
  await tsenta.applications.create(application);
} catch (error) {
  if (error instanceof ConflictError && error.code === "already_applied") {
    // The member already applied to this job.
  } else if (error instanceof APIError) {
    console.error(`${error}`); // 422 missing_fields: ... (request ...)
  } else {
    throw error;
  }
}
```

## Retries and idempotency

A failed attempt is retried, up to `maxRetries` times, when repeating it is safe:

| Failure | Retried |
| --- | --- |
| `429` with code `rate_limited`, or with no code | always |
| `429` with any other code (`inbox_full`, `jobs_quota_exceeded`, a customer cap) | never |
| `503` | always: the API answers `503` only before it has done anything a repeat would do again |
| `500`, `502`, `504`, no answer or a timeout | only for an operation that is safe to repeat, since a gateway's `502` or `504` can come after the API ran the request: all but the nine below |
| anything else | never |

These aren't retried after a `500`, `502`, `504`, no answer or a timeout, since the API may have acted on the first attempt:

- `applications.answer`, `applications.review`, `members.gmail.createConnectLink`, `members.inbox.sendSandboxMessage` and `credit.purchases.create`: a repeat would do it twice.
- `members.applicationPassword.set`: with `generate: true`, a repeat would replace the password the first attempt set. That attempt may have set one, or may still be setting it, so read the member's current password with `members.applicationPassword.get` when you need it, rather than setting another.
- `customers.payments.record`: calling it again is safe, since a payment is recorded once, ever, but `recorded` is then false for a payment the failed attempt recorded.
- `catalog.searchJobs`, `catalog.searchJobsAll` and `catalog.getJob`: each counts its jobs against your quota before answering, so a repeat would count them again. Under Bun they go with `keepalive: false`, on a connection of their own, so that Bun's `fetch` doesn't send them again by itself, as it does for a GET when a reused connection breaks before any answer.

The wait is the response's `Retry-After` when it gives one from 0 to 60 seconds, and otherwise 0.5 seconds doubling up to 8, less up to a quarter at random. A `Retry-After` over 60 seconds isn't waited for: the error is thrown with `retryAfter` set, for you to schedule. Aborting the `signal` ends a wait at once.

`applications.create` sends an `Idempotency-Key`, the same one on every attempt, so a retried application is never applied twice. The SDK makes a new key for each call. To retry an application yourself later, after the SDK has given up, make the key yourself and send it again with the same body:

```ts
const idempotencyKey = crypto.randomUUID(); // store it with the application you're sending
await tsenta.applications.create(application, { idempotencyKey });
```

The key must be a UUID: the API answers `400 invalid_idempotency_key` to anything else. An empty `idempotencyKey` counts as none, so the SDK makes one, and a default `Idempotency-Key` header never stands in for it. The same key with a different body is refused with `409 idempotency_conflict`.

## Webhooks

Tsenta signs each delivery's raw body in the `X-Tsenta-Signature` header. The webhook helpers need only your signing secret, no client or API key, and use Web Crypto, so they're async:

```ts
import { WEBHOOK_SIGNATURE_HEADER, WebhookSignatureError, webhooks } from "@tsenta/sdk";

export async function receive(request: Request): Promise<Response> {
  // The raw body, exactly as it arrived: never a body parsed and serialized again.
  const payload = await request.arrayBuffer();
  try {
    const event = await webhooks.constructEvent(payload, request.headers.get(WEBHOOK_SIGNATURE_HEADER), signingSecret);
    // Deliveries come at least once and can arrive out of order: deduplicate by event.eventId.
    await handle(event);
    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof WebhookSignatureError) {
      return new Response("Invalid signature", { status: 400 });
    }
    throw error;
  }
}
```

`webhooks.verifySignature(payload, signature, secret)` answers `true` or `false` without parsing, and never throws for a bad signature. The payload can be a `string`, `Uint8Array` or `ArrayBuffer`. The signature can be the header as your framework gives it: anything but a string is no signature, such as the `string[]` Node gives for a repeated header, or `undefined` for none. The signature and the secret lose surrounding whitespace first (what `trim()` removes), such as the line break a secret read from a file ends in. A secret that is then empty, or isn't a string, never verifies, so a secret that failed to load can't accept an event signed with an empty key. `constructEvent` throws `WebhookSignatureError` for a bad signature and a `SyntaxError` for a signed body that isn't JSON. `WEBHOOK_DELIVERY_HEADER` names the delivery ID header. Answer each delivery with a `2xx` within 10 seconds.

## Screening questions

An application without review stops at `NEEDS_ANSWERS` when the employer asks what Tsenta can't answer: answer every question in `questions` with `applications.answer`. A question with a list has `options`, the exact values you may send, and `choices`, the same values with the words the employer's form shows. On some application systems the values are internal codes (`"7302"`), so choose by `label` and send its `value`. `kind` says what kind of field it is, and `section` where it sits when the question doesn't say so itself: `"Work history · Example Company"` beside a past job's "Hours Per Week", or the question an "If yes, please explain" follows. `form` holds every field of the form, with what Tsenta filled in, so a question reads beside the fields around it: find one there by its `fieldId`.

```ts
const application = await tsenta.applications.get(applicationId);
if (application.status === "NEEDS_ANSWERS") {
  const answers = (application.questions ?? []).map((question) => {
    const answer = yourAnswerFor(question); // the words of a choice, or the text to send
    const choice = question.choices?.find((option) => option.label === answer);
    return { questionId: question.questionId, value: choice?.value ?? answer };
  });
  await tsenta.applications.answer(applicationId, { answers });
}
```

## Review before submit

With `reviewBeforeSubmit: true`, an application stops at `NEEDS_REVIEW` with the filled form. Every field with `needsAnswer: true` needs an edit before you approve, or the API answers `422 missing_fields`, as it does for an edit of only whitespace. An edit can't clear a required field: `null`, `""` or `[]` gets `422 invalid_edit`. Two helpers read the form, with no API call:

- `openFields(review)`: the fields that need an answer, in form order.
- `unansweredFields(review, edits)`: the fields the API would still count as unanswered, in form order: the open fields none of your edits answers, and the required, editable fields an edit empties. As the API counts them, an edit with an empty value answers nothing: `null`, a blank string, an empty list, or a list with no string that has a non-space character. When edits repeat a field, the last one counts.

They catch only empty answers, so the API can still answer `422 missing_fields` for an answer it can't use, such as one that still holds a blank to fill in like `[your title]`, or a date it can't read.

```ts
import { openFields, unansweredFields } from "@tsenta/sdk";

const { review } = await tsenta.applications.get(applicationId);
if (review) {
  const edits = openFields(review).map((field) => ({ fieldId: field.fieldId, value: yourAnswerFor(field) }));
  if (unansweredFields(review, edits).length === 0) {
    await tsenta.applications.review(applicationId, { reviewId: review.reviewId, decision: "approve", edits });
  }
}
```

Send `validateOnly: true` to check the edits without deciding.

## Sandbox

An `sk_test_` key goes to the sandbox, which simulates employers, so nothing reaches a real job. Every sandbox application stops at one question, "Continue this sandbox application?", with the options `yes` and `no`. Its sample jobs are at `https://jobs.example.com/tsenta-partner-sandbox/`, such as `delivery-driver-san-francisco` and `warehouse-associate-night-oakland`.

[examples/sandbox_flow.ts](examples/sandbox_flow.ts) runs a whole integration there for one new member: its application password, three applications (answered, reviewed and approved, reviewed and rejected), recommendations, its inbox, Gmail and mail source, credit, the jobs database, tools and customer payments, then deletes the member. It refuses to run with any key but an `sk_test_` one:

```sh
TSENTA_PARTNER_KEY=sk_test_... bun examples/sandbox_flow.ts
```

## Development

```sh
bun install
bun run typecheck
bun run build       # dist/cjs, then dist/esm/index.js over it
```

See the [partner API documentation](https://docs.tsenta.com/api/introduction) for more examples.
