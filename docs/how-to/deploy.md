# Deploy

Lire ships three static sites to Cloudflare Pages and one Worker. All four deploy from CI on every
push to `main` that touches what each one ships or depends on. A manual run deploys all four.

## What deploys how

| Target | Script | Trigger | Pages project / Worker |
| --- | --- | --- | --- |
| SPA | `yarn deploy:spa` | CI, push to `main` with `app` changes, or a manual run | `lire` |
| Demo | `yarn deploy:demo` | CI, push to `main` with `app` changes, or a manual run | `lire-demo` |
| Storybook | `yarn deploy:storybook` | CI, push to `main` with `storybook` changes, or a manual run | `lire-storybook` |
| Worker | `yarn worker:deploy` | CI, push to `main` with `worker` changes, or a manual run | `lire-api` |
| Android app | `./gradlew assembleRelease bundleRelease` in `android/` | CI, push to `main` that touches `android/`, or a manual run | A GitHub Release, and the Play internal track |

The first upgrade from the old auto-updating service worker waits until every tab or the Android
app closes. From then on, the update prompt flow works.

## Change-based deploys

The `changes` job in [ci.yml](../../.github/workflows/ci.yml) lists the files a push touched and
sets one output per area. Each check and deploy job runs only when its area changed.

| Area | Deploys and checks it turns on | Changed files that set it |
| --- | --- | --- |
| `app` | `verify`, `e2e`, SPA and demo deploys, `preflight` | `src/client/**`, `src/shared/**`, `public/**`, `index.html`, `vite.config.ts`, `fixtures/**`, the dist, demo-brand and story-order check scripts |
| `storybook` | `verify`, `storybook`, Storybook deploy, `preflight` | `.storybook/**`, `src/client/**`, `src/shared/**`, `src/test/**`, `public/**`, `fixtures/**`, `vite.config.ts`, `vitest.config.ts`, the demo-brand check script |
| `worker` | `verify`, `e2e`, Worker deploy, `preflight` | `src/server/**`, `src/shared/**`, `wrangler.toml` |
| `tooling` | `verify`, `e2e` | `src/test/**`, `e2e/**`, `scripts/**`, Playwright, Vitest, knip, lint and format config |
| `infra` | `preflight`, `check-live` | the provisioning, Access, Cloudflare API, live-check and deploy-targets scripts |

A change to `package.json`, `yarn.lock`, `.yarnrc.yml`, `.yarn/`, `.nvmrc`, a tsconfig file, the
[setup action](../../.github/actions/setup/action.yml) or ci.yml itself sets every area. So does a
changed file that no area list and no ignore list names (docs, Markdown, `android/`, `.claude/`
and a few dotfiles are ignored). A manual run sets every area. `preflight` runs when any deploy
runs, and `check-live` runs when any deploy ran.

## Force a full deploy

Run the CI workflow by hand to deploy everything: open the Actions tab, pick CI, choose Run
workflow and select `main`. The run skips the change filter, so every check and deploy runs. Use it
when a deploy failed and later commits skipped it, or after a rotated secret. `cloudflare-gate`
accepts a manual run only from `main`.

## CI gates

The `cloudflare-gate` job checks that `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` exist and
skips every Cloudflare job cleanly when they do not. The `preflight` job then runs
`yarn check:access` and `yarn provision:pages`, and every deploy job needs it. `preflight` also
fails while the `NEWSBLUR_OAUTH_CLIENT_ID` secret is not set. The SPA, demo and
Worker jobs need both `verify` and `e2e` green; the Storybook job needs the `storybook` job. A job
skipped by the change filter does not block a deploy, but a failed one does. The `check-live` job
runs last, once the deploys that ran finish, and runs `yarn check:live`. The `docs-links` job runs
the docs link gate on every run, because docs link to code paths and a rename breaks them. `verify`
runs lockfile dedupe, lint, knip, format, every typecheck, the credits gate, both coverage runs, the
export-coverage check, and the three build-and-secret gates. The `storybook` job runs the browser tests, the demo
gate on `storybook-static` and `yarn check:stories`. It skips when only docs, Android or other ignored
files changed. `e2e` also skips then, and runs on `app`, `worker` and `tooling` changes. See
[Run the tests](run-the-tests.md).

`yarn check:access`, `yarn provision:pages` and `yarn check:live` also run locally with the same
env vars set. `yarn deploy:spa` builds with `VITE_API_MODE=real` and runs `yarn check:secrets` before it
uploads the source maps to AppSignal, deletes them from `dist/`, and uploads the site.

After a deploy, an open app shows a toast that a new version is ready. Reload applies it, after
the app sends any read marks still waiting (for up to 2 seconds); Later keeps the current version until the next visit or
until every tab closes. An installed app checks for the new version every hour and when it comes to
the front. The Version on the Credits page tells which build runs.

