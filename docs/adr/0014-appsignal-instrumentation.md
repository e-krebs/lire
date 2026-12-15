# 0014. Send Worker instrumentation to AppSignal

## Status

Accepted. AppSignal ingestion of the Worker's NDJSON body remains to be verified after setup.

## Context

A maintainer needs to connect a user's report to server events without sending credentials or raw
NewsBlur user ids to a logging service. Cloudflare Workers Logs retains data for 3 to 7 days and
does not group errors. AppSignal B.V. is based in the Netherlands and states that application data
is hosted there and stays in the EEA. It offers a self-service data processing agreement and ISO
27001 certification.

Sentry is a US company. Third parties argue that the US CLOUD Act can apply even to data in its
Frankfurt region. Bugsink and GlitchTip were also considered and not chosen.

## Decision

Use AppSignal for Worker logs and unexpected errors, and for browser errors and client logs. Worker
and browser events go to one AppSignal app and are told apart by tags, so one set of keys serves
both. The Worker writes structured lines to its
console and batches them per request into an NDJSON POST to `/logs/json` using `fetch` and
`waitUntil`; a missing log source key skips sending. Delivery failures are silent, and
ingestion of this body shape still needs a live check. An unexpected exception is logged with
a sanitized event and error name, then reported through `@appsignal/javascript` `sendError` with the app's frontend monitoring key
(`APPSIGNAL_FRONTEND_API_KEY`, from Push & deploy settings), then rethrown. The SDK needs no
`nodejs_compat` and runs on its `fetch` transport in a Worker. The client is created inside `fetch`,
where `env` lives. It sends only `new Error("unexpected_worker_error")` named after the original
error, never its message, stack or cause. A missing key skips sending, and a wrong key fails
silently with a 401. Cloudflare's own uncaught-exception record is outside this logger's control.

A UUID identifies each request. A verified user may have a `logId`, the first 16 hex characters of
HMAC-SHA256 of the NewsBlur id with a Worker secret. It is a stable pseudonym and personal data,
not anonymous data. The secret permits a maintainer to find the user by testing candidate ids. A
report has an eight-character id and may include a free-text note, which is kept in AppSignal.
Other fields use an allow-list; headers, cookies, tokens and URLs with queries are not logged by the
application logger. See [the API](../reference/api.md#telemetry-routes) and
[diagnosis guide](../how-to/diagnose-a-user-bug.md).

The browser uses `@appsignal/browser` 1.0.0-beta.12, bundled into the main chunk. It starts only in
real mode, when `VITE_APPSIGNAL_FRONTEND_KEY` is set, and never in the dev server or the demo build.
That key takes the value of `APPSIGNAL_FRONTEND_API_KEY`, the public Front-end key of the same app.
It records no breadcrumbs, because the first one keeps the landing URL. Its `beforeError` rebuilds
each event from an allow-list: the message loses URLs, e-mail addresses and long tokens and stops at
100 characters. The stack header is rebuilt from that scrubbed message. Frames from this app's own
origin keep it with the path, so the uploaded source maps match, and drop query and hash; frames from
other origins shrink to origin and file name. The SDK posts to `https://appsignal-endpoint.net`, and
`privacy.redactPaths` turns the `/stream/...` routes into templates, so no id path leaves the
browser. The query allow-list is empty. Tags carry the log id, the request id and the route pattern, never a concrete
path. Client logs reach the Worker through `POST /api/log` and are deduplicated and rate-limited in
the browser. Source maps are built hidden in real mode, uploaded in `deploy:spa` with the Push key and
the commit id, then deleted from `dist/` before the deploy. A failed upload warns and does not stop
the deploy.

## Consequences

AppSignal's free plan retains data for five days and locks at its limit. Sources differ on whether
that limit is 30,000 or 50,000 requests. The browser SDK is beta, so its ingestion is unverified
until a browser error reaches the AppSignal app. Public Lire needs a privacy notice as a B14 follow-up.

Ask AppSignal support to confirm:

- How errors and requests count against the free limit, and the applicable limit.
- Error retention and what happens when the plan locks, including recovery.
- Whether standard contractual clauses (SCCs) apply to the chosen hosting and subprocessors.
- How to erase data associated with a log id, including report notes.
