# Test infrastructure

The machinery behind the tests. Test style is in [testing.md](testing.md).

## Vitest

[vitest.config.ts](../../vitest.config.ts) defines three projects.

| Project | Script | Environment | Includes |
| --- | --- | --- | --- |
| `client` | `yarn test` | jsdom | `src/{client,shared}/**/__tests__/**/*.test.{ts,tsx}` |
| `server` | `yarn test:worker` | Node, with the Cloudflare shim | `src/server/**/__tests__/**/*.test.ts` |
| `storybook` | `yarn test:storybook` | Chromium via Playwright | the stories |

The `client` project runs in worker threads without isolation, so its test files share one jsdom
per worker and the setup file is what keeps one file's patches from reaching the next. It also sets
`VITE_FIXTURES=seed` and `VITE_FIXTURE_LATENCY_MS=0`
([fixtures.md](fixtures.md)). The config sets `process.env.TZ = "UTC"` on its first line, before any
worker starts, so the time tests do not depend on the host timezone. The locale preference resets to
`system` after each test, which resolves to English, because files share one jsdom.

### Shared setup in `src/test/`

| File | Role |
| --- | --- |
| [setup.ts](../../src/test/setup.ts) | Loads `fake-indexeddb` before any other import, because the read-mark queue replays stored ids when it loads. Starts MSW, runs cleanup, restores timers, `localStorage`, clears `sessionStorage`, restores the locale preference and the `HTMLElement` and `Element` prototypes, and resets the read-mark store and deletes every IndexedDB database after each test |
| [msw.ts](../../src/test/msw.ts) | MSW server with baseline `GET /api/{profile,categories,feeds,counts,search/feeds}` handlers, answered by the shared core over the fake NewsBlur on the seed |
| [fixtureBackend.ts](../../src/test/fixtureBackend.ts) | Serves `fixtureTransport` over MSW for every `/api/*` path |
| [renderApp.tsx](../../src/test/renderApp.tsx) | Renders the app with a memory router and a query client |
| [advanceTimers.ts](../../src/test/advanceTimers.ts) | `advance`, fake timers wrapped in `act` |
| [stubProperty.ts](../../src/test/stubProperty.ts) | `stubGetter` and `stubMethod`, which replace a getter or method on a real object for one test and put the original back when it ends. The replacement for `vi.spyOn` |
| [seedCategories.ts](../../src/test/seedCategories.ts) | Seed category id and URL key by label |

### Worker pool

The `server` project runs in Node. It aliases two Cloudflare modules to a local shim in
[src/server/__tests__/cloudflare](../../src/server/__tests__/cloudflare). `cloudflare:workers` gives the `NewsblurAuth` Durable Object an
in-memory key-value store. `cloudflare:test` exports `env`, `SELF` and `runInDurableObject`, the same surface the tests
used from the Workers pool. `env` holds fixed test values, including `ACCESS_ALLOWED_EMAIL`, `NEWSBLUR_OAUTH_CLIENT_ID`,
and `NEWSBLUR_OAUTH_CLIENT_SECRET`, and a `NEWSBLUR_AUTH` namespace whose stubs clone arguments and
results as an RPC call does. `SELF.fetch` calls the Worker's `fetch` and keeps `cf` on the request. The tests do not run
in workerd, so [the end-to-end suite](../../e2e) is the only check of the real runtime. The Worker tests stub `fetch`
for the NewsBlur calls. Tests are in [src/server/__tests__](../../src/server/__tests__).

### Storybook

[.storybook/](../../.storybook/main.ts) holds the config. [fixtures.ts](../../.storybook/fixtures.ts)
exports seed-based story data and [decorators.tsx](../../.storybook/decorators.tsx) the shared
decorators. [preview.tsx](../../.storybook/preview.tsx) sets `a11y.test` to `error` and adds a
`locale` toolbar global (English or French), which a global `beforeEach` applies through
`setLocalePreference`. That `beforeEach` also stubs `document.startViewTransition`, because a view
transition crashes headless Chromium 159. The file also holds the sidebar order, an inline `storySort` list of roots, each
followed by its groups, which [check-story-order.ts](../../scripts/check-story-order.ts) reads as
text. Stories live in `src/**/__stories__/`, and the Storybook plugin filter drops the app-only Vite plugins.

## Playwright

[playwright.config.ts](../../playwright.config.ts) defines seven projects.

| Project | Server | Specs |
| --- | --- | --- |
| `pixel-9-pro` | `yarn dev` on 3000, seed | all but the own-server specs |
| `ipad-air-4` | same | same |
| `desktop` | same | same |
| `states` | dev server on 3001, real mode | `states.spec.ts` |
| `demo` | dev server on 3002, demo build flags | `demo.spec.ts` |
| `pwa` | build and preview on 3003, `dist-e2e` | `pwa.spec.ts` |
| `login` | none, one Miniflare per test | `login.spec.ts` |

Every project runs with the `en-US` locale and the `UTC` timezone, set in the config's shared `use`
block. [locale.spec.ts](../../e2e/locale.spec.ts) switches the language and checks the French UI.

| File | Role |
| --- | --- |
| [global-setup.ts](../../e2e/global-setup.ts) | Loads every route once per server, and clears stale coverage |
| [global-teardown.ts](../../e2e/global-teardown.ts) | Writes the e2e coverage report |
| [fixtures.ts](../../e2e/fixtures.ts) | Extended `test` that collects JS coverage on `desktop`; holds the report options |
| [support/standalone.ts](../../e2e/support/standalone.ts) | Stubs standalone display mode and `navigator.standalone` before page scripts run |
| [support/worker.ts](../../e2e/support/worker.ts) | Bundles the Worker with `wrangler deploy --dry-run`, runs it in Miniflare, signs Access JWTs, and answers outbound fetches from a fake NewsBlur at `https://newsblur.test` |

`states.spec.ts` runs in the `states` project against the real-mode Vite server. It covers the
signed-out landing at phone, tablet and desktop widths, TWA and standalone display behavior,
empty-account pointers, and the pending-auth splash.

## Coverage

| Script | Provider | Output |
| --- | --- | --- |
| `yarn test:coverage` | v8, client and shared | `coverage/client` |
| `yarn test:worker:coverage` | istanbul, server | `coverage/server` |
| `yarn test:e2e:coverage` | Playwright and monocart, `desktop` only | `coverage/e2e` |

`COVERAGE_DIR` overrides the Vitest output directory. Per-file thresholds are 80% for statements,
lines and functions, and 100% for everything under `src/server/`.

[check-export-coverage.ts](../../scripts/check-export-coverage.ts) (`yarn check:export-coverage`)
reads the Vitest coverage reports and flags exported functions that no test calls.
