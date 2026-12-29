# Releasing an App

The shared workflow that builds an app for Windows and Linux when its release is published, and attaches the files.

[All the docs](README.md)

## The App's Workflow

An app calls [`app-release.yml`](../.github/workflows/app-release.yml) from its own
`.github/workflows/release.yml`, pinned to a kit tag:

```yaml
name: Release

on:
  release:
    types: [published]
  workflow_dispatch:

permissions:
  contents: read

jobs:
  tests:
    uses: ./.github/workflows/ci.yml

  app:
    needs: tests
    permissions:
      contents: write
    uses: diamonddigitaldev/electron-kit/.github/workflows/app-release.yml@<kit version>
```

The app's `ci.yml` needs `workflow_call:` under its `on:`. The kit version is the first tag that has the
workflow, or a later one. It doesn't have to be the version the app installs.

> [!IMPORTANT]
> The caller must grant `contents: write`. GitHub refuses to start the run without it, dry runs included. Only
> the job that attaches the files gets it.

| Input | Default | What it is |
|---|---|---|
| `working-directory` | `.` | The app's folder, the one its `package.json` is in |
| `branches` | `master` | The branches a release can be made from, separated by spaces |
| `node-version` | `26` | The Node.js version to build with |
| `dry-run` | `false` | Attach nothing, even for a published release |
| `keep-files` | `false` | In a dry run, keep the built files as workflow artifacts for a day |

The app needs a `package-lock.json`, `electron-builder` and `electron-updater`, and the kit's
[`config()`](building.md), with its build in `dist/`.

### The App's Own Steps

If the app's `package.json` has these scripts, the workflow runs them on both platforms, in the app's folder:

- `release:prepare`, after `npm ci` and before the build, such as to fetch data the app packs.
- `release:check`, after the build, such as to check what was packed.

They get no token and no secrets. A script that fails stops the release before anything is attached.

### Files From Other Jobs

To attach other files to the same release, attach them in jobs of the app's own, and have the job that
calls this workflow need them. Then the update files still go up last.

## What It Does

1. **Checks the release.** The tag must be the version in `package.json`, with no `v`. The release must be a
   pre-release exactly when the version has a pre-release part (`2.0.0-beta.1`). Its commit must be on one of
   `branches`.
2. **Builds both platforms** from the release's commit, with a read-only token and no cache.
3. **Checks each build.** Every file in `dist/` must be one a release attaches, or one it's known to leave out.
   The update file must name every package with its size and SHA-512. The packaged app must look for updates in
   the repository's own releases.
4. **Attaches the files,** once both platforms have passed: the installer and packages, the installer's
   `.blockmap`, `latest.yml`, then `latest-linux.yml`. Each step is checked against GitHub's SHA-256 before the
   next.

It takes about 10 to 15 minutes. Until it's done, someone who checks for updates in that release's channel is
told the newest release has no update files yet.

## Dry Runs

Run by hand, or by anything but a published release, it does all of that but attach:

```bash
gh workflow run release.yml --ref <branch>
```

The run's summary lists each file with its size and SHA-256. From a branch that isn't in `branches`, it warns
and carries on.

> [!NOTE]
> `keep-files` also hands the built files from job to job, as a release does. On a public repository, anyone
> signed in to GitHub can download them until they're deleted.

## If a Release Fails

- **The pre-release box was wrong:** change it on the release, then choose "Re-run failed jobs".
- **The tag was wrong, or the app needs a fix:** delete the release and its tag, then release again.
- **Something else failed before anything was attached:** choose "Re-run failed jobs".
- **While attaching:** choose "Re-run failed jobs" within 7 days. It keeps the files already there and attaches
  the rest.
- **"The release already has different files":** every build is different, so a full re-run can't finish an
  earlier one. Delete the files the workflow attached from the release, then run it again. A file GitHub only
  took part of gives the same error.

It never replaces or deletes a file on a release.
