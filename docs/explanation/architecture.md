# Architecture

Lire is a single-user reader over NewsBlur: a static PWA on Cloudflare Pages, and a small Worker
that holds the credentials and serves a Lire-owned API, translated to NewsBlur calls (a
backend-for-frontend, [ADR 0009](../adr/0009-newsblur-bff.md)).

## Diagram

```text
Browser (lire.krebs.tech)
  │
  │  Cloudflare Access: login, policy, JWT on every request
  ▼
┌──────────────────────────────┐      ┌─────────────────────────────────────┐
│ Pages: static SPA            │      │ Worker lire-api (lire.krebs.tech/   │
│ React · TanStack Router ·    │ /api │ api/*)                              │
│ TanStack Query · Tailwind    ├─────►│ verifyAccess → matchRoute → handle  │
│ PWA service worker           │      │   contract: shared/feedsApi         │
└──────────────────────────────┘      │   translation: shared/bff           │
                                      │   NewsblurAuth Durable Object       │
                                      │   (NewsBlur grant, feed cache,      │
                                      │   onboarding state)                 │
                                      └──────────────────┬──────────────────┘
                                                         │ NEWSBLUR_HOST
                                                         │ Bearer access token
                                                         ▼
                                                     newsblur.com

Mock mode / demo build: the SPA swaps the HTTP transport for the same shared/bff core running
over a fake NewsBlur fed by fixtures, and never calls /api.
```

## Components

### SPA

The client is React with TanStack Router (file routes under
[src/client/routes/](../../src/client/routes/); `/credits` is the one route that renders while
signed out, see [One sign-in switch](#one-sign-in-switch)), TanStack Query for server state, Tailwind for
styles, and Zod to parse every response against the schemas in
[src/shared/feedsApi/](../../src/shared/feedsApi/). Vite builds it; the stack and versions are in
[package.json](../../package.json). The app has no server-side rendering: Pages serves the built
`dist/`, and every data call goes through one module,
[src/client/api/client.ts](../../src/client/api/client.ts).

The router sets `RouteError` and `RouteNotFound` from [notices/](../../src/client/components/app/notices/)
as its default error and not-found components. The reader route, `/stream/$streamKey/entry/$entryId`,
has its own error component, so a failed article replaces only the reader and the list stays visible.

Each HTTP call sends a new `X-Request-Id` UUID, and the Worker echoes it. An `ApiError` keeps it as
`requestId`, so the error screen, the browser error and the Worker lines of that request share one
id. A failed query or mutation logs a `request_failed` event through
[clientLog.ts](../../src/client/utils/clientLog.ts), which posts to `/api/log`. `RouteError`
reports its error to the AppSignal browser SDK in [errorReporting.ts](../../src/client/utils/errorReporting.ts)
and logs `render_failed`. Its report button posts to `/api/report` and shows the id that comes back.
The SDK sits in the main bundle and starts only in real mode; [ADR 0014](../adr/0014-appsignal-instrumentation.md)
has the scrubbing rules.

The reader sanitizes every article body with DOMPurify. A blog post renders inline under
`.prose-reader`. A newsletter, recognized by the `webfeeds--newsletter` wrapper in its HTML, renders
in a sandboxed `srcdoc` iframe on a full-width band, so the sender's own layout and colors
apply and the app's article styles cannot break it. An email that sets no colors of its own follows
the OS scheme, white or black; one with any inline color on a white page is inverted in the dark scheme, then images, video, svg and emoji are restored after the invert, as are saturated text, background and border colors (CSS background images stay inverted, and so does an emoji inside SVG text). An email with its own non-white page background keeps its colors in the dark scheme, with no invert. The parent sizes the frame to its content, scales an email wider than the frame down to fit so it never scrolls sideways, and forwards key
presses out of it. The reasons and limits are in
[ADR 0007](../adr/0007-newsletter-iframe.md).

A blog post keeps frames for YouTube and Vimeo, plus X, Bluesky, Instagram, Threads, TikTok and
Facebook frames that Lire builds from the provider's blockquote (`twitter-tweet`, `bluesky-embed`,
`instagram-media`, `text-post-media`, `tiktok-embed`, `fb-post`, `fb-video`) and a checked
permalink. Facebook covers posts and videos; `fb.watch` short links stay plain links, because a
short link cannot resolve client side. Every frame loads when the post renders. The X frame grows to its tweet: it posts its height, and the reader accepts that only from `platform.twitter.com` and from its own frame. The helpers are in
[embeds.ts](../../src/client/utils/embeds.ts). Every other frame is dropped, no third-party script
runs in the app's origin, and a newsletter never gets frames. The allowlist and the privacy cost
are in [ADR 0010](../adr/0010-reader-embeds.md).

The unread filter and the sort order are per device, not per account, and never in the URL. They
live in `localStorage` under `lire.view` ([viewPrefs.ts](../../src/client/utils/viewPrefs.ts)),
behind a small store that the stream route, the view toggles and the Navigator all read.

The stream route replaces a `feed:<id>` key with `all` once the feeds list has loaded and no longer
holds that feed, so Back, a deep link or a stale tab after an unsubscribe never lands on a dead
stream. Unsubscribing also drops that feed's cached streams and searches.

Adding a feed is the `/subscriptions/add` route ([subscriptions_.add.tsx](../../src/client/routes/subscriptions_.add.tsx)),
a three-step flow (find, name, categories) rendered by `AddFeed`. The current step is the route's
`step` search param, so each step has its own URL. A step change pushes history, so the browser Back
steps back through the flow, while the `/subscriptions` panels navigate with `replace`. A step past
the furthest one the draft allows redirects to that step with `replace`. The name step previews the
feed's two latest entries through `GET /api/feeds/preview`; a web feed shows its variants there
instead. Next stays enabled on an incomplete step: pressing it shows the error on the field
(`aria-invalid`, `aria-describedby`) and focuses it. The flow state lives in `useAddFeedFlow`.

The mosaic places every entry card absolutely from a known height, so an entry card never waits on a
measuring pass. A card with an image keeps a fixed 3:2 shape. A card without one is as high as its
content: [textHeight.ts](../../src/client/utils/textHeight.ts) counts the title's lines (one to
three) with canvas `measureText` and adds the fixed padding and gaps, and `layoutMasonry` takes
either an `aspect` or a `heightAt(columnWidth)` per item. The onboarding card is the one measured
item: it enters as `{ height, navigable: false }`, with the height that
[useElementHeight.ts](../../src/client/hooks/useElementHeight.ts) reads from its element, and it
stays out of the arrow walk. With no grid (loading, error, empty) it sits above the state in the
aside. The feed name on a card and in the reader header links to that feed's stream, and is plain
text when that stream is already open. The link on a card is out of the tab order, because the grid
keeps one tab stop. A feed that opens on its site (`lire.directOpen.<feedId>`) is never a
newsletter: the switch is hidden for one and a stored flag is ignored.