## Secrets and variables

| Name | Where | Purpose |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | GitHub repo secret | Cloudflare API token for every CI job |
| `CLOUDFLARE_ACCOUNT_ID` | GitHub repo secret | Cloudflare account for CI |
| `ACCESS_ALLOWED_EMAIL` | GitHub repo secret, Worker secret | Owner email pin |
| `ACCESS_TEAM_DOMAIN` | `[vars]` in [wrangler.toml](../../wrangler.toml) | Access team domain |
| `ACCESS_AUD` | `[vars]` in wrangler.toml | Access application audience |
| `NEWSBLUR_HOST` | `[vars]` in wrangler.toml | NewsBlur base URL |
| `NEWSBLUR_OAUTH_CLIENT_ID` | GitHub repo secret, Worker secret | NewsBlur OAuth client id the Worker signs users in with |
| `NEWSBLUR_OAUTH_CLIENT_SECRET` | GitHub repo secret, Worker secret | Secret of that OAuth client |
| `APPSIGNAL_LOG_SOURCE_KEY` | GitHub repo secret, Worker secret | AppSignal ingestion key |
| `APPSIGNAL_FRONTEND_API_KEY` | GitHub repo secret, Worker secret, SPA build | frontend monitoring key of the one AppSignal app. Reports unexpected Worker errors, and the SPA build bundles it as `VITE_APPSIGNAL_FRONTEND_KEY` (public by design) |
| `LOG_ID_SECRET` | GitHub repo secret, Worker secret | HMAC key for log ids |
| `APPSIGNAL_PUSH_KEY` | GitHub repo secret, `deploy:spa` | Push key (Push API key) of the shared AppSignal app, uploads source maps |
| `LIRE_KEYSTORE_BASE64` | GitHub repo secret | Android signing keystore, base64 |
| `LIRE_KEYSTORE_PASSWORD` | GitHub repo secret | Password of that keystore and its `lire` key |
| `LIRE_PLAY_SERVICE_ACCOUNT_JSON` | GitHub repo secret | Google service account key that uploads the AAB to Play |

The API token carries these scopes:

- Account: Cloudflare Pages Edit, Workers Scripts Edit, Access: Apps and Policies Read, Access:
  Organizations, Identity Providers, and Groups Read.
- Zone `krebs.tech` only: Workers Routes Edit, DNS Edit, Zone Read.

CI passes `ACCESS_ALLOWED_EMAIL`, `NEWSBLUR_OAUTH_CLIENT_ID` and `NEWSBLUR_OAUTH_CLIENT_SECRET` to the Worker with
`wrangler deploy --secrets-file`, which never deletes existing secrets. The `deploy-worker` job
fails when `NEWSBLUR_OAUTH_CLIENT_ID` or `NEWSBLUR_OAUTH_CLIENT_SECRET` is empty. `[vars]` come from wrangler.toml on every deploy. A CI deploy fails
without the pin; a Worker deployed without it trusts the Access policy alone. Never commit a
secret value.

CI also passes the AppSignal and log id secrets. The secrets file omits empty values, so a
missing one does not fail deployment. Without the log source key the Worker does not send logs to
AppSignal; without the frontend monitoring key it reports no errors; without the log id secret it omits log ids.
The SPA build takes the same frontend monitoring key as `VITE_APPSIGNAL_FRONTEND_KEY`, and `deploy:spa`
takes `APPSIGNAL_PUSH_KEY`. Without the first the SPA sends no browser errors; without the
second the source maps are not uploaded. CI warns in both cases.

## AppSignal

1. Create an AppSignal account and Worker app with EU hosting. Sign the DPA in organization
   settings and set an alert email.
2. In AppSignal, under Logging, add a log source (HTTP JSON) and store its key as the GitHub
   repository secret `APPSIGNAL_LOG_SOURCE_KEY`. Store the app's frontend monitoring key (Push & deploy
   settings) as `APPSIGNAL_FRONTEND_API_KEY`.
3. Do not add a second AppSignal app for the browser. Worker and browser events share the app from
   step 2 and are told apart by tags. Store the Push key (Push API key) of the shared AppSignal app (Push & deploy settings) as the GitHub
   repository secret `APPSIGNAL_PUSH_KEY`. That is the only new secret. The SPA build reuses
   `APPSIGNAL_FRONTEND_API_KEY` as its browser key. The Front-end key is public by design, since the
   SPA bundle carries it.
4. Generate a secret with `openssl rand -hex 32` and store it as the GitHub repository secret
   `LOG_ID_SECRET`. Keep it available securely for [diagnosis](diagnose-a-user-bug.md).
5. Redeploy the Worker and the SPA, then verify that AppSignal receives a log and, once a browser
   error occurs, a browser error in the same app. The NDJSON ingestion body has not
   yet been verified against AppSignal. Ask support the questions in
   [ADR 0014](../adr/0014-appsignal-instrumentation.md).

