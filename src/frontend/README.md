# Frontend component

The frontend is released together with the backend and brand assets under the
repository version `vX.Y.Z`. Its releases up to 0.21.1 were tagged `frontend-vX.Y.Z`
and are recorded in [CHANGELOG-frontend.md](CHANGELOG-frontend.md); later releases are in
the root [CHANGELOG.md](../../CHANGELOG.md). The production static image is built from the
repository root with `Dockerfile.frontend` and published as
`ghcr.io/quokkify/marketdesk-frontend:vX.Y.Z` for each release and `:dev` for the tip of `dev`.
