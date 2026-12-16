# Changelog

## 0.2.0

- `Question` types the words of each choice beside its exact value (`choices`, `FieldOption[]`), its `kind`, its `section` (where it sits on the form, such as the past job an "Hours Per Week" is for, or the question an "If yes, please explain" follows) and its `fieldId`. `options` is unchanged.
- `ApplicationEvent.form` (`QuestionForm`): on `NEEDS_ANSWERS`, the form the questions are on, with what Tsenta filled in, as `ReviewField`s.
- `ReviewField.links` (`FieldLink[]`): the documents a field's words point at, such as a consent box's terms.
- `SubmittedForm.fields`: a field some forms take as a list of entries (education or past jobs) has as `value` a list of text, one per entry, as its review showed it.
- Doc comments list every `failureReason` value (`outcome_unconfirmed` is new) and every field `kind`, and the answers body takes up to 200 answers. A `422 invalid_answer` names the refused questions in `missingFields`.

## 0.1.0

First release.

- A client for every operation of the Tsenta partner API, generated from its OpenAPI document: applications, recommendations, the jobs database, members (Gmail, application password, mail source and Tsenta inbox), inbox messages, customer payments, usage, credit purchases and tools. Every request, response and enum has a type.
- `...All` async generators over every item of the paginated operations (recommendations, the jobs database search and inbox messages), which ask for one page at a time and stop when a cursor repeats.
- The API key, trimmed, from `TSENTA_PARTNER_KEY` when none is passed (a key passed empty throws, and never falls back to it), and the sandbox chosen for an `sk_test_` key.
- Checks before anything is sent, refused with `TsentaError`, which never holds the key or a header's value: a missing or malformed API key, a base URL that isn't an absolute `http` or `https` URL, a header value that isn't tab and space to `~`, an empty `member` or `customer`, a path value of `""`, `.` or `..`, a query number that isn't finite, a body JSON can't hold (NaN or an infinity, a BigInt, a function, a cycle), and a `timeout` or `maxRetries` out of range. The client's settings throw when it is made, and a call's reject the promise its method returns.
- Header values from a call lose surrounding spaces and tabs, and an empty `requestId` or `idempotencyKey` counts as not given. An empty list in a query is left out.
- `defaultHeaders` on every request, never replacing a header the SDK sets or a header option given to the call, and never one HTTP manages itself, such as `Content-Length` or `Transfer-Encoding`.
- Retries for what is safe to repeat (a `503` always, a `500`, `502` or `504` only where the operation is idempotent), after `Retry-After` or a backoff, a timeout per attempt, cancellation with an `AbortSignal`, and an `Idempotency-Key` that every attempt of an application reuses.
- An error class for each kind of API error, with its code, message, request ID (null for an empty one), missing fields (the strings of the body's list), password rule and `Retry-After`.
- Webhook signature checks with Web Crypto: `webhooks.verifySignature` and `webhooks.constructEvent`. The signature and the secret are trimmed, and a signature that isn't a string, or a secret that is empty, never verifies.
- Review helpers: `openFields` and `unansweredFields`, which counts an edit with an empty value as no answer, and a required, editable field an edit empties as unanswered, as the API does. They catch only empty answers.
- CommonJS with an ES module entry over it, so `import` and `require` share one copy of the SDK, with types for both, and no runtime dependencies. Runs on Node 20+, Bun, Deno and edge runtimes.
