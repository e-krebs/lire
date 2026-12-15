# API

The Worker ([worker.ts](../../src/server/worker.ts)) answers only under `/api/`. Any other path
gets a 404. Every `/api/` request first passes the Access check. When Access answers with a
redirect, the client navigates to `/api/auth/login` instead of reloading, because the service worker
serves the cached shell for page loads. The routes are the Lire contract in
[routes.ts](../../src/shared/feedsApi/routes.ts), translated to NewsBlur by the core in
[src/shared/bff/](../../src/shared/bff/) ([ADR 0009](../adr/0009-newsblur-bff.md)).

Every `/api/` response carries `Cache-Control: no-store`, and the client adapter reads with
`cache: "no-store"`, so no HTTP cache serves a stale list.

The Worker accepts a UUID in `X-Request-Id`, or generates one when absent or invalid, and echoes
it in every response the Worker returns. The client sends a new UUID with each request, and an
`ApiError` keeps it as `requestId`.

## Session cookie

`GET /api/auth/callback` sets `lire_session=<userId>.<token>`, with `HttpOnly; Secure; SameSite=Lax;
Path=/api; Max-Age=15552000`. `<userId>` is the NewsBlur user id and `<token>` is opaque. Every
contract route needs a cookie the Worker holds a token for. Without one, the Worker answers
`401 sign_in_required`, except `GET /api/auth/status`, which answers `200 { signedIn: false }`. The telemetry routes
accept signed-out callers as described below.

