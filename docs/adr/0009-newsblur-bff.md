# 0009. Serve a Lire-owned contract from the Worker over NewsBlur

## Status

Accepted.

## Context

The previous upstream blocks Lire's API access. NewsBlur replaces it: an official API, MIT-licensed
source and $99 a year for the Premium Archive plan. Its API does not look like the previous upstream's. Ids differ,
paging is by page number, and many failed writes answer HTTP 200. Forwarding client paths to it would
spread those quirks through the client.

The NewsBlur token must never reach the client bundle. An open proxy would let a stolen session
call any endpoint on the account.

## Decision

The Worker is a backend-for-frontend. It serves a Lire-owned contract and translates each call to
NewsBlur.

- **Shared core.** The translation lives in `src/shared/bff/`, pure and with an injected `fetch`.
  The Worker runs it over the real NewsBlur, and mock mode runs it over a fake NewsBlur fed by
  fixtures.
- **Ids.** A feed id is the numeric NewsBlur feed id as a string, a folder id is its title and an
  entry id is the `story_hash`. All three are stable and opaque to the client.
- **Streams.** `all`, `read`, `folder:<title>` and `feed:<id>`. The core sends `all` to
  `/reader/river_stories` with no `feeds[]`, since upstream then returns every active subscription,
  and expands a folder into `feeds[]`, answering `[]` without a call when it is empty. Rivers go as
  form-encoded POSTs, and `count` maps to `limit`, because a folder's feed ids can overflow a GET
  URL.
- **Paging.** The token is base64url JSON `{page}`, plus the query for search, because NewsBlur
  pages by number. The list ends on NewsBlur's `has_more` flag when the answer has it, and on a
  short or empty page otherwise, so the Worker works before and after the upstream flag deploys.
- **Unread counts.** The count is `ps + nt + ng`, and rivers send `include_hidden=true`, so a list
  matches its count. Do not "fix" this to `ps + nt`. Counts cover only feeds present in the folder
  tree, because orphaned subscriptions still report counts.
- **User check.** Every read answer is checked against the user stored at sign-in. NewsBlur read
  views answer 200 with a fallback user's data on a bad token.
- **Failure rule.** A NewsBlur answer with `code < 1` or `errors` is a failure.
- **Preferences.** A deleted preference is stored as the JSON string `"null"` and dropped on read,
  because `set_preference` has no delete.
- **Feed cache.** The Durable Object caches `/reader/feeds` for 5 minutes and drops it on every
  subscription or folder write, and on every client refresh (`POST /api/feeds/refresh`), since a new
  newsletter sender adds a feed outside any Lire write. The cached answer also supplies the share
  token for the newsletter address, and a cache entry without it is refetched. A generation counter makes a read that
  started before a write skip its cache set.
- **Mark read.** The client batches: it flushes at 5 hashes or 10 seconds, and on `pagehide` or
  when the page is hidden, with `keepalive`. Pending ids are stored and sent again after a failed
  send or at the next start, see [0011](0011-persisted-mark-read-queue.md). The optimistic cache
  update stays instant.
- **Preview.** `GET /api/feeds/preview` is the one route that reads a feed's stories without the
  reader following it. It finds the feed by address through NewsBlur's feed search, then returns the
  first two stories of its first page, mapped to the entry fields and nothing else.

## Consequences

- The client never sees provider ids or NewsBlur response shapes.
- The Worker answers the contract, sign-in and telemetry routes and refuses other paths.
- The client and the Worker share the contract module in `src/shared/feedsApi/`, so the two
  cannot drift.
- A new route is a contract entry plus a handler, reviewed like any code change.
- Mock mode and the Worker run the same core, so a fixture exercises the real translation.
- The Worker adds one hop and a translation layer to maintain, and tracks NewsBlur behavior changes.
- Sign-in is covered by [0012](0012-newsblur-oauth.md).
- Detail: [architecture](../explanation/architecture.md).
