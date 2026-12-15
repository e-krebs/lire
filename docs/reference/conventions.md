# Code conventions

How `src/client` is laid out and which rules a linter checks. Test style lives in
[testing.md](testing.md).

## Components

Components live three levels deep under `src/client/components`, as `<root>/<group>/<component>`.
The seven roots are `primitives` (controls, feedback, icons, overlays), `app` (account, auth, demo
banner, notices, shell), `header` (top bar, location, views), `browse-menu` (menu, rows), `feed`
(mosaic, status), `reader` and `subscriptions` (manager, feeds, categories, add). Folder names are lowercase kebab-case. A new component goes in the group of the
screen area it serves, not in a new top-level file. A `__stories__` and a `__tests__` folder sit at
the group level, not beside each component.

A component with parts of its own becomes a folder: one file per component, a `shared.ts` for
class names and constants used by several files, and a constant used by one file stays in that
file. A folder with one public export holds the component in `index.tsx`. A folder with several
public exports gets an `index.ts` barrel, one file per export. A lint rule rejects an `index.ts`
that re-exports a single value.

Route errors and unknown routes render through `RouteError` and `RouteNotFound` in `components/app/notices`.

A component never defines JSX in a variable or a render helper inside another component. Make it
a component with props. A lint rule checks this in `src/client`, tests and stories excluded. An
exception takes an `oxlint-disable-next-line` with the reason.

## UI strings

Every user-facing string lives in the catalog under `src/client/i18n/messages/`, one file per UI
area (`common`, `shell`, `subscriptions`, `navigation`, `articles`, `onboarding`), and a component reads it with
`const t = useT()`.

- Add the key to the area file's `en` and `fr` together. `en` is the source of truth and `fr`
  is declared `satisfies Messages<typeof en>`, so a missing or mistyped French key fails the
  type check.
- A message is a string, or a function of one object argument: `({ count, label }) => ...`.
- A count uses the area file's `plural`, bound once with `pluralFor("en")` or `pluralFor("fr")`:
  `plural({ count, one, other })`, where `one` and `other` are functions of `count`. The CLDR rules
  of `Intl.PluralRules` pick the form, so French reads 0 as singular.
- `common.ts` holds the shared verbs and the strings of `components/primitives`, which must not
  depend on a domain area's file.
- `time.ts` keeps its few fixed words in a per-locale map, so the util does not import the catalog.
- Never translated: feed titles, category labels, article content, profile fields, and
  `error.message` from the server or from `src/client/api`. The dev-only `routes/dev.*.tsx` pages
  stay English.
- French uses a neutral register: infinitives and noun labels, with `vous` only where a pronoun is
  needed. It writes the typographic apostrophe `'` and the single ellipsis character `…`.

A sentence with a link in it is split into keys: the text before the link, the link's text and the
text after it. The Credits page does this with `lireDescription`, `mitLicence` and `lireLicenseAfter`.