## Sign-in routes

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/api/auth/login` | Starts the NewsBlur OAuth sign-in. Stores a single-use `state` for 10 minutes, sets it in the `lire_oauth_state` cookie and redirects to NewsBlur's authorize page |
| GET | `/api/auth/callback` | Finishes the sign-in. Checks the `state` against the cookie and consumes it, exchanges the code for tokens, stores them for the reader's user id, sets the `lire_session` cookie and redirects to `/`. Any failure answers 302 to `/?signin=<cause>` (`denied`, `expired` or `failed`), and sets no `lire_session` cookie |
| POST | `/api/auth/logout` | Revokes the cookie's token and clears the cookie. Answers 204, with or without a cookie. Non-same-origin or non-JSON requests answer 403 |

## Contract routes

Ids are opaque to the client: a feed id is the numeric NewsBlur id, a category id is the top-level
folder title, an entry id is the story hash. A stream key is `all`, `read`, `folder:<title>` or
`feed:<id>`.

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/api/auth/status` | `{ signedIn, userId, logId? }`, `signedIn` true when the cookie is valid and a grant is stored; `userId` is the NewsBlur user id then; `logId` is present when the secret is set. Without a valid cookie, `200 { signedIn: false }` |
| GET | `/api/profile` | `{ username, email? }` |
| GET | `/api/categories` | `[{ id, label, feedIds }]`, ordered by the `lire.categoryOrder` preference |
| POST | `/api/categories` | Create a category, body `{ label }`. 409 when a category already has the label |
| PATCH | `/api/categories/:categoryId` | Rename, body `{ label }`. 409 when another category has the label. Swaps the id in `lire.categoryOrder` |
| DELETE | `/api/categories/:categoryId` | Delete. `?moveTo=<id>` first moves its feeds to that category |
| GET | `/api/feeds` | `[{ id, title, siteUrl?, feedUrl?, iconUrl?, categoryIds, isNewsletter, senderEmail?, isWebFeed? }]`. `senderEmail` is present only on a newsletter whose `feedUrl` is `newsletter:<user pk>:<sender email>`, and absent when the third part is `list-id:<id>`. `isWebFeed` is present, and true, only on a web feed, whose `feedUrl` is `webfeed:<page URL>` |
| POST | `/api/feeds` | Subscribe, body `{ feedUrl, title?, categoryIds }` |
| POST | `/api/feeds/refresh` | Drop the Worker's cached feed list (kept 5 minutes), so the next read sees a feed NewsBlur added on its own, such as a new newsletter sender. Answers 204. The client sends it first on every refresh |
| PATCH | `/api/feeds/:feedId` | Rename or move, body `{ title?, categoryIds? }` |
| DELETE | `/api/feeds/:feedId` | Unsubscribe |
| POST | `/api/feeds/:feedId/reanalyze` | Analyze a web feed's page again, answers `{ requestId, url }`. Poll `requestId` as below, then send the picked variant and `url` to `POST /api/webfeeds`. 400 on a feed that is not a web feed |
| POST | `/api/webfeeds/analyze` | Analyze a page for web feed variants, body `{ url }`. Answers `{ requestId }` to poll, or `{ feedUrl }` alone when the URL is already a feed, to subscribe through `POST /api/feeds` |
| GET | `/api/webfeeds/analyze/:requestId` | `{ status: pending\|done\|failed, message?, variants, htmlHash?, pageTitle? }`. `variants` is empty until `done`; each is `{ label?, description?, fields, previews }`, with up to three plain-text previews `{ title?, url?, summary?, imageUrl? }`. NewsBlur keeps an analysis five minutes after its last event and answers the same for an id not started yet and an expired one, so both read `pending`. A malformed id answers 404 |
| POST | `/api/webfeeds` | Subscribe to a web feed, body `{ url, variantIndex, fields, htmlHash?, title?, categoryIds }`, with `fields` and `htmlHash` sent back as the status gave them. Answers 201 with the feed. On a web feed already followed it only swaps the variant, renames when `title` comes along, and answers 200. Needs Premium Archive: without it, 403 `premium_required` |
| GET | `/api/counts` | `{ all, feeds: { [feedId]: n }, categories: { [id]: n } }` |
| GET | `/api/streams/:streamKey/entries` | `?count&unreadOnly&order=newest\|oldest&cursor`, answers `{ items, cursor? }`. The cursor follows NewsBlur's `has_more` flag when the answer carries it (for a chained single feed, the last upstream call's flag). Without the flag, the cursor is left out on an empty page and on a page shorter than a full one: 6 stories for a feed, 12 for a river, or the `count` asked for; a read stream has no fixed page size, so it then ends on an empty page only. Rivers pass `count` to NewsBlur as `limit`. A single feed has no `limit`, so the Worker chains `ceil(count / 6)` upstream pages of 6 per page. `count` is capped at 50: a larger value answers 400. The client sends `count` on desktop only: 24 for rivers (all, category, read), 12 for a single feed. Phone and tablet send none |
| GET | `/api/entries/:entryId` | One entry |
| POST | `/api/entries/mark` | Mark read and unread, body `{ userId, read?, unread? }`, each a list of entry ids, at least one non-empty. `userId` is the user the batch was queued for. A body without `userId` answers 400 `bad_request`. When it is not the signed-in user, the Worker answers 409 `user_mismatch` and writes nothing, and keeps the session. The Worker sends the reads first, then the unreads one by one, because NewsBlur has no bulk unread. The client stores each mark as `{ id, state, userId }`, holds it for 10 s or 5 ids, and cancels it when the opposite mark of the same id is queued; an id is in one list only. A stream, search or counts fetch sends the waiting marks first; the service worker replays both lists here on a background sync. A retryable status (401, 403, 408, 429, 5xx) keeps the rows stored; any other 4xx drops them |
| GET | `/api/search/entries` | `?streamKey&q&count&unreadOnly&cursor`, answers `{ items, cursor? }`. The client sends the same desktop `count` as for a stream |
| GET | `/api/search/feeds` | `?q`, answers `[{ feedUrl, title, subscribers? }]` |
| GET | `/api/feeds/preview` | `?url=<feed URL>`, answers `{ entries }`, the two latest stories of a feed the reader may not follow. The Worker looks the URL up with NewsBlur's feed search and reads that feed's first page. Each entry is `{ title, url, summary?, imageUrl?, publishedAt? }`, with `publishedAt` in ISO 8601. 404 when NewsBlur finds no feed for the address, 400 when `url` is not a URL |
| GET | `/api/preferences` | The `lire.*` preferences, as a record of strings |
| POST | `/api/preferences` | A partial record. `null` deletes a key |
| GET | `/api/onboarding` | The signed-in reader's checklist state, `{ done, collapsed, dismissed }`. `done` holds the ticked step ids, and nothing stored reads as no step done, expanded and not dismissed |
| PATCH | `/api/onboarding` | A partial [`OnboardingPatch`](../../src/shared/feedsApi/types.ts). A `done` entry `true` ticks a step and `false` unticks it, each entry merged on its own. Answers 200 with the stored state |
| GET | `/api/newsletter-address` | `{ emailAddress }`, derived as `<username>-<share token>@newsletters.newsblur.com`. The username comes from the NewsBlur profile, the token from the feed list answer. 404 when either is empty |
| GET | `/api/sun` | `?tz=<IANA zone>`, answers `{ phase: day\|dusk, nextChangeAt }` from the Cloudflare position when its zone matches `tz`, else the zone's city |

`/api/sun` makes no NewsBlur call. A zone with no city (`UTC`, `Etc/*`, an unknown name) answers 404, and a malformed `tz` answers 400.

