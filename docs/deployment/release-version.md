# Installed release version

MarketDesk displays the version embedded in the running artifact. It never queries GitHub at runtime and does not expose a commit SHA, branch, or dirty state.

## Releases and tags

MarketDesk has one version for the whole repository. Every release is tagged `vX.Y.Z`, has one
GitHub Release, and gets one section in the root [`CHANGELOG.md`](../../CHANGELOG.md).

A release is cut from `dev`:

1. Run the `Release` workflow on `dev` (Actions → Release → Run workflow, `bump: auto`, or an
   exact `version`). It computes the next version from the pull requests merged since the last
   `vX.Y.Z` tag on `main`, creates `release/X.Y.Z` with the new `CHANGELOG.md` section and the
   version in `.github/project-status.yml`, and opens the pull request `Release X.Y.Z` into `main`.
   `dry-run: true` only reports the version and the notes.
2. Review the pull request and merge it with a merge commit.
3. The push to `main` tags the merge commit `vX.Y.Z`, creates the GitHub Release, and calls the
   `Container images` workflow, which publishes the three images as `vX.Y.Z`
   ([container images](container-images.md)).
4. Once all three images are published, the release run opens `back-merge/vX.Y.Z` into `dev`, which
   merges by itself when its checks pass.

Pull requests of type `feat`, `fix`, `deps`, `docs`, `perf`, `refactor` and `revert` are listed in the
release notes; every other merged pull request is listed under internal changes. Before 1.0.0 a breaking
change raises the minor version.

The baseline tag `v0.21.1` marks the commit of the last component releases (`backend-v0.21.1`,
`frontend-v0.21.1` and `assets-v0.21.1`); the first release of the single-version scheme follows it.
The historical tags stay for rollback and reference, and nothing creates them any more:
`backend-vX.Y.Z`, `frontend-vX.Y.Z` and `assets-vX.Y.Z` up to 0.21.1, and the combined
`marketdesk-vX.Y.Z` up to 0.20.0. Their history is in the frozen [backend](../../src/backend/CHANGELOG-backend.md),
[frontend](../../src/frontend/CHANGELOG-frontend.md) and [assets](../../public/CHANGELOG-assets.md)
changelogs; the [migration audit](changelog-history-migration.md) explains how they were built. The
tag `v1.0.0` in the history of `main` predates all of them and is not a release: the image workflow and
the deployment wrapper refuse it, as they refuse any `vX.Y.Z` tag whose commit does not descend from
`v0.21.1`.

## Release deployment

Create and verify a fresh live PostgreSQL, Redis, and uploads backup before every
release deployment. Keep it owner-private and record checksums/restore-list
validation. Then check out the exact release tag and run Compose through
the fail-closed wrapper. The checkout needs the release tags, including the baseline `v0.21.1`:

```bash
git fetch --tags origin
git checkout v0.22.0
npm run compose:release -- up -d
```

The wrapper:

1. resolves `HEAD` and enumerates canonical release tags pointing exactly at that commit;
2. requires a clean checkout with no tracked or untracked changes;
3. accepts exactly one release on that commit: the canonical `vX.Y.Z` tag, whose commit must
   descend from the baseline tag `v0.21.1`, or, for rollback, a historical `backend-vX.Y.Z` or
   `marketdesk-vX.Y.Z` tag. On the baseline commit, which carries `v0.21.1` and the historical
   `backend-v0.21.1`, the canonical tag is deployed. Tags of different versions on one commit, the
   legacy `v1.0.0`, and a checkout without the baseline tag are refused;
4. permits only detached Compose `up`, pins the repository Compose file/project directory and directory-derived project name, verifies any existing `marketdesk-app` project label, and always adds `--build`;
5. exports that exact value as `MARKETDESK_RELEASE_TAG` only for the Compose subprocess;
6. archives the validated commit and uses that immutable archive for the Compose file, Docker build context, and Dockerfile;
7. snapshots `.env` with mode `0600` and uses the snapshot explicitly for Compose interpolation and the app environment;
8. atomically creates a stable project lock outside `TMPDIR`; it removes the lock only after Compose succeeds or before Compose starts, and retains the private context after every post-spawn error, signal, or wrapper termination;
9. builds an executable migration bundle into the exact application image and runs its one-shot `migrate` service against the selected database with bounded connection retry;
10. allows the new application service to start only after `migrate` exits successfully, while migrations remain serialized by the PostgreSQL advisory lock;
11. lets Compose pass the tag as a Docker build argument;
12. stores it in the immutable `/app/.marketdesk-release-tag` image file.