The UI speaks English and French, through a small in-house module in
[src/client/i18n/](../../src/client/i18n/) instead of a library
([ADR 0008](../adr/0008-in-house-i18n.md)). The catalog is one file per UI area under
`messages/`, each holding `en` and `fr` side by side, and `en` is the source of truth that `fr` must
match key for key. A component reads it through `useT()`, which returns a plain nested object
(`t.subscriptions.deleteTitle`). The locale lives in a store of the same shape as the view
preferences, built on `useSyncExternalStore`, so no React provider wraps the app. The store holds a
preference, `system`, `en` or `fr`, in `localStorage` under `lire.locale`, which the account menu's
language select writes. `system` follows `navigator.languages` and listens to `languagechange`, and
any other language resolves to English. The store also keeps `<html lang>` equal to the active locale.
Every `Intl` formatter, such as the relative times in `time.ts` and the feed list in the feed panel,
takes that locale. Feed titles, category labels, article content and server error text are data and
stay as they arrive. The PWA manifest, `index.html` and the Android strings stay English.

An installed PWA opens an external link in an in-app view: a Safari view on iOS, a Custom Tab on
Android Chrome. One click listener on the document, and one on each newsletter frame's document,
sends the link to a browser the user picks in the account menu instead ([externalLinks.ts](../../src/client/utils/externalLinks.ts)). The choice is
per device, in `localStorage` under `lire.externalBrowser`, and "This app" turns it off. The listener
skips same-origin and non-http links, the Access login host, downloads, modified clicks, clicks a component
already handled, and any link with `data-open-in-app`. `/dev/external-links` is an unlinked page to
test each target on a device.

On iOS, the link goes through the browser's own scheme (`x-safari-https://`, `googlechromes://`).
iOS fails an unknown scheme silently. So if the app still has focus 2 s later, as when Chrome is not
installed, the link opens in the app after all.