Preference keys are `lire.categoryOrder` and `lire.directOpen.<feedId>`
([preferences.ts](../../src/shared/feedsApi/preferences.ts)). The Worker rejects other keys with 400.

The Worker sends `Authorization: Bearer <access token>` and `User-Agent: Lire` upstream. NewsBlur bans a request with no user agent. Non-GET requests need a same-origin
caller, and POST and PATCH need a JSON content type. Creates answer 201 with the resource, PATCH
answers 200, and deletes, marks and preference writes answer 204. Errors are JSON: `forbidden`,
`not_found`, `bad_request`, `conflict` (409), `user_mismatch` (409), `sign_in_required` (401), `premium_required` (403),
`upstream_error` (502). NewsBlur's limit on the Worker's IP answers `rate_limited`, with
`retryAfter` in seconds, including a login or profile limit. The Worker rejects `<script` (any case)
and `../../../` in any path, query or body value with 400 `bad_request`, because NewsBlur bans the
shared IP on either sequence. The response and
request types are in [types.ts](../../src/shared/feedsApi/types.ts).

## Telemetry routes

`POST /api/log` accepts `{ events: [{ level, event, requestId?, fields? }] }` and answers 204.
`POST /api/report` accepts `{ requestId?, code?, route, appVersion, note? }` and answers 200
with `{ reportId }`. The optional request id in either body appears as `clientRequestId` in the
log. The schemas and allowed values are in [telemetry.ts](../../src/shared/feedsApi/telemetry.ts).
Route values are patterns, not URLs. The report note is free text, limited to 500 characters. The
error screen sends the `requestId` of the failed API call, when it has one, and the `code`
`render_failed`.

Both routes require Access, same-origin and JSON checks, but accept signed-out callers. Bodies are
limited to 8 KiB, and log batches to 1–10 events. Invalid bodies answer 400 and oversized bodies
413. A fixed one-minute window allows 60 events per signed-in user and 120 across all signed-out
callers; a report costs one event. Exceeding the limit answers 429 without logging the request.

## Environment

Names and roles only.

| Name | Kind | Role |
| --- | --- | --- |
| `VITE_API_MODE` | build | `real` targets the Worker, otherwise the fixtures |
| `VITE_FIXTURES` | build | `seed` forces the seed fixtures |
| `VITE_FIXTURE_LATENCY_MS` | build | Fixed fixture delay |
| `VITE_DEMO` | build | `true` makes the demo build |
| `NEWSBLUR_USERNAME`, `NEWSBLUR_PASSWORD` | local | Recorder login, listed in [.env.sample](../../.env.sample) |
| `NEWSBLUR_HOST` | Worker var | Base URL of NewsBlur |
| `NEWSBLUR_OAUTH_CLIENT_ID`, `NEWSBLUR_OAUTH_CLIENT_SECRET` | Worker secret | The NewsBlur OAuth client the Worker signs users in with, set by CI from GitHub secrets |
| `ACCESS_TEAM_DOMAIN` | Worker var | Access team domain that issues the JWT |
| `ACCESS_AUD` | Worker var | Expected JWT audience |
| `ACCESS_ALLOWED_EMAIL` | Worker secret | Owner email pin, set by CI from a GitHub secret |
| `APPSIGNAL_LOG_SOURCE_KEY` | Worker secret | Optional AppSignal log ingestion key |
| `APPSIGNAL_FRONTEND_API_KEY` | Worker secret, SPA build | Optional frontend monitoring key of the one AppSignal app. Reports unexpected Worker errors |
| `VITE_APPSIGNAL_FRONTEND_KEY` | build | Optional browser key, public and bundled. Takes the value of `APPSIGNAL_FRONTEND_API_KEY`. Browser errors need it in real mode |
| `APPSIGNAL_PUSH_KEY` | CI | Push key (Push API key) of the shared AppSignal app, read by `deploy:spa` to upload source maps |
| `LOG_ID_SECRET` | Worker secret | Optional HMAC key for stable log ids |
| `NEWSBLUR_AUTH` | Worker binding | Durable Object namespace holding each user's NewsBlur grant, the hashes of the browser tokens, the feed-list cache and the onboarding state |
| `E2E_COVERAGE` | test | `1` turns on Playwright coverage |
| `COVERAGE_DIR` | test | Output directory of the Vitest coverage scripts |

The Worker vars and binding are declared in [wrangler.toml](../../wrangler.toml) and typed in
[env.ts](../../src/server/env.ts).
