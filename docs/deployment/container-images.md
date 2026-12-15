# GHCR container images

The `Container images` workflow builds three separate images from the repository root. This is an image-publication contract, not a change to the production Compose deployment:

- `ghcr.io/quokkify/marketdesk-backend`: the existing `Dockerfile` application runtime. It runs the non-root Node backend/API, serves the bundled SPA on port `3000`, and has a `/health` Docker health check. It needs the same runtime environment documented for the Compose `app` service. Compose still builds its established combined application image locally; this workflow does not change deployment behavior.
- `ghcr.io/quokkify/marketdesk-frontend`: `Dockerfile.frontend` builds the production Vite SPA and serves it with Caddy's static file server on port `8080`, including history-route fallback. Route browser/API paths appropriately in a deployment reverse proxy; the image does not configure a backend URL or deployment.
- `ghcr.io/quokkify/marketdesk-assets`: `Dockerfile.assets` serves the stable brand files `marketdesk-mark.svg`, `favicon-32x32.png`, and `apple-touch-icon.png` from the web root on port `8080` with Caddy's static file server. The endpoints are `/marketdesk-mark.svg`, `/favicon-32x32.png`, and `/apple-touch-icon.png`; `/assets-manifest.json` lists the public asset contract and the release tag prefix `v`.

The assets image is an HTTP static server, not a volume or an OCI filesystem artifact. A future split deployment may run it as a private service and route the exact asset paths on the frontend's public origin. The existing SPA expects `/marketdesk-mark.svg`, `/favicon-32x32.png`, and `/apple-touch-icon.png` at its origin root; serving the assets container under a subpath alone will not satisfy those URLs. No deployment or automatic coupling of the two images is configured here. Do not publish either static-image port directly to the internet.

## Deployment scenarios

### Recommended current VPS deployment (no change)

Keep using the existing Compose `app` image built from the root `Dockerfile`. It contains both backend and SPA; the Node backend serves the SPA, API, `/health`, and `/ready` on port `3000`. Compose binds it to `127.0.0.1:3000`, and the existing native host Caddy reverse-proxies to `127.0.0.1:3000` as described in [the VPS runbook](caddy-cloudflare-vps.md). This is the production deployment to retain; the separately published frontend/assets images are not a replacement and no migration is implied.

### Optional future split-image deployment

If a deliberate deployment change is later chosen, run backend, frontend, and assets as distinct Compose services on a private Docker network. Keep host Caddy as the only public TLS/ingress endpoint. Because native host Caddy cannot resolve Compose-only service DNS, explicitly bind each upstream to loopback (for example backend `127.0.0.1:3000`, frontend `127.0.0.1:3001:8080`, assets `127.0.0.1:3002:8080`); never bind the static services to `0.0.0.0` or public interfaces. Configure host Caddy to proxy `/api/*`, `/health`, `/ready`, and `/uploads/*` to `127.0.0.1:3000`, and send remaining browser routes to `127.0.0.1:3001`. Route the three exact root asset URLs listed above to `127.0.0.1:3002` before the frontend catch-all. The SPA's API requests are same-origin `/api/...`; preserve that origin through the proxy. The backend image includes the SPA assets too, but host Caddy's explicit route separation ensures the separately built frontend receives browser routes in this optional topology. This Compose/Caddy change must be designed, validated, and rolled out separately; none of it is defined or activated by this image workflow.

## Publication and tags

The workflow has four ways in:

| Trigger | What it does | Image tags |
|---|---|---|
| Pull request into `dev` or `main` | Builds all three images with Buildx; no registry login, nothing pushed. | none |
| The `Release` workflow, after it tagged `vX.Y.Z` on `main` | Verifies the release, then builds and pushes all three images. The backend image carries `vX.Y.Z` as `MARKETDESK_RELEASE_TAG`. | `:vX.Y.Z` |
| Manual run (`workflow_dispatch`) with an existing `vX.Y.Z` tag | Publishes that release again, with the same checks. | `:vX.Y.Z` |
| A green push run of `Validate` on `dev` | Builds all three images from that commit and pushes them as `:sha-<12-character-commit>`; when all three succeed and the commit is still the tip of `dev`, moves the three `:dev` aliases to that set. | `:sha-<commit>`, `:dev` |

Before a release pushes, it checks that the version is `X.Y.Z`, that the tag is `vX.Y.Z` and points at
the checked-out commit, that the commit is on `main`, and that it descends from the baseline tag
`v0.21.1`; the legacy `v1.0.0` tag is refused. A `:dev` publication never creates or moves a `vX.Y.Z`
tag, and a release never moves `:dev`. `Validate` runs that failed or were cancelled, pull request and
manual runs, runs of other branches or of a fork, and commits that are no longer the tip of `dev` publish
nothing and say why in a notice. Every build job sits in its own concurrency group per image and release
tag (or per image for `:dev`) and is never cancelled. No `latest` tag or multi-architecture build is
configured; images are built for `linux/amd64`.

`:dev` replaces the former `:main` aliases. `:main` no longer moves: it stays on the last commit that
was promoted before the release flow, and new deployments must not use it. The historical tags already in
the registry stay: `:backend-vX.Y.Z`, `:frontend-vX.Y.Z`, `:assets-vX.Y.Z`, `:marketdesk-vX.Y.Z`,
`:sha-<commit>` and the backend's `:sha-release-<commit>`. Nothing publishes component tags or
`:sha-release-*` any more.

The `:dev` promotion moves the three aliases one after the other. If one of them fails, the job
reconciles the complete alias set to that run's immutable `:sha-<commit>` images; it never deletes GHCR
package versions because those may also contain immutable SHA or release tags. On a reconciliation
failure the job fails with the affected aliases reported, and the next green `Validate` run on `dev`
reconciles from its own complete set.

### When a release publication fails part-way

The three release images are built by independent jobs. If one fails, the others may already have pushed
`:vX.Y.Z`; the `Release` run then stops before the back-merge into `dev`. To recover:

1. Re-run the failed jobs of the `Release` run (or the whole run) once the cause is fixed. The release
   checks run again and the images are pushed again under the same tag, so images that were already published are
   replaced by new builds of the same commit.
2. Alternatively, run `Container images` manually with the tag `vX.Y.Z`, then re-run the back-merge job
   of the `Release` run.
3. Do not deploy `vX.Y.Z` from GHCR until all three images exist. The Compose deployment builds the
   application image from the tagged commit itself and does not depend on the published images.

The workflow uses the repository-scoped `GITHUB_TOKEN` with `contents: read` and `packages: write` on the build and `:dev` promotion jobs only; the job that resolves what to publish has `contents: read`. The `Release` workflow grants the same two permissions to the job that calls this workflow. Repository Actions settings must permit the workflow to create and write packages; package visibility/access is managed in GitHub Packages settings. Public pulls require the package to be made public; private packages require an authorized caller to authenticate to `ghcr.io` with package read access. Fork pull requests receive no registry login and never push.

The ci-kit reusable Docker workflow was inspected at commit `e11983dfb024fefcc843825ba8e8e3dbdfc7c05c`; it pins checkout, Buildx, login, and build-push actions and supports non-publishing builds and cache. It is not used here because its workflow-level permissions are explicitly limited to `contents: read`, with no `packages: write` permission/input; GitHub reusable workflows cannot elevate the caller token to publish. The small local workflow uses those same pinned action revisions and enables the minimum additional package permission needed for pushes. The toolkit workflow is single-image-per-call and otherwise fits.