On Android, the installed PWA has no such escape. An installed Chrome app turns every `intent://` URL
back to Chrome into a Custom Tab, with or without an explicit package, task flags or a component,
and it ignores `googlechrome://`. So Android gets a Trusted Web Activity (TWA), a small native app
in [android/](../../android/) that shows the site full screen through Chrome. The page knows it runs
there from its launch URL, `/?source=twa`, which it keeps in `sessionStorage`. The marker survives a
Cloudflare Access login, which drops the `android-app://tech.krebs.lire` referrer. A link
becomes an intent to the app's own `OpenInBrowserActivity`
([OpenInBrowserActivity.kt](../../android/app/src/main/kotlin/tech/krebs/lire/OpenInBrowserActivity.kt)),
which opens it in the named browser as a plain tab. A missing browser falls back to the default
one. Chrome hides its address bar only when
[assetlinks.json](../../public/.well-known/assetlinks.json) lists the app's signing key. The file
lists two keys: the upload key, which signs the APK on GitHub, and the Play app signing key, which
signs the build Play delivers. How the app ships is in
[deploy.md](../how-to/deploy.md#android-app).

The account menu's Install Lire row shows only once the browser offers the prompt, and never in an
installed app: a standalone or minimal-ui window, an iOS home-screen app, or the Android app
(`isTWA()`), where the Android app link shows instead in Android Chrome. Fullscreen does not count,
so a fullscreen desktop tab still gets the install controls. The landing's install line is a button
under the same guard.

The checklist card's install row follows the same prompt, but it stays once offered, so clicking it
does not remove it. Its Install button shows only while the browser can still show the prompt. After
a dismissed or spent prompt the row keeps its place with a hint to use the browser menu, and it is
ticked on its own when the app is installed. On iOS and iPadOS Safari, which never offer the prompt,
the row stays and carries the "Share, then Add to Home Screen" hint. It is absent in any other browser
that never offers the prompt.
The card's See how action opens a native `<dialog>` that lays out the real tile and masonry, fed with
three local entries. Nothing in it queries or links: `MosaicTileCard` in
[MosaicTile.tsx](../../src/client/components/feed/mosaic/MosaicTile.tsx) takes its feed title and
direct-open flag as props, so it renders without the feed and preference queries and without routes.
The tile's check button, M or a touch swipe marks an entry read, and the card leaves the grid through
the same leave and relayout as the real Mosaic grid; a click on the card body does nothing, since the
real card opens the story. That state lives in the dialog. Once every card has left, Reset takes their
place and restores them. The dialog closes on Escape, its top-right X, or a click on the backdrop.
Nothing it shows touches the reader's stories. Below `sm` the dialog fills the screen, and its
Previous and Next footer stays at the bottom, below the scrolling tab content, with safe-area
padding. Two tabs, centred, split it: Mosaic holds the sample grid and the ways to mark a card
(swipe, check button, M), and Reader shows the real `ReaderHeader` with its Mark as read and close
buttons, and the real `PullAction` pull-up indicator, both fed with local sample data and inert.
Previous and Next step between the tabs. Both tabs list the same three ways, touch, mouse and keyboard, in that
order, and the tabs reset to Mosaic on every opening. The swipe example is the real card held mid-swipe by a
synthetic drag, as the `MosaicTile` story shows it, with no loop. `ReaderHeader` takes its feed
name as a prop, so the dialog fetches nothing.

The Play listing is offered only in an Android browser outside the app. `isAndroidBrowser()` in
[androidApp.ts](../../src/client/utils/androidApp.ts) is true when the user agent says Android and
`isTWA()` is false. The landing's Play badge, the Android app link in the account menu and the one on
the Credits page all call it, and none re-detects the platform. Inside the TWA all three are hidden.
The same module holds `PLAY_STORE_URL`, the listing link they share.

Sign-in in the TWA stays on one origin. The link to `/api/auth/login` is same-origin, and the
Worker redirects to NewsBlur to sign in, and the callback redirects home. The flow is in [auth.md](auth.md).

That module sits on a transport seam ([transport.ts](../../src/client/api/transport.ts)). The
HTTP transport ([adapters/http.ts](../../src/client/api/adapters/http.ts)) is a same-origin
`fetch` to `/api` with the session cookie; the fixture transport
([adapters/fixture.ts](../../src/client/api/adapters/fixture.ts)) runs the Worker's translation core
over a fake NewsBlur ([adapters/fakeNewsblur.ts](../../src/client/api/adapters/fakeNewsblur.ts)),
which replays JSON files. The
client maps a `401` to a `sign_in_required` error, and `useSignedOut`
([useSignedOut.ts](../../src/client/hooks/useSignedOut.ts)) watches the whole query cache for it, so a
sign-in failure on any query swaps the shell to the signed-out landing.

### Worker

The Worker `lire-api` ([wrangler.toml](../../wrangler.toml),
[src/server/worker.ts](../../src/server/worker.ts)) is bound to the route
`lire.krebs.tech/api/*`, so it shares the SPA's origin and needs no CORS. It answers only paths
under `/api/`: the sign-in routes, telemetry routes, and the routes of the Lire contract. How it authenticates
is the subject of [auth.md](auth.md).

The contract is the list in [src/shared/feedsApi/routes.ts](../../src/shared/feedsApi/routes.ts):
`matchRoute` maps a method and path to a route and its params, and anything else gets a `404` before
any session is read. The Worker never forwards a client path. It passes the matched route to
`handle` ([src/shared/bff/handle.ts](../../src/shared/bff/handle.ts)), which makes the NewsBlur
calls the route needs and answers in Lire's shapes. The client never sees a NewsBlur id or answer
shape: a feed id is the numeric NewsBlur id, a category is a top-level folder named by its title,
and an entry is a `story_hash`. The reasons and the rules the core enforces (counts, paging, the
user check, the `code < 1` failure) are in [ADR 0009](../adr/0009-newsblur-bff.md).

The core lives in `shared/` because it is pure and takes its `fetch` as an argument. The Worker
passes a `fetch` that adds the Bearer access token and calls `NEWSBLUR_HOST`; mock mode passes the fake
NewsBlur. A new route is a contract entry plus a handler. The contract bounds what a compromised
or buggy client can do with the owner's session: it cannot reach any other NewsBlur endpoint. The
Worker answers with its own JSON, never with upstream headers.

The Worker handles `/api/log` and `/api/report` separately from the NewsBlur BFF. It batches
structured log lines per request and sends them to AppSignal with `fetch` through `waitUntil` when
configured. The Worker also writes the lines to its console. A request id links lines to the
response; a verified session can add a pseudonymous log id. The sender and privacy trade-offs are
in [ADR 0014](../adr/0014-appsignal-instrumentation.md).

Web feeds, which NewsBlur builds from a page that is not a feed, take an asynchronous analysis. The
client posts the page URL to `/api/webfeeds/analyze`, which answers a `requestId`, or a `feedUrl`
alone when the page is already a feed, and the client then subscribes through the ordinary feed
route. Otherwise `useWebFeedStatus` polls the status route every 2 seconds until `done` or `failed`
and gives up after 90 seconds, because NewsBlur answers an unknown or expired id as pending. The
Worker keeps no job state: analyze and status skip the feed-list cache drop, and only the subscribe
write clears it. The client sends the picked variant's fields back unchanged and never builds XPath.
Subscribe needs Premium Archive and answers 403 `premium_required`, which the client tells from a
signed-out 403. A feed panel's reanalyze starts a new analysis, and applying a variant is another
`POST /api/webfeeds` with the same page URL. The route shapes are in
[../reference/api.md](../reference/api.md).

The preview route needs no analysis. `GET /api/feeds/preview?url=` runs NewsBlur's feed search for
an address the reader does not follow, reads the feed's first page and answers its two latest
stories, so the client can show entries before a subscription.

The Durable Object also caches the folder tree (`/reader/feeds`) for five minutes, since most
reads need it, and drops it on every subscription or folder write. A refresh drops it too
(`POST /api/feeds/refresh`), because NewsBlur adds a feed by itself when a new newsletter sender
writes in. The same cached answer carries the share token that the newsletter address derives from. NewsBlur can list that feed in `feeds` before it places it in a folder, so the library shows an unplaced feed in the root.

The same object also holds the onboarding checklist state (`GET` and `PATCH /api/onboarding`). NewsBlur
has no place for it, and it is not a read cache, so the folder-tree drops leave it alone.

## Mock mode is the default

[client.ts](../../src/client/api/client.ts#L43) treats every value of `VITE_API_MODE` other than
`real` as mock mode. `yarn dev`, the unit tests, Storybook and the device e2e projects therefore run on fixtures with
no Worker, no Access and no account, and only the production deploy sets `real` explicitly. The
default errs toward the mode that cannot leak personal data or spend upstream quota.

In mock mode the fixture transport matches the same routes and runs the same `handle` as the
Worker, over `createFakeNewsblur`: an in-memory NewsBlur that answers every upstream call the core
makes, and keeps read state and folder changes. A fixture therefore exercises the real translation,
not a parallel one.

The same file compares the literal env value rather than calling `isMockMode()`, so that the
bundler drops the fixture chunk from a real build. A secret gate in CI checks that the real
`dist/` carries no seed fixtures (see [tooling.md](tooling.md)). Which fixture set loads, seed or
recorded, is in [../reference/fixtures.md](../reference/fixtures.md).

## The demo build

`yarn build:demo` is a mock build over the seed fixtures with `VITE_DEMO=true`. The root route
then renders `DemoBanner` and never shows the signed-out landing: `useSignedOut` answers "signed in"
whenever `VITE_DEMO` is `true` ([useSignedOut.ts](../../src/client/hooks/useSignedOut.ts)). The result is a public showcase on
`demo.lire.krebs.tech`, outside Access. Since it is public, it carries no recorded profile value;
the demo gate enforces it on a machine that holds the recording.

That public host also serves [privacy.html](../../public/privacy.html), the privacy policy that the
Play listing links to. The real host sits behind Access, so Play could not read the page there.
Change the page when the app starts to handle a new kind of data.

The showcase is not read-only. The fixture transport applies writes (mark as read, subscription
and category edits, preferences, the onboarding checklist) to in-memory state, and nothing in the demo build blocks them.
A reload restores the seed, including pending read marks, which a mock build keeps in memory only. The preferences bucket and the onboarding state persist in `localStorage`; the
banner's Reset button clears both ([DemoBanner.tsx](../../src/client/components/app/demo/DemoBanner.tsx)).
Nothing a visitor does reaches an account.

| | Demo | Production |
| --- | --- | --- |
| Build command and env | [`build:demo`](../../package.json): `VITE_API_MODE=mock`, `VITE_DEMO=true`, `VITE_FIXTURES=seed` | [`deploy:spa`](../../package.json): `VITE_API_MODE=real` only |
| Data source | Seed fixtures ([fixture.ts](../../src/client/api/adapters/fixture.ts)) | The owner's live account, through the Worker |
| Network | No `/api` calls ([client.ts](../../src/client/api/client.ts#L43)) | Same-origin `/api`, served by the Worker |
| Auth | None ([useSignedOut.ts](../../src/client/hooks/useSignedOut.ts)) | Cloudflare Access with the owner pin ([auth.md](auth.md)) |
| Host and visibility | `demo.lire.krebs.tech`, public | `lire.krebs.tech`, private |
| Pages project | `lire-demo` | `lire` |
| Build gates | Recorded profile and secrets ([check-demo-brand.ts](../../scripts/check-demo-brand.ts)) | Secrets |

The host, visibility and Pages project rows are in [deploy.md](../how-to/deploy.md#pages-projects-and-domains).

## Storybook

Storybook ([.storybook/](../../.storybook/)) is its own surface, built and deployed apart from the
app by its own CI jobs ([ci.yml](../../.github/workflows/ci.yml)). Its Vite config drops the app's
route generator, service worker plugin and second React plugin
([main.ts](../../.storybook/main.ts)), because those only make sense for the real app. Stories
double as tests: the `storybook` Vitest project runs them in a browser with the a11y addon. A
`locale` toolbar global switches every story between English and French. The Docs pages follow the
OS color scheme through a themed container ([ThemedDocsContainer.tsx](../../.storybook/ThemedDocsContainer.tsx)),
and `preview.css` lets the canvas and Docs scroll, which the app's fixed-height `body` would block.

The built Storybook is deployed public at `storybook.lire.krebs.tech`, outside Access. What keeps it
safe is the demo gate, `yarn check:demo storybook-static`
([check-demo-brand.ts](../../scripts/check-demo-brand.ts)). On a machine that holds a recording, it fails on the
recorded profile id or email. It runs in the `storybook`
CI job and in `deploy:storybook` before the upload. The story data comes from the committed seed
fixtures, which the gate checks rather than assumes.

## PWA

[vite.config.ts](../../vite.config.ts) runs the service worker plugin
([serviceWorker.ts](../../scripts/vite/serviceWorker.ts)), which builds [sw.ts](../../src/client/sw.ts)
with a nested Vite build after the main build and injects the precache list. The manifest is the
static [manifest.webmanifest](../../public/manifest.webmanifest), and
[registerSW.ts](../../src/client/utils/registerSW.ts) registers the worker with `workbox-window`.
The plugin replaces the earlier PWA plugin, whose `workbox-build` pulled outdated `glob` and
`minimatch` versions, and the worker already used the Workbox runtime packages directly. `yarn dev` runs no
worker: `registerSW` only unregisters any worker left from an earlier build. The worker precaches the built assets
and falls back to `index.html` for navigation. The NewsBlur logo and the two Google Play badges are
imported from `src/client/assets/`, so the worker precaches them with the rest of the build. The fallback denylists `/api/`, because the Worker
redirects through `/api/auth/login` and `/api/auth/callback`: if the service worker answered that navigation with the
SPA shell, the sign-in would never run. It also denylists `/cdn-cgi/`: Access returns from its login
to `/cdn-cgi/access/authorized`, which sets the session cookie, and the SPA shell would swallow it. Because `yarn dev` runs no worker, the fallback route is never exercised there.

The worker also holds a `sync` handler. Marks, read and unread, wait in an IndexedDB store
([markStore.ts](../../src/client/api/markStore.ts)) that the page and the worker share. The
page queue registers the `mark-read` sync tag when it may not deliver: on hide, in parallel with the
keepalive flush, and after a retryable failure while the page is hidden. A visible page retries
through the `online` replay and at start. The worker then replays both stored lists, reads and unreads, to `POST /api/entries/mark`
([markSync.ts](../../src/client/api/markSync.ts)). Background Sync exists only in Chromium
and the Android app. Elsewhere the page flushes on hide and replays stored ids at the next start
and when the browser goes online. The real build runs all of this; the mock build keeps the ids in
memory and registers no sync. Both marks queue as `{ id, state, userId }` rows and wait 10 seconds; a mark that is the opposite of a
queued one cancels it, so a quick toggle sends nothing. One request carries `{ read, unread }`. [0011](../adr/0011-persisted-mark-read-queue.md) records why.

The first list fetch of a session waits for the start replay (`whenReplayed` in
[markQueue.ts](../../src/client/api/markQueue.ts)), so marks an earlier session left stored
reach NewsBlur before the page reads. The replay starts only once the page knows the user, and the
queue drops rows of another user. Sign-out clears the queue ([auth](auth.md#sign-out)). The wait is capped at 3 seconds, so a slow or stuck replay
delays the first read but never blocks it. `flush()` also waits for batches already on the wire, so
a refetch never overtakes a mark. Every stream, search and counts fetch sends the waiting marks
first, so a list or a count never comes back with a mark still held in the 10 s batch. The start
replay and that send share the 3 second cap, so a read POST that hangs never holds the lists.
A refresh waits for its writes too: `settleWrites` in [queries/refresh.ts](../../src/client/api/queries/refresh.ts)
flushes the queue and waits for running mutations, such as a mark unread or a feed edit, so the
refetch never returns the state from before a write. Mark mutations, read and unread, are left out of the mutation wait,
because the flush covers them. The flush and the wait share one 3 second cap, so a paused offline
mutation never blocks a refresh.

Renaming a category and editing a feed are optimistic, like the preferences: the cache changes
before the request returns and rolls back on failure, so the old name never shows while the panel
closes. A category id is its folder title, so a rename also rewrites the id in the feeds'
`categoryIds`, the counts and the stored category order. A panel that closes after a rename skips
its exit animation. A category panel whose last feed leaves swaps to the empty panel only once the
save settles, so a failed save keeps its message.

A device that sat in the background holds stale lists, and nothing refetches on focus: the stale
time is ten minutes. [useRefreshOnForeground](../../src/client/hooks/useRefreshOnForeground.ts)
fires when the page returns after more than 60 seconds hidden, and skips a refresh while another
is still running. `useRefreshAllLists` in
[queries/refresh.ts](../../src/client/api/queries/refresh.ts) then settles the writes (the queue flush and the
running mutations, for at most 3 seconds) and invalidates every stream,
search and entry cache plus the counts. The reader's own list refetches in
place, on every tier: it keeps its pages and position, with no trim, no scroll to the top and no
skeleton, and pagination waits until the refetch lands, because a next-page fetch would cancel it.
A user refresh that starts during that refetch waits for it to settle, then runs as usual; a return
that finds a user refresh running skips its own refetch.
The other cached lists and open entries refetch only
while active. A global `refetchOnWindowFocus` would refetch every list at once.

Every refresh refetches the counts, the categories and the feeds before the lists, so a new
subscription shows up and the unread count never moves without the list it describes. A failed
counts fetch does not stop the lists. The counts do not poll and a mount does not refetch them: they
refresh with a list refresh or after a read mark. Every mark, read or unread, names the list it was
marked from, and marks every other cached stream and search list stale without refetching any. The
source list stays fresh, so the view does not jump and does not drop the entry, and any other list
refetches when it mounts. The source is fixed when the mark is made, so it holds when the mark
settles after its list has unmounted. A mark with no source list marks every list stale. A source
list already stale before the mark stays stale. A failed mark marks the other lists stale again at
rollback and at settle.

The counts and a list come from two NewsBlur calls, so the top bar can name more unread entries than
the list holds. An unread-only, unsearched list that has every page in checks itself against the counts. When
the counts landed after the list and name more unread entries than it holds, the list refetches in
place, once. A list fetched after the counts never retriggers, so a story that NewsBlur counts but
hides cannot loop. This covers a read mark, which refetches the counts, and an app open that finds a
fresh list cache.

Every user refresh behaves the same way: the top pull, the bottom pull, the button and the
shortcut. The foreground return is the exception (see above). Each waits for the same writes (at most 3 seconds), trims the list to page 1,
scrolls to the top and shows the mosaic skeleton until the first page lands. A user refresh that starts
while another user refresh runs reuses the running one. The pull wrapper, the indicator and the freshness row
stay mounted, so the gesture survives, and only the grid swaps for the skeleton. The bottom pull's
disc moves to the top edge for the duration. While a skeleton shows, on a refresh or a first load,
`MosaicSkeleton` sets `data-skeleton` on the `.scroll-pane`, which hides the pane's vertical
scrollbar. `scrollbar-gutter: stable` stays, so nothing shifts. The attribute lives on the pane
because [AppShell.tsx](../../src/client/components/app/shell/AppShell.tsx) owns it and the reader and
the subscriptions manager share the class. The bottom pull arms only at the true end of the list: no
next page, no fetch in flight and no next-page error. An empty result arms it too, so the no-results view refreshes the same way. It also calls `preventDefault` only after the
touch travels a few pixels, so a scroll that reaches the pagination sentinel is not swallowed.

The reader has a bottom pull of its own: past the article's end, a pull up takes the Mark exit, the
same as the header's Mark button, Escape or the scrim. Both pulls run on `usePull` in
[usePullToRefresh.ts](../../src/client/hooks/usePullToRefresh.ts). `usePullToRefresh` is the grid's
wrapper, and it holds the disc until the refresh settles. The reader passes a commit that returns
nothing, so its band slides straight back while the panel closes. The reader turns the top edge off,
so a pull down there stays a plain scroll. A newsletter's frame keeps touch events in its own document, so the reader passes that document to `usePull`, which listens there as well as on the pane. The pane still does the scrolling, so its edges still decide. The frame always fits its content, so the pane's end is the email's end and the bottom pull stays valid. The band (`PullAction` in
[PullIndicator.tsx](../../src/client/components/feed/status/PullIndicator.tsx)) is tinted like the card
swipe's action panel. The tint follows the pull's progress to the same 72px threshold, and the band
names the exit it will take. The two pulls never compete: each hook listens on its own
`.scroll-pane`, and the reader is a sibling of the grid's pane, never inside it. Below `lg` the
grid's pane is hidden while the reader is open, and at `lg`+ it is `inert` behind the scrim.

Updates are prompt-style. A new worker installs and waits. The page learns of it through
[pwaUpdate.ts](../../src/client/utils/pwaUpdate.ts) and shows `UpdateReadyToast` with Reload and Later.
`SWToast` ([SWToast/](../../src/client/components/app/notices/SWToast/)) picks that toast or `OfflineToast` from the state, and both build on `Toast`.
Reload flushes the read-mark queue for at most 2 seconds, then tells the worker to skip waiting, and
the page reloads once the new worker controls it. The page reloads at once when no worker waits or
the page has no controller, and 3 seconds after the request when the worker never takes control. The same toast announces once that the app opens offline.

A user-initiated optimistic mutation tagged `meta.notifyOnFailure` reports its failure. The `MutationCache` in [queryClient.ts](../../src/client/api/queryClient.ts) calls `reportWriteFailure`, and `WriteFailureToast` shows a notice for 6 seconds. Onboarding writes are untagged on purpose, so a failure there stays silent. A rollback without the tag stays silent too.

Later does not drop the update. The toast shrinks into the cog
(a CSS animation, `.toast-absorb` in [styles.css](../../src/client/styles.css)), a dot marks the cog, and the cog menu
keeps a "Reload to update" entry for as long as the update waits. The entry shows beside the toast
too. The animation aims at fixed offsets, so a change to the bar's size or padding must change them too. Reduced motion turns the flight into a short fade. The page asks
for a new worker every hour and whenever the tab becomes visible, because an installed app rarely
reloads on its own.

The browser's install prompt is kept from the moment it fires, because it can fire before the
landing mounts. [installPrompt.ts](../../src/client/utils/installPrompt.ts) listens from `main.tsx`
and clears the kept event on `appinstalled` or once the prompt is answered. Where the browser offers
it, the landing's install line is a button that shows it. On iOS and iPadOS Safari, which send no
prompt event, the line reads "Share, then Add to Home Screen" instead. iPadOS reports itself as a Mac,
so it is told apart by a touch-point check. A dismiss is saved per device under
`lire.installHintDismissed` and hides both the iOS hint and the Chrome button. Elsewhere the line
stays plain text. Once
offered, the line stays a button: after the prompt is spent it is disabled, not swapped out, so the
text does not move. After `appinstalled` in the same tab, the line becomes plain text in the same
box, with no button.

The build bakes the short git commit into `VITE_APP_VERSION`
([vite.config.ts](../../vite.config.ts)). The Credits page shows it at the foot as `Lire <version>`,
and the account menu does not. After a deploy, it tells the reader whether the installed app runs
the new service worker.

## Design & UX

### Three tiers, owned by CSS

The layout has three tiers: phone, tablet and desktop. The breakpoints are
`--breakpoint-sm` (40rem) and `--breakpoint-lg` (64rem) in
[styles.css](../../src/client/styles.css), and layout adapts through Tailwind's responsive
variants. [useTier](../../src/client/hooks/useTier.ts) reads the same thresholds through
`matchMedia`, but it exists for behavior that differs per tier, not for layout. Keeping layout in
CSS means the first paint is right before any script runs, and jsdom (which has no `matchMedia`)
sees the desktop tier instead of crashing.

When a component needs a different wrapper per tier, the wrapper changes and the content is
reparented into it; [../reference/conventions.md](../reference/conventions.md#tier-variants)
holds that rule.

### A shell that owns the viewport

The body is `100svh` tall and never scrolls: each pane scrolls on its own. The viewport runs with
`interactive-widget=resizes-content`, so on Android the keyboard resizes the whole layout viewport
and `svh` shrinks with it: a field stays visible above the keys, and the bottom app bar returns
after they close.

`svh`, not `dvh`, because of the Trusted Web Activity (the Android wrapper). After any in-tab load
inside it (a reload, the service-worker update reload, a navigation), `dvh` and `lvh` read 56 px
(the Chrome toolbar height) taller than the visible area, and no `resize` fires. `innerHeight`,
`visualViewport.height` and `svh` stay correct. A `100dvh` body then runs 56 px under the screen
and cuts the bottom bar. A fresh launch does not show it.

With that key set, Chrome on Android can also open a tab, or show one again, with a viewport that
runs under the gesture nav bar but reports no bottom safe-area inset. The bottom app bar then sits
half behind the nav bar. Any change to the viewport meta makes Chrome measure again, and on a
viewport that is already right the change fires no resize.
[viewportNudge.ts](../../src/client/utils/viewportNudge.ts) builds on that. At load (and twice
more, 0.5 s and 1.5 s later, because a reload can reach the fault late), after each burst of
resizes and each time the tab shows, it waits 100 ms and flips the mode to `resizes-visual` and
back. A flip that fixes the viewport fires one more resize, and the flip after it fires none, so
the flips stop by themselves. The cut can still show for that moment before the flip, and the bar
then moves up. The flip skips while a field has focus, because the keyboard would cover the field
for the two frames of the flip. The flip does not move `dvh`, so it cannot repair the 56 px
fault: only the `svh` sizing does.

### One sign-in switch

Sign-in state has no route of its own. `useSignedOut` is the one answer the root route and the routes
share: signed out when `/api/auth/status` says so, or when any query fails with `sign_in_required`.
In real mode, the root route waits for the first auth status before rendering a page. It shows a
neutral splash with no top bar while that request is pending. `/credits` remains available during
the check, and demo mode skips it. A network or server error ends the splash and keeps the existing
route behavior.

While signed out, the root route renders `SignIn` in place of the outlet, and `SignIn` is the
landing. The one exception is `/credits`, which the root route lets through, so the Credits page is
reachable without a grant. The app shell drops the top bar while signed out (`AppShell` takes a
`bare` prop), since the collections and the account menu have nothing to show. `/` still redirects to
the stream, which the root route turns into the landing. The cache-wide check means a session
the upstream revokes mid-session still lands the reader on the landing, whichever query noticed
first. When the browser has seen a signed-in user id, that landing explains that the session ended.
A fresh visit without a signed-in status stays on the plain landing. Queries never retry a `401`. A
`429` retries twice, each after the `retryAfter` the Worker sent (60 s when it is missing, capped at
2 min) ([queryClient.ts](../../src/client/api/queryClient.ts#L11-L16)).

### Empty-state art

An empty article list shows one of the "doing nothing" scenes above its text, picked at random when
the empty state mounts and again each time a refresh lands, never the same scene twice in a row ([MosaicEmptyArt.tsx](../../src/client/components/feed/mosaic/MosaicGrid/MosaicEmptyArt.tsx)).
Each scene has a day and a dusk WebP (`-light` and `-dark`) in [src/client/assets/empty](../../src/client/assets/empty).
The `emptySprites` Vite plugin ([emptySprites.ts](../../scripts/vite/emptySprites.ts)) packs them into two sheets, one per phase, behind the `virtual:empty-sprites` module. A build ships `empty-day-*.webp` and `empty-dusk-*.webp` instead of 46 files, and `index.html` gets a `prefetch` hint for each. The dev server serves the same sheets from `/__empty-sprites/`. Each image is a `div` that crops its cell with `background-position`.

`public/_headers` sets `Cache-Control: public, max-age=31536000, immutable` on the two sprite
sheets and the icon sprite (`/assets/empty-*` and `/assets/icons-*`). Their names carry a content
hash, so each build ships new names and browsers can keep an old one for a year. Other images keep
the Pages default. The demo and Storybook builds ship the same file, which is harmless.
The phase comes from the sun: the client asks `GET /api/sun` for its time zone
([api.md](../reference/api.md)) and refetches when `nextChangeAt` passes, so the image swaps live
at sunrise and sunset. While that loads, the image stays hidden, so a dark-scheme browser never shows dusk before day.
If it fails offline or answers 404 (a zone with no coordinates), the phase follows
`prefers-color-scheme` through `useColorScheme`. The image is
a labelled button: a tap cross-fades to the other phase until the sun phase next changes. The image
itself is decorative (`aria-hidden`), because the text below it already says the list is empty. The service worker precaches the two sheets with the other built
assets, so the art also shows offline. To add a scene, follow
[add-an-empty-state-scene.md](../how-to/add-an-empty-state-scene.md).