A lint rule rejects raw text in JSX ([tooling.md](../explanation/tooling.md#custom-lint-plugins)).
Formatters take the active locale, cached per locale.

## Logging

Client code does not call `console`: `eslint/no-console` is an error outside the three places
[tooling.md](../explanation/tooling.md#custom-lint-plugins) names. It logs through `clientLog`
([clientLog.ts](../../src/client/utils/clientLog.ts)), which takes `{ level, event, requestId?, fields? }`
and sends nothing outside real mode. Errors a reader should see go to the browser SDK through
`reportError` ([errorReporting.ts](../../src/client/utils/errorReporting.ts)), which the route error
screen calls.

## Shared classes and motion

- The back link class is `backButtonClassName` in `components/primitives/controls/`. The top bar's
  back button and `BackLink` both use it. A new back link renders `BackLink`, not a copy of the class.
- The action buttons are `primaryClassName` and `secondaryClassName` in
  `components/primitives/controls/buttonClassNames.ts`. A new button imports them, never a sibling
  panel's copy. The secondary class carries no `flex-1`: the caller sizes it.
- Motion sits inside `@media (prefers-reduced-motion: no-preference)` or behind Tailwind's
  `motion-safe:`, so a reader who asked for less sees none. The landing demos follow this.

## Conditional styles

Style from state through attributes, not through class ternaries on JS values.

- Set a `data-*` attribute (`data-busy`, `data-empty`, `data-has-rest`) or use an existing one
  (`aria-busy`, `data-read`) and style with `data-busy:`, `group-aria-busy:` and the like.
- The app bar position is `<html data-bar>`. Use the `bar-bottom:` variant from `styles.css`.
- Only a CSS custom property carries a continuous value (a hue, a size).
- A ternary stays when it changes the content, the element order or the label, not just classes.

## Tier variants

Layout adapts in CSS. When a component needs a different wrapper per tier (`useTier`), the wrapper
changes and the content stays: React remounts a subtree when its root element type changes, so
the common content goes through `useReparentedContent` and each wrapper renders the slot.
`SidePanel` and `Navigator` are the reference.

## Hooks and utils

`src/client/hooks` holds hooks only, each file named `useXxx`. A helper a hook needs goes in
`hooks/utils`. Pure functions go in `src/client/utils`, such as `embeds.ts`, which checks and builds
the YouTube, Vimeo, X, Bluesky, Instagram, Threads and TikTok frame sources.
A lint rule checks the hook
file names. An external store and the hook that reads it live together in `utils`, as in `viewPrefs.ts` and `pwaUpdate.ts`
(`usePwaUpdate`, which drives `SWToast`), and `installPrompt.ts` (`useInstallPrompt`, which
drives the install line on the landing, including its iOS hint, the account menu's Install Lire row and the checklist's install row).
`writeFailure.ts` is another store in `utils`: `useWriteFailure` reads it, `reportWriteFailure` records a failure and `dismissWriteFailure` clears it. Tag a user-initiated optimistic mutation with `meta: { notifyOnFailure: true }` so its failure reaches the user; an untagged mutation fails silently.

## Stepper and step URLs

`Stepper` ([controls/Stepper.tsx](../../src/client/components/primitives/controls/Stepper.tsx)) is
the step list of a multi-step flow: numbered circles joined by a line that sweeps with color from
one number to the next and then clears, with the labels kept as screen-reader text. The flow
animates the step content out, then in, toward the side of the move (`StepPanel`). Its statuses come from `stepStatuses`, and `furthestStep` gives
the furthest step a draft allows, both in [utils/steps.ts](../../src/client/utils/steps.ts). A flow
keeps its current step in a search param validated against its step ids, such as `step=name` on
`/subscriptions/add`, so each step is a URL. `useStepFocus` moves focus to the heading of a step
once the step changes. `Stepper` is controlled: the caller owns `current`, only done steps are
clickable and the list is hidden below `sm`, so the caller provides a back path there (add-feed has
its Previous button). The add-feed flow is the `subscriptions/add` group, with its route in
`routes/subscriptions_.add.tsx`.

## Stories

A story sits in the `__stories__` folder of its group, like tests in `__tests__`
(`components/<root>/<group>/__stories__/`). Its title is the folder path in sentence case plus the
file name, such as `Browse menu/Rows/FeedRow`. `yarn check:stories` enforces the path, the title and
the order list in `.storybook/preview.tsx` ([tooling.md](../explanation/tooling.md#check-stories)).
A new root or group is added to that list. Keep one `Default` story per component and put states behind args and controls: do not add near-identical
stories. A callback gets `fn()` and `control: false`. A prop the component does not use is not a
control. Shared decorators and fixtures are in `.storybook` and imported as `stories/...`.

Storybook keeps running on port 6006. To restart it, kill by port (`kill $(lsof -ti :6006)`), not
by process name, or a stale server serves an old tsconfig.