## NewsBlur account

Sign-in needs a NewsBlur OAuth client, its id and its secret, as two GitHub secrets before the Worker
deploys. NewsBlur issues the client to the owner of the Lire deployment.

1. Add the GitHub repo secret `NEWSBLUR_OAUTH_CLIENT_ID` with the client id:
   `gh secret set NEWSBLUR_OAUTH_CLIENT_ID --repo e-krebs/lire`.
2. Add the GitHub repo secret `NEWSBLUR_OAUTH_CLIENT_SECRET` with the client secret.

After a secret changes, update it and redeploy the Worker. `NEWSBLUR_USERNAME` and `NEWSBLUR_PASSWORD`
are not Worker secrets: the recorder reads them from `.env.local` on your machine, and the Worker never
reads them (see [Record the fixtures](record-fixtures.md)).

## Cloudflare Access

The Access application is managed in the dashboard and checked by `yarn check:access` in CI. It
covers `lire.krebs.tech`, `lire-6s2.pages.dev` and
`*.lire-6s2.pages.dev`. Its policy admits the owner email only, with an `allow` decision. The check fails when a policy
differs from `ACCESS_ALLOWED_EMAIL`, or when the team domain or AUD differ from `ACCESS_TEAM_DOMAIN`
and `ACCESS_AUD` in wrangler.toml. See [Auth](../explanation/auth.md).

Set Session Duration to 1 month on the main application: in the Zero Trust dashboard, open Access
controls, then Applications, edit the application and change Session Duration on the Basic
information tab. A shorter value sends the owner through the Access login more often. The dashboard
alone holds this value, and `yarn check:access` does not check it. A shorter policy-level duration
or Global session timeout (Settings, Authentication) overrides it.

A second Access application, "Lire public icons", holds a Bypass policy for Everyone on four paths
of `lire.krebs.tech`: `/apple-touch-icon.png`, `/icon-*.png`, `/manifest.webmanifest` and
`/.well-known/assetlinks.json`. Without it, iPad Chrome fetches the home-screen icon without the
session cookie and gets the Access login redirect, so the icon is blank. Android cannot verify the
app's asset links either, so the Android app shows an address bar. Access picks the most specific path, so the rest of the host stays
closed. `yarn check:access` finds the main application by its AUD and ignores this one. To check the
bypass, run `curl -sI https://lire.krebs.tech/apple-touch-icon.png`. It must return `200` with an
image type.

## Android app

[.github/workflows/android.yml](../../.github/workflows/android.yml) builds the Trusted Web Activity
in [android/](../../android/) on every push to `main` that touches `android/`. Editing the workflow
file alone releases nothing; a pull request that edits it still builds the debug APK. It signs the APK with the
keystore secrets, builds a signed AAB next to it, and attaches both to a new GitHub Release named
`android-1.<run number>`. When the `LIRE_PLAY_SERVICE_ACCOUNT_JSON` secret exists, CI also uploads
the AAB to the Play internal track; without it the upload step is skipped. A pull request only
builds the debug APK and AAB, without the secrets. To ship a release without an Android change,
run the workflow by hand from the Actions tab.

A re-run keeps its run number, so a re-run after a Play upload fails on the version code. Start a
new run from the Actions tab instead.

To install or update the app from GitHub, open the latest `android-*` release on the phone,
download the APK and open it. Android asks once to allow installs from the browser.

The keystore and its password live in the owner's password manager. The CI secrets are copies of
them. The keystore is the Play upload key. Play re-signs the app with its own key, so a lost upload
key is reset through Play support. The APK on GitHub stays signed with the upload key. Lose the
keystore and the next GitHub APK cannot update the installed one: uninstall it first, then change
the fingerprint in [assetlinks.json](../../public/.well-known/assetlinks.json). To print the
fingerprint of a keystore, run:

```sh
keytool -list -v -keystore lire.keystore -alias lire | grep SHA256
```

To build a signed APK or AAB locally, set `LIRE_KEYSTORE_FILE` and `LIRE_KEYSTORE_PASSWORD`, then
run `./gradlew assembleRelease bundleRelease` in `android/` with JDK 17 and the Android SDK.

### First Play upload

The Play API refuses a new app, so the first upload is manual.

1. In `android/`, set `LIRE_KEYSTORE_FILE`, `LIRE_KEYSTORE_PASSWORD`, `LIRE_VERSION_CODE=1` and
   `LIRE_VERSION_NAME=1.0`, then run `./gradlew bundleRelease`. The bundle is
   `app/build/outputs/bundle/release/app-release.aab`.
2. In the Play Console, create the app with package `tech.krebs.lire`.
3. Open Testing, then Internal testing, then Testers, and create an email list.
4. Create a release, keep Play App Signing, upload the AAB and finish the setup tasks the Console
   asks for. Roll out.
