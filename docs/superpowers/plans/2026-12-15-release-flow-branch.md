# Branch release flow for MarketDesk

**Goal:** MarketDesk releases one repository version through `dev → release/X.Y.Z → main`, tags it `vX.Y.Z`, pushes the three images as `vX.Y.Z` from the release run and as `dev` after every green `Validate` run for a push to `dev`, and deploys from the `vX.Y.Z` tag.

**Spec:** `docs/superpowers/specs/2026-12-07-dev-main-release-flow-design.md` in `quokkify/ci-kit`: section 5.3 (publish contract, the marketdesk row), section 6 ("One version per repository; marketdesk collapses to `vX.Y.Z`") and section 8 ("Legacy tags", "marketdesk"). The consumer reference is the "Releasing" chapter of `docs/ci-kit.md`.

## Constraints

- Repository settings, rulesets, the default branch `dev` and the baseline tag `v0.21.1` (on the commit of `backend-v0.21.1`, `frontend-v0.21.1` and `assets-v0.21.1`) already exist; this change touches files only.
- Required checks keep their names and keep passing on feature, release and back-merge pull requests: `CodeQL`, `Component changelog history`, `Gitleaks`, `ci / gate`, and `Release guard / verify` on `main`.
- Rendered files come from Copier at `v4.6.0`, never from hand edits. Answers: `release_flow: branch`, `release_bump_minor_pre_major: true`, `release_types: [feat, fix, deps, docs, perf, refactor, revert]` (the visible sections of the old configuration), `release_version_files: [{path: .github/project-status.yml, kind: annotated}]`, `release_publish_workflow: .github/workflows/container-images.yml`, `release_publish_permissions: {contents: read, packages: write}`.
- The legacy tag `v1.0.0` and every `vX.Y.Z` tag that does not descend from `v0.21.1` are never published or deployed. `:dev` never moves a `vX.Y.Z` tag and a release never moves `:dev`.

## What changes

1. **Render** the branch flow; `.github/release-please/` is deleted; `.github/project-status.yml` carries the released version on an annotated line.
2. **`container-images.yml`** on the contract: pull requests build without pushing; a release call or a manual run with a tag verifies the tag (`vX.Y.Z` on the checked-out commit, on `main`, descending from `v0.21.1`) and pushes `marketdesk-{backend,frontend,assets}:vX.Y.Z`, the backend with the tag baked in; a green push run of `Validate` on the tip of `dev` pushes `:sha-<commit>` and then moves the complete `:dev` set. `:main` stops moving.
3. **Deployment:** `compose:release` and the backend's version parsing accept `vX.Y.Z` (descending from the baseline) and the historical `backend-vX.Y.Z` / `marketdesk-vX.Y.Z` tags; `v1.0.0` is refused.
4. **Changelog:** a root `CHANGELOG.md` receives every release; the three component changelogs are frozen at 0.21.1; `Component changelog history` verifies the frozen history and the root file and now also runs for pushes to `dev`.
5. **Docs:** `docs/deployment/release-version.md`, `container-images.md`, `changelog-history-migration.md`, `README.md`, `src/frontend/README.md`.

## Verification

- `ci-kit plan --repo .` prints no `CIK-` error; `ci-kit release cut --dry-run` on `dev` continues from `v0.21.1` and proposes `0.22.0`.
- `npm run verify:release-metadata` (release metadata and process lifecycle, container image contracts, `:dev` promotion, `scripts/test-container-images-workflow.sh`, migration runner), `python3 scripts/verify-changelog-history.py`, `npx jest src/backend/config/applicationVersion.test.ts`.
- Mutation check: disabling any release or `:dev` guard makes `scripts/test-container-images-workflow.sh` fail.
- `actionlint` and `shellcheck`.

## After merge

1. Watch the first green `Validate` run on `dev`: `Container images` pushes the three `:sha-<commit>` images and moves `:dev`.
2. Run `Release` on `dev` with `dry-run: true` and compare its notes with the frozen component changelogs; then cut `0.22.0`, merge `Release 0.22.0` with a merge commit, and check that the three `:v0.22.0` images exist and the back-merge into `dev` merges.
3. Deploy `v0.22.0` with `npm run compose:release -- up -d` after `git fetch --tags` and the usual backup.
4. The legacy tag `v1.0.0` stops `cut` only when the computed version reaches 1.0.0; the owner decides then (spec section 8).

## Rolling back a deployment

Check out the previous release tag (`v0.22.0`, or `backend-v0.21.1` for the last component release) and run `npm run compose:release -- up -d` again. Database migrations are not undone; restore the backup taken before the newer deployment if the older release cannot run on the newer schema.
