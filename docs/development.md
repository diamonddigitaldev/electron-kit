# Development

Working on the kit itself: its tests, the demo app, CI, and the visual baselines.

[All the docs](README.md)

## Tests and CI

Requires Node.js 24 or later.

```bash
npm ci
npm test            # unit and contract tests (node --test)
npm run test:e2e    # real-Electron tests and axe: Playwright drives demo/
npm run demo        # launch the demo app
```

`demo/` is a small Electron app on the kit. It installs the kit as a packed copy, the way an app gets it
from npm; `npm run demo` and `npm run test:e2e` refresh that copy first.

GitHub Actions runs the unit tests and the Electron tests on Ubuntu for every push, and on Windows too for
pull requests ([`ci.yml`](../.github/workflows/ci.yml)). The Electron tests run twice, in separate jobs:
unpackaged, and against the packaged demo. On Ubuntu, two jobs share the packaged demo's tests. It also
fails if the kit's version in `package.json`, `package-lock.json`, `demo/package-lock.json` and the badge at
the top of the root README don't agree, so change them together.

## Releases

Publishing a GitHub release runs [`release.yml`](../.github/workflows/release.yml). The release's tag must be
the version in `package.json`, made from `master`, and a pre-release exactly when the version has a pre-release
part (`0.1.0-beta.2`), and that version mustn't be on npm yet. It runs everything above on Ubuntu and Windows,
then stages the package on npm with provenance, through npm's trusted publishing, so no npm token is kept in
GitHub. A staged version isn't on npm until a maintainer approves it there, with two-factor authentication.
Run by hand (`gh workflow run release.yml --ref <branch>`), it's a dry run: npm's dry run of publishing, which
lists every file the package would hold.

| npm tag | Points to |
|---|---|
| `latest` | The newest finished release, or the newest version until there is one |
| `beta` | The newest beta or finished release |
| `alpha` | The newest version of any kind |

A version is staged with one of them: `latest` for a finished release, `beta` for a beta, and `alpha` for any
other pre-release. The run stops if that tag is already on a newer version, such as for a fix to an old line.
Once it's approved, move the others with the commands in the run's summary. Then check them all, which prints
the command for any that's wrong. It also fails if a release never reached npm and nothing newer has replaced
it, or if npm has any other tag. If GitHub answers 403, set `GH_TOKEN`:

```bash
node .github/scripts/npm-tags.mjs check
```

> [!WARNING]
> Approve or reject an older staged version before approving a newer one. Approving the older one later would
> move its tag back.

The first version, `0.1.0-beta.1`, was published by hand: npm only lets a trusted publisher be set up for a
package that's already on npm.

### The Apps' Release Workflow

[`app-release.yml`](../.github/workflows/app-release.yml) builds and attaches each app's release files
([Releasing an App](releasing.md)). Its scripts are in `.github/scripts/app-release/`, and they and the
workflow's permissions are tested in `test/app-release.test.js`. A push that changes any of them also runs
[`app-release-dry-run.yml`](../.github/workflows/app-release-dry-run.yml), which releases the demo as a dry
run on Windows and Linux. The demo looks for updates on this machine, so its `release:prepare` script points
that build at GitHub.

Apps pin the workflow to a kit tag, so a change to it reaches them with the next kit release.

## Visual Tests

`e2e/visual.spec.js` compares the demo's window with committed images, in
`e2e/visual.spec.js-snapshots/`, using Playwright's `toHaveScreenshot()`. It takes 106 images:

| State | Accents | Themes |
|---|---|---|
| Settings > Update with an update waiting (and the dot), downloading, ready to install, restarting (`Restart Now` busy), checking (`Check for Updates` busy), and after a failed check | the demo's | light and dark |
| Settings on its General, Update and Credits tabs | the demo's | light and dark |
| Settings > General with a settings card open, its header focused by keyboard | the demo's | light and dark |
| Controls at rest (the box ticked, the switch off, the stepped slider at 3) | the demo's | light and dark |
| Controls toggled by keyboard (the box unticked, the switch on, the slider moved to 5 and focused) | the demo's and each app's | light and dark |
| The rail expanded, Overview active and Controls focused by keyboard | the demo's and each app's | light and dark |
| The rail collapsed, the same | the demo's | light and dark |
| A warning toast with its list shown | the demo's | light and dark |
| The batch prompt, Save as New focused by keyboard | the demo's | light and dark |
| A section of files: the drop zone, a bar not known, the action bar with Convert focused | the demo's | light and dark |
| The Queue on the collapsed rail: its bulk bar over its cards, two to a row, a paused upload's Resume focused by keyboard | the demo's and each app's | light and dark |
| The Queue with three cards selected: the bar's box half ticked, "3 selected", its target's note and the actions a selection shows | the demo's and each app's | light and dark |
| The update dot on the collapsed rail | the demo's | light and dark |
| The bottom bar shown under Controls, its item focused by keyboard | the demo's and each app's | light and dark |
| The bottom bar with its panel open, by a click | the demo's and each app's | light and dark |
| The Queue with a card's menu (`kit.ui.menuButton()`) open, its last choice focused by keyboard | the demo's | light and dark |
| A form (`kit.ui.dialog()`): the demo's Advanced Options over the Queue, its first field focused | the demo's and each app's | light and dark |
| The same form for two uploads that differ: `(Mixed)` in its fields and a dash on its switch | the demo's | light and dark |
| A wide form with a toast over it: the demo's Choose a Frame, its slider focused by keyboard | the demo's | light and dark |
| The Queue with a file dragged over it, the box round its cards lit; and empty, its drop zone in the box's place | the demo's | light and dark |
| The sample player: the dock under its picture, Play focused by keyboard | the demo's and Diamond Media Player's | light and dark |
| The sample player in full screen, the dock floating over the picture | the demo's and Diamond Media Player's | light and dark |

The app accents are the ones in `test/fixtures/accents/`. The page is 760 × 600 at a scale factor of 1, drawn without the GPU, as on the runner, which has none.
Motion is reduced, so every transition ends at once. The caret is hidden and the mouse is parked. The
pulse dot, a busy button's spinner (it turns even under reduced motion) and the Electron version are masked. A pixel counts as changed past a colour difference of
0.02, not Playwright's 0.2, which would let a shade of the accent pass for another.

The images are Windows' (Segoe UI, as most people see the apps), so the spec runs on Windows only and
skips on Linux. CI runs it on pull requests, unpackaged and against the packaged demo. The images are
made on a Windows CI runner, never on a developer's machine, and a run never writes one unless asked.
Without the GPU, a Windows machine draws exactly what the runner does, so the spec passes locally too.

When a visual test fails in CI, the run uploads `visual-differences-<attempt>`
(`visual-differences-packaged-<attempt>` for the packaged demo), a workflow artifact kept 3 days. For each
image that changed, it holds what was expected, what was drawn and the difference.

When the look changes on purpose, or a state is added, update the baselines:

1. Push the branch.
2. Run the CI workflow by hand on that branch, with the images updated:
   `gh workflow run ci.yml --ref <branch> -f update-visual-baselines=true`. The same form is under
   Actions > CI > Run workflow.
3. When it's done, download the images to a folder of their own, then copy them over the committed ones
   (`gh run download` won't overwrite a file that's there):
   `gh run download <run id> -n visual-baselines -D <new folder>`, then
   `cp <new folder>/*.png e2e/visual.spec.js-snapshots/`.
4. Look at every changed image (`git diff --stat`, then open them), and commit only the changes you meant.

The artifact is kept 3 days.