5. Open the app signing page, the Play Console URL for the app that ends in `/keymanagement`. Copy
   the "Empreinte du certificat SHA-256" under both "Clé de signature d'application" and
   "Certificat de clé d'importation". Add each one to
   [assetlinks.json](../../public/.well-known/assetlinks.json) next to the existing fingerprint.
6. Uninstall the sideloaded APK, then install through the opt-in link on a tester phone. The
   signatures differ, so the two builds cannot update each other.

### Play service account

CI needs a Google service account to upload after the first release.

1. In the Google Cloud Console, create a project, then enable the Google Play Android Developer API
   in APIs & Services.
2. Under IAM & Admin, Service Accounts, create an account. Skip the role step.
3. On the account, open Keys, then Add key, then Create new key, then JSON. Note the account email.
4. In the Play Console, open Users and permissions, then Invite new users. Paste the email.
5. Under App permissions, add Lire and tick the permission to release to testing tracks.
6. Store the whole JSON file as the repo secret, then delete the downloaded file:

   ```sh
   gh secret set LIRE_PLAY_SERVICE_ACCOUNT_JSON < <the downloaded file>.json
   ```

The Play permission can take a few minutes to apply, so the first upload may fail with a permission
error. Start a new run.

## Pages projects and domains

`yarn provision:pages` creates any missing Pages project, custom domain and DNS record. It never
deletes or overwrites, and it fails when the `lire` project's pages.dev subdomain is not
`lire-6s2.pages.dev` or a DNS record points elsewhere or is not proxied.

- `lire` serves `lire.krebs.tech`, behind Access.
- `lire-demo` serves `demo.lire.krebs.tech`, public.
- `lire-storybook` serves `storybook.lire.krebs.tech`, public.

The Worker `lire-api` is bound to `lire.krebs.tech/api/*` on the `krebs.tech` zone. Its Durable
Object `NewsblurAuth` comes from the `v2` SQLite migration, which also deletes the previous
auth class and the token it stored. The first deploy after the move applies it.

## Deploy the Worker

CI deploys the Worker through the `deploy-worker` job. To deploy from a machine instead, set
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, write `ACCESS_ALLOWED_EMAIL`,
`NEWSBLUR_OAUTH_CLIENT_ID` and `NEWSBLUR_OAUTH_CLIENT_SECRET` to a JSON file, as one
object of strings, and run:

```sh
yarn worker:deploy --secrets-file <file>
```

Use JSON, not a `.env` file. The `.env` format cuts a value at its first `#`, so a secret
with a `#` reaches the Worker truncated.

The first visit after this deploy shows the SignIn screen, because no browser holds the
`lire_session` cookie yet. Its link signs in once.

Check the host is closed and the sites answer. The whole host sits behind Access, so an
unauthenticated request stops at the edge with a redirect to the Access login, not a Worker `403`:

```sh
yarn check:live
```

The Worker's fail-closed `403` is covered by the Worker tests.

## Demo

The demo is the SPA in mock mode on the seed fixtures, with no recorded data.

```sh
yarn build:demo
yarn check:demo
```

`yarn deploy:demo` runs both, then `yarn check:secrets`, then uploads. Check the result:

```sh
curl -sI https://demo.lire.krebs.tech
```

It returns `200` with no Access redirect.

## Storybook

Run it locally on port 6006:

```sh
yarn storybook
```

`yarn deploy:storybook` runs `yarn build:storybook`, then the demo gate on the output
(`yarn check:demo storybook-static`), then uploads `storybook-static`. The gate keeps the public
Storybook free of recorded data; the CI `storybook` job runs it too. Check
the result:

```sh
curl -sI https://storybook.lire.krebs.tech
```

It returns `200` with no Access redirect.

## Re-auth

When the Worker cannot reach NewsBlur for the reader, the SPA shows the sign-in screen and
`/api/auth/status` returns `{"signedIn":false}`. A rejected grant that the refresh cannot renew signs the
reader out, so signing in again is the usual fix. If sign-in fails for everyone, the client secret is
the usual cause: update `NEWSBLUR_OAUTH_CLIENT_SECRET` and redeploy the Worker.

1. Open `https://lire.krebs.tech/api/auth/login` and pass Access.
2. NewsBlur asks for a login, then the Worker redirects to `/`. A `400` page means the sign-in failed.
3. Confirm `https://lire.krebs.tech/api/auth/status` returns `{"signedIn":true}`.

## Local Worker limits

`yarn worker:dev` serves the Worker on `localhost:8787`, but every `/api` request returns `403`
until a valid Access JWT arrives, and the SPA in real mode needs `/api` on its own origin. Check
the Worker live after deploying it. A gitignored `.dev.vars` file can hold `ACCESS_ALLOWED_EMAIL`
for local runs.