When `DATABASE_URL` is non-empty in the snapshotted environment, the wrapper
scales the bundled PostgreSQL service to zero. Internal deployments start the
bundled service and the migration retry absorbs its startup interval. The
bundled PostgreSQL service initializes only the database and role; it does not
mount SQL into `/docker-entrypoint-initdb.d`. Fresh and existing databases are
therefore migrated only by the immutable bundle in the one-shot release image.

The release environment snapshot must contain final literal values. Do not use `$VAR` or `${VAR}`
references in `.env`: the wrapper rejects them before choosing internal versus external PostgreSQL or
starting Compose, so ambient shell state cannot redirect migrations or change TLS policy.

The command exits before invoking Compose when `HEAD` is not an exact valid release tag, the checkout is dirty, `.env` contains any `COMPOSE_*` control variable, or an existing `marketdesk-app` belongs to a different directory-derived project. The application image is built only from the validated commit archive; the original project directory remains authoritative for deployment-local bind mounts, uploads, and existing Compose resources. These safeguards prevent a release from silently changing services, switching PostgreSQL/Redis volumes, or incorporating a checkout mutation into the labeled image after validation. The migration service receives only the database subset interpolated from the same snapshot used by the application, and both services use the same image. The application reads only the image file; runtime environment values cannot relabel an old image as a newer release. Do not manually persist a release tag in `.env`.

A migration failure makes Compose and the release command exit non-zero. The new application service is not started because its `migrate` dependency did not complete successfully. This is an in-place, maintenance-window deployment rather than blue/green: Compose may stop or replace the previous app container before the migration result is known, so a failed migration may leave the service unavailable until forward recovery. Do not begin without the verified backup and an accepted maintenance window. An interrupted or failed post-spawn deployment deliberately leaves `/tmp/marketdesk-release.lock` in place, including its mode-`0600` environment snapshot. The fixed directory directly under sticky `/tmp` is shared by every Unix user and checkout on the Docker host, serializing all mutations of the globally named `marketdesk-*` containers regardless of UID, checkout basename, or `TMPDIR`. Inspect the one-shot migration logs and verify that no Docker Compose/build process remains before the lock owner or root manually removes the directory and retries; never automate stale-lock removal.

Normal local builds and the `:dev` images leave `MARKETDESK_RELEASE_TAG` empty and honestly report `Development`. Malformed non-empty metadata reports `Version unavailable` rather than guessing. The backend recognises `vX.Y.Z` and the historical `backend-vX.Y.Z` and `marketdesk-vX.Y.Z` tags and shows the version as `vX.Y.Z`; whether a tag is a release of the single-version scheme is decided before the image is built, by the image workflow and the deployment wrapper.

## Rollback

Roll back by deploying an earlier release tag the same way: `git checkout v0.22.0` (or, for a release
before the single-version scheme, `git checkout backend-v0.21.1` or an older `backend-vX.Y.Z` or
`marketdesk-vX.Y.Z` tag) and `npm run compose:release -- up -d`. A rollback does not undo database
migrations that the newer release applied. If the earlier release cannot run on that schema, restore the
backup taken before the newer deployment.

## Runtime verification

For `v0.22.0`, both public runtime contracts must report `v0.22.0` (a historical `backend-v0.21.1` deployment reports `v0.21.1`):

```bash
curl -fsS http://127.0.0.1:3000/api/application-info
curl -fsS http://127.0.0.1:3000/health
```

Expected fields:

```json
{"success":true,"data":{"version":"v0.22.0"}}
```

```json
{"status":"ok","version":"v0.22.0"}
```

The health response contains additional operational fields. Neither response may contain Git commit, branch, or dirty-worktree information.

The same version appears in **Settings → About → Application version**.

## Contract checks

```bash
npm run verify:release-metadata
npm test -- --runInBand src/backend/config/applicationVersion.test.ts src/backend/presentation/__tests__/api.integration.test.ts src/frontend/pages/SettingsPage.test.tsx
```

The metadata verifier uses temporary Git repositories to prove exact-tag acceptance (canonical `vX.Y.Z`, the baseline, and historical tags) and the rejection of untagged, malformed, ambiguous, legacy and non-baseline tags, then checks the rendered Compose build arguments and Docker runtime environment wiring. It also runs the container image checks, including `scripts/test-container-images-workflow.sh`, which runs the shell of the `Container images` workflow against a temporary repository.
