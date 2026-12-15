# Changelog

MarketDesk releases one version for the whole repository, tagged `vX.Y.Z`. The release flow adds a section for each release below this introduction, newest first.

Releases up to 0.21.1 were cut per component. Their history stays unchanged in the component changelogs: [backend](src/backend/CHANGELOG-backend.md), [frontend](src/frontend/CHANGELOG-frontend.md) and [assets](public/CHANGELOG-assets.md). The tag `v0.21.1` marks the same commit as `backend-v0.21.1`, `frontend-v0.21.1` and `assets-v0.21.1`.

## [0.22.0](https://github.com/quokkify/marketdesk/compare/v0.21.1...v0.22.0) (2026-12-15)

<!-- project-toolkit:release-notes v2 source=18f8adf338a210592bf971526b5e26156cce6d32 -->
**At a glance:** ⚠️ 5 breaking · 21 new · 15 fixed · 1 updated · 139 internal

### ⚠️ Breaking changes

> [!WARNING]
> create and publish a product from two wizard screens ([#458](https://github.com/quokkify/marketdesk/pull/458))

> [!WARNING]
> cut the shell to the autopilot core ([#447](https://github.com/quokkify/marketdesk/pull/447))
>
> The Dashboard, Analytics and Listings pages, the notifications control, the bulk-action placeholders, the Notifications, API Keys, Telegram, Security and Hermes AI settings sections, the roadmap marketplace cards and the import panel are no longer part of the interface. The listing SEO agent and its creativity preset keep their stored values and can still be changed through `PATCH /api/settings/hermes`; no screen edits them.

> [!WARNING]
> remove endpoints that lost their callers ([#448](https://github.com/quokkify/marketdesk/pull/448))
>
> These endpoints no longer exist and answer 404 with the error code `NOT_FOUND`: `GET` and `PATCH /api/settings/notifications`, `GET /api/analytics/revenue`, `GET /api/analytics/listings`, `POST /api/hermes/run`, `POST /api/marketplaces/:id/import-preview`, `POST /api/marketplaces/:id/import`. `GET /api/settings/integrations` no longer returns the `telegram` and `api_keys` items.
>
> An API client that analysed the whole catalogue with `POST /api/hermes/run` calls `POST /api/hermes/products/:productId/run` once per product instead. The other removed endpoints have no replacement at this stage.

> [!WARNING]
> **release:** release the whole repository as one vX.Y.Z version — Backend, frontend and assets now share one version and one tag `vX.Y.Z`; the component tags `backend-v*`, `frontend-v*` and `assets-v*` stop at 0.21.1. Images are published as `:vX.Y.Z`, and `:dev` replaces `:main` as the moving tag. ([#553](https://github.com/quokkify/marketdesk/pull/553))
>
> 1. Deploy a release from its single tag: `git fetch --tags && git checkout vX.Y.Z`, then `npm run compose:release -- up -d`. The historical `backend-vX.Y.Z` and `marketdesk-vX.Y.Z` tags are still accepted for rollback.
> 2. Pull release images as `ghcr.io/quokkify/marketdesk-{backend,frontend,assets}:vX.Y.Z`.
> 3. Replace `:main` with `:dev` wherever the latest integration images are pulled; `:main` stays in the registry but no longer moves.
> 4. If you read `tagPrefix` from `/assets-manifest.json`, expect `v` instead of `assets-v`.

> [!WARNING]
> **security:** refuse a Hermes agent that has tools enabled — MarketDesk now refuses a Hermes Agent whose API server has any tool enabled (terminal, files, browser, memory), so seller text can no longer steer an agent that acts on your server. In `auto` mode AI falls back to offline heuristics, in `hermes` mode AI requests fail until Hermes runs without tools. ([#467](https://github.com/quokkify/marketdesk/pull/467))
>
> 1. Create a Hermes profile without tools as described in `docs/deployment/caddy-cloudflare-vps.md` ("Hermes profile without tools"), with its own `API_SERVER_KEY`.
> 2. Confirm with `GET /p/<profile>/v1/toolsets` that no toolset is enabled.
> 3. Set `HERMES_API_URL` to `http://<hermes-host>:8642/p/<profile>/v1` and `HERMES_API_KEY` to that profile's key, then restart MarketDesk.
> 4. On a production instance also set `REGISTRATION_ENABLED=false`.

### ✨ New

- connect Java test automation framework ([#350](https://github.com/quokkify/marketdesk/pull/350))
- reanimate marketdesk into a tester-ready mvp (sandbox olx, offline hermes, prd ui) — - MarketDesk runs end to end without OLX credentials: an OLX sandbox account, stub categories and simulated metrics, all labelled Sandbox. - Hermes AI degrades to labelled, review-only offline heuristics when the Hermes server is unreachable. - Boot refuses placeholder secrets and explains how to fix them; `npm run env:init` generates them. ([#434](https://github.com/quokkify/marketdesk/pull/434))

  > **Migration**
  >
  > - Migrations 042 (`hermes_events.source`) and 043 (`category_correction_operations.listing_id` nullable, `ON DELETE SET NULL`) run through the Compose `migrate` service or `npm run db:migrate`; both are idempotent.
  > - Run `npm run env:init` (or set `JWT_SECRET` ≥ 32 chars and a base64 32-byte `MARKETPLACE_CREDENTIALS_KEY`) before the first boot.
  > - For a real OLX deployment set `OLX_ADAPTER_MODE=real` and a publicly reachable `PUBLIC_BASE_URL`; the default `stub` mode labels everything Sandbox.
  >
  > 🤖 Generated with [Claude Code](https://claude.com/claude-code)
  >
  > https://claude.ai/code/session_01G7RDWHiEDE7j584o2tQQSL
- **ai:** show tokens per analysis, AI usage and Hermes limits — See what AI analyses use: each analysis on the product page shows its tokens, and the Hermes page shows AI usage for today and the last 7 days plus the AI provider's account limits (5-hour and weekly windows, reset times). Unknown values are shown as unknown, never as 0. ([#479](https://github.com/quokkify/marketdesk/pull/479))
- **conversations:** draft OLX buyer replies for the seller to send — The product page now lists OLX buyer conversations with a Hermes-drafted reply: edit it and press Send, nothing goes out without you. Scam, spam and injection messages are flagged, and a reply never offers less than the new "Lowest price you accept". ([#489](https://github.com/quokkify/marketdesk/pull/489))
- **logs:** log failed requests and OLX errors on the server — Failed requests now show up in the server log: every API call writes one line with its status, duration and the error code it answered with, and failed OLX calls log OLX's status and answer. Passwords, tokens, OAuth codes, request bodies and query strings are never logged. ([#473](https://github.com/quokkify/marketdesk/pull/473))
- **olx:** import adverts already live on OLX — A connected OLX account can import the adverts already live on OLX again: "Import from OLX" on the Marketplaces page previews every advert with its status, then imports the new and changed ones as products. Nothing is written to OLX. ([#469](https://github.com/quokkify/marketdesk/pull/469))
- **olx:** reactivate expired OLX adverts instead of duplicating them — An expired OLX advert can be brought back from its product page with "Reactivate on OLX": the same advert, link and history return instead of a duplicate. If OLX's free limit for the category is used up, MarketDesk says so and buys nothing. ([#478](https://github.com/quokkify/marketdesk/pull/478))
- **olx:** revive an expired OLX advert with Hermes proposals — Bring an expired OLX advert back in better shape: "Revive on OLX" on the product page shows what is missing (condition, cost price), Hermes's proposed title, description and price with checkboxes, and one button that applies the ticked changes, updates the advert on OLX and reactivates it. Publishing to OLX now asks for the product's condition instead of sending "used" silently. ([#483](https://github.com/quokkify/marketdesk/pull/483))
- **pricing:** find comparable used prices on OLX and pick them — A new "Find comparables on OLX" button in Price research looks up current OLX adverts for the item and lists them with prices and links. Untick what does not match and add the rest; the next price analysis treats them as observed market prices. ([#491](https://github.com/quokkify/marketdesk/pull/491))
- **pricing:** propose a justified start and floor price for used items — The product analysis now proposes a start and floor price for a used item, built from the new-store price and comparable prices you enter on the product page. Each figure says whether it is observed or estimated, and the price shows how far it sits below new. ([#488](https://github.com/quokkify/marketdesk/pull/488))
- **pricing:** research prices in the background with class checks — Price research now runs in the background and finds real substitutes: Find prices returns at once, the page shows progress, and the estimate appears when the search finishes. Offers of another class are dropped by code, and a new Missing accessories field lowers the estimate. ([#502](https://github.com/quokkify/marketdesk/pull/502))
- **pricing:** send manual price changes to OLX — Changing a price yourself now updates OLX too. A new price set in the listing price dialog or in Edit product reaches the product, every listing and the live OLX advert, like an approved AI price, and the message says whether it was sent to OLX. ([#493](https://github.com/quokkify/marketdesk/pull/493))
- **pricing:** suggest a start price for items no longer sold new — Items no longer sold new now get a start price. The agent looks up the same model used, the last new price and today's new and used substitutes, saves them by tier, and keeps the start price at or below 70 % of the cheapest new substitutes. Use Find prices on the product page. ([#494](https://github.com/quokkify/marketdesk/pull/494))
- **product-page:** one Hermes card with prices, checks and run history — The product page now has one Hermes card under Statistics instead of four AI cards. It shows the verdict, the reason and one next action; click a row to open a side panel with market prices, checks, suggestions, and a log and history of every run. Add prices you found yourself under Your prices. ([#514](https://github.com/quokkify/marketdesk/pull/514))
- **products:** analyze and review AI suggestions from the catalogue row — The Products page drops the empty Markets, Cost, Profit and Tags columns. Each row has an Analyze with AI button, and the suggestions open under the row with Approve and Dismiss, so you stay on the Active tab. You can also analyze several selected products in one go. ([#495](https://github.com/quokkify/marketdesk/pull/495))
- **products:** drop suggestions with seller notes or over-long titles — Listing suggestions no longer offer a title over 70 characters, text with a note meant for the seller, or a suggestion you already dismissed. After a "Why no response?" run, a suggestion shows the search position it is based on. The info check flags a seller note left in a live description. ([#544](https://github.com/quokkify/marketdesk/pull/544))
- **products:** show view growth and a needs-action tab in the catalogue — Each product row now shows its views with 7-day growth and a 14-day trend, and the Needs action tab lists active products where a buyer is waiting, the OLX listing expired or failed, or views stopped growing for a week. Pending AI suggestions stay counted after a reload. ([#497](https://github.com/quokkify/marketdesk/pull/497))
- **products:** show whether a product is ready to sell — Analyze now gives a sale verdict per product (Ready to sell / Not ready / Needs you) with reasons for info, price and photos, shown in the catalogue row and on the product page. Review price re-checks only the price against the market ceiling. The Suggest improvements button is gone. ([#504](https://github.com/quokkify/marketdesk/pull/504))
- **products:** show why a live listing gets no response — The catalogue now says whether a silent OLX listing is still too early to judge or is not being seen. For a listing that is not seen, "Why no response?" reports where the advert stands in OLX search for buyer phrases and what to change. Nothing is applied automatically. ([#515](https://github.com/quokkify/marketdesk/pull/515))
- **runs:** record local runs and add the runs command ([#459](https://github.com/quokkify/marketdesk/pull/459))
- **testing:** port API smoke checks to Java ([#351](https://github.com/quokkify/marketdesk/pull/351))

### 🐛 Fixed

- evaluate the category guard after taxonomy verification in product recheck ([#449](https://github.com/quokkify/marketdesk/pull/449))
- **olx:** give imported OLX adverts their category and status — Importing from OLX no longer marks every advert as unsupported: MarketDesk now reads the category OLX actually sends (`category_id`), and expired, removed and moderation-blocked OLX adverts get the matching MarketDesk status on import and sync. ([#475](https://github.com/quokkify/marketdesk/pull/475))
- **olx:** keep Przesyłka OLX when MarketDesk updates an advert — Reviving an OLX advert or sending it a new price used to switch off Przesyłka OLX: buyers saw "Ten przedmiot może już nie być dostępny z Przesyłką OLX". Updates now keep the delivery packages the seller picked on OLX. ([#501](https://github.com/quokkify/marketdesk/pull/501))
- **olx:** show an empty condition field in the revival dialog when the condition is unknown — The revival dialog now shows an empty condition field with "Choose condition" when the product's condition is unknown, instead of a value that looked already chosen. ([#486](https://github.com/quokkify/marketdesk/pull/486))
- **olx:** treat adverts waiting for OLX verification as pending — Reactivating an OLX advert that OLX puts under "Oczekujące" (waiting for verification) now says it is waiting for moderation instead of "nothing changed", and a sync no longer marks such an advert as failed. ([#480](https://github.com/quokkify/marketdesk/pull/480))
- **pricing:** apply AI price suggestions with long reasoning — Applying an AI price suggestion no longer fails with a server error when Hermes's reasoning is long. Before, the price changed in MarketDesk but never reached OLX and the suggestion was marked failed. ([#492](https://github.com/quokkify/marketdesk/pull/492))
- **pricing:** never compare prices with your own OLX adverts — Find prices no longer uses your own OLX adverts as market comparables, even after an advert was retitled. Before, a retitled advert could be counted as "same model used" at your own price, and removing a comparable could fail to stick for the same reason. ([#507](https://github.com/quokkify/marketdesk/pull/507))
- **products:** keep typed prices when scrolling over the price field — Scrolling the page or the edit form while a price field is focused no longer changes the price. Before, each wheel or trackpad tick lowered or raised it by 0.01 (279 was saved as 278.84) and the changed price was sent to OLX. ([#506](https://github.com/quokkify/marketdesk/pull/506))
- **products:** show a product as on sale when its OLX advert goes live — A draft product now shows as on sale once its OLX advert goes live through a sync or a reactivation, the same as after publishing from MarketDesk. ([#481](https://github.com/quokkify/marketdesk/pull/481))
- **security:** check the workspace when publishing and approving suggestions — No user-visible change: publishing and approving Hermes suggestions now also check the workspace at the use-case level. ([#463](https://github.com/quokkify/marketdesk/pull/463))
- **security:** limit AI calls and failed sign-ins, allow closing sign-up — Self-service registration can be switched off with `REGISTRATION_ENABLED=false`. AI actions are limited per workspace (`AI_RATE_LIMIT_PER_MINUTE`, default 10/min), repeated failed sign-ins for one e-mail are paused for 15 minutes, and `/ready` no longer shows driver errors. ([#462](https://github.com/quokkify/marketdesk/pull/462))
- **security:** sign out every device and expire idle sessions — Sign out now ends the session on every device, Settings has a Change password card that signs out your other devices, and operators can revoke a user's sessions with `npm run auth:revoke -- <email>`. Sessions expire after 24 h of inactivity and renew while in use. ([#468](https://github.com/quokkify/marketdesk/pull/468))

  > **Migration**
  >
  > 1. If your `.env` still has `JWT_EXPIRATION=7d` (copied from the old example), change it to `24h`; the app keeps 7d but logs a warning at boot.
  > 2. `JWT_EXPIRATION` and the new `JWT_RENEW_AFTER` (default `12h`) accept `<integer><unit>` with `s`, `m`, `h` or `d` only; rewrite values such as `2 days` as `2d`, or the app refuses to start and names the variable.
- **test-automation:** move the architecture gate to ArchGate and update q4j to 0.15.0 — Not user-facing: this changes the test-automation build only. ([#460](https://github.com/quokkify/marketdesk/pull/460))
- **test-automation:** take Selenide from q4j instead of declaring it ([#457](https://github.com/quokkify/marketdesk/pull/457))
- gradle 9.9.3 → 9.9.4 ([#548](https://github.com/quokkify/marketdesk/pull/548))

### ⬆️ Updated

- **deps:** update body-parser to 2.4.0 for GHSA-27r3-jxmh-p828 — The server no longer uses a `body-parser` release affected by GHSA-27r3-jxmh-p828. ([#461](https://github.com/quokkify/marketdesk/pull/461))

<details><summary>Internal changes (139 PRs)</summary>

**Dependencies**

- @babel/plugin-transform-runtime 8.0.6 → 8.1.2 ([#533](https://github.com/quokkify/marketdesk/pull/533))
- @langchain/core 1.2.13 → 1.5.4 (8 PRs, [#358](https://github.com/quokkify/marketdesk/pull/358)–[#547](https://github.com/quokkify/marketdesk/pull/547))
- @langchain/langgraph 1.4.18 → 1.7.5 ([#359](https://github.com/quokkify/marketdesk/pull/359), [#365](https://github.com/quokkify/marketdesk/pull/365), [#400](https://github.com/quokkify/marketdesk/pull/400), [#437](https://github.com/quokkify/marketdesk/pull/437), [#456](https://github.com/quokkify/marketdesk/pull/456))
- @mui/icons-material, @mui/material 9.4.0 → 9.6.0 ([#386](https://github.com/quokkify/marketdesk/pull/386), [#538](https://github.com/quokkify/marketdesk/pull/538))
- @playwright/test 1.63.0 → 1.64.1 ([#375](https://github.com/quokkify/marketdesk/pull/375), [#401](https://github.com/quokkify/marketdesk/pull/401))
- @reduxjs/toolkit 2.13.0 → 2.16.0 ([#534](https://github.com/quokkify/marketdesk/pull/534))
- @swc/core 1.16.2 → 1.16.22 ([#360](https://github.com/quokkify/marketdesk/pull/360), [#393](https://github.com/quokkify/marketdesk/pull/393), [#394](https://github.com/quokkify/marketdesk/pull/394), [#439](https://github.com/quokkify/marketdesk/pull/439), [#519](https://github.com/quokkify/marketdesk/pull/519))
- @tanstack/react-query 5.104.0 → 5.104.5 ([#361](https://github.com/quokkify/marketdesk/pull/361), [#396](https://github.com/quokkify/marketdesk/pull/396), [#406](https://github.com/quokkify/marketdesk/pull/406), [#423](https://github.com/quokkify/marketdesk/pull/423))
- @types/node 24.13.6 → 24.19.2 ([#376](https://github.com/quokkify/marketdesk/pull/376), [#389](https://github.com/quokkify/marketdesk/pull/389))
- @types/ws 8.18.1 → 8.18.2 ([#362](https://github.com/quokkify/marketdesk/pull/362))
- @typescript-eslint/eslint-plugin, @typescript-eslint/parser 8.70.1 → 8.74.0 ([#383](https://github.com/quokkify/marketdesk/pull/383), [#398](https://github.com/quokkify/marketdesk/pull/398), [#425](https://github.com/quokkify/marketdesk/pull/425), [#540](https://github.com/quokkify/marketdesk/pull/540))
- @vitejs/plugin-react 6.1.1 → 6.3.0 ([#363](https://github.com/quokkify/marketdesk/pull/363), [#535](https://github.com/quokkify/marketdesk/pull/535))
- actions/setup-python v7.0.0 → v7.1.0 ([#528](https://github.com/quokkify/marketdesk/pull/528))
- allure-jest 3.12.2 → 3.15.0 ([#378](https://github.com/quokkify/marketdesk/pull/378), [#421](https://github.com/quokkify/marketdesk/pull/421), [#536](https://github.com/quokkify/marketdesk/pull/536))
- archgate 0.2.1 → 0.3.0 ([#470](https://github.com/quokkify/marketdesk/pull/470))
- caddy 2.11.4-alpine → 2.11.9-alpine ([#357](https://github.com/quokkify/marketdesk/pull/357), [#440](https://github.com/quokkify/marketdesk/pull/440), [#476](https://github.com/quokkify/marketdesk/pull/476))
- checkstyle 14.3.0 → 14.4.0 ([#532](https://github.com/quokkify/marketdesk/pull/532))
- com.github.spotbugs 6.5.12 → 6.5.13 ([#397](https://github.com/quokkify/marketdesk/pull/397))
- concurrently 10.0.5 → 10.0.7 ([#373](https://github.com/quokkify/marketdesk/pull/373), [#520](https://github.com/quokkify/marketdesk/pull/520))
- docker/login-action v4.6.0 → v4.8.0 ([#529](https://github.com/quokkify/marketdesk/pull/529))
- dotenv 18.0.4 → 18.0.10 ([#364](https://github.com/quokkify/marketdesk/pull/364), [#388](https://github.com/quokkify/marketdesk/pull/388), [#402](https://github.com/quokkify/marketdesk/pull/402), [#521](https://github.com/quokkify/marketdesk/pull/521))
- eslint 10.11.0 → 10.15.0 ([#379](https://github.com/quokkify/marketdesk/pull/379), [#409](https://github.com/quokkify/marketdesk/pull/409), [#537](https://github.com/quokkify/marketdesk/pull/537))
- express 5.2.1 → 5.3.0 ([#385](https://github.com/quokkify/marketdesk/pull/385))
- express-rate-limit 8.7.0 → 8.7.5 ([#366](https://github.com/quokkify/marketdesk/pull/366), [#522](https://github.com/quokkify/marketdesk/pull/522))
- gradle 9.8.0 → 9.9.3 ([#367](https://github.com/quokkify/marketdesk/pull/367), [#422](https://github.com/quokkify/marketdesk/pull/422), [#531](https://github.com/quokkify/marketdesk/pull/531))
- node.js a0b9bf0 → ebfe2f9 ([#284](https://github.com/quokkify/marketdesk/pull/284))
- org.aspectj:aspectjweaver 1.9.25.1 → 1.9.27 ([#436](https://github.com/quokkify/marketdesk/pull/436), [#452](https://github.com/quokkify/marketdesk/pull/452))
- org.postgresql:postgresql 42.7.13 → 42.7.15 ([#368](https://github.com/quokkify/marketdesk/pull/368), [#517](https://github.com/quokkify/marketdesk/pull/517))
- pg 8.23.0 → 8.23.1 ([#369](https://github.com/quokkify/marketdesk/pull/369))
- pino 10.3.1 → 10.4.0 ([#380](https://github.com/quokkify/marketdesk/pull/380))
- pino-pretty 13.1.3 → 13.2.0 ([#381](https://github.com/quokkify/marketdesk/pull/381))
- postgres 9a8afca → 77f5851 ([#289](https://github.com/quokkify/marketdesk/pull/289))
- prettier 3.9.8 → 3.10.1 ([#370](https://github.com/quokkify/marketdesk/pull/370), [#391](https://github.com/quokkify/marketdesk/pull/391), [#539](https://github.com/quokkify/marketdesk/pull/539))
- python 3.14 → 3.15 ([#530](https://github.com/quokkify/marketdesk/pull/530))
- q4j 0.10.0 → 0.16.0 ([#377](https://github.com/quokkify/marketdesk/pull/377), [#384](https://github.com/quokkify/marketdesk/pull/384), [#392](https://github.com/quokkify/marketdesk/pull/392), [#405](https://github.com/quokkify/marketdesk/pull/405), [#471](https://github.com/quokkify/marketdesk/pull/471))
- react 19.3.0 → 19.3.1 ([#403](https://github.com/quokkify/marketdesk/pull/403))
- react-dom 19.3.0 → 19.3.1 ([#403](https://github.com/quokkify/marketdesk/pull/403))
- react-redux 9.3.0 → 9.3.1 ([#523](https://github.com/quokkify/marketdesk/pull/523))
- react-router-dom 7.18.4 → 7.18.7 ([#524](https://github.com/quokkify/marketdesk/pull/524))
- redis 6.2.1 → 6.3.0 ([#382](https://github.com/quokkify/marketdesk/pull/382))
- supertest 7.3.0 → 7.3.2 ([#371](https://github.com/quokkify/marketdesk/pull/371), [#525](https://github.com/quokkify/marketdesk/pull/525))
- terser 5.51.2 → 5.51.4 ([#526](https://github.com/quokkify/marketdesk/pull/526))
- uuid 14.0.2 → 14.0.3 ([#390](https://github.com/quokkify/marketdesk/pull/390))
- vite 8.3.0 → 8.4.0 ([#372](https://github.com/quokkify/marketdesk/pull/372), [#374](https://github.com/quokkify/marketdesk/pull/374), [#433](https://github.com/quokkify/marketdesk/pull/433), [#527](https://github.com/quokkify/marketdesk/pull/527))
- zod 4.6.5 → 4.6.7 ([#395](https://github.com/quokkify/marketdesk/pull/395), [#399](https://github.com/quokkify/marketdesk/pull/399))

**Maintenance**

- **ci-kit:** hand off base, security, release, allure, renovate to modules ([#430](https://github.com/quokkify/marketdesk/pull/430))
- **ci-kit:** hand off validate to core module ([#418](https://github.com/quokkify/marketdesk/pull/418))
- **ci-kit:** prepare for the legacy template exit ([#429](https://github.com/quokkify/marketdesk/pull/429))
- **deps:** remove Playwright ([#500](https://github.com/quokkify/marketdesk/pull/500))
- keep access tokens out of the published Allure report ([#454](https://github.com/quokkify/marketdesk/pull/454))
- lay the Java foundation for API and UI tests ([#451](https://github.com/quokkify/marketdesk/pull/451))
- make the publish handler update test independent of the wall clock ([#450](https://github.com/quokkify/marketdesk/pull/450))
- **npm:** lock file maintenance ([#408](https://github.com/quokkify/marketdesk/pull/408), [#541](https://github.com/quokkify/marketdesk/pull/541))
- **pr-title:** allow deps type and underscores in scope ([#353](https://github.com/quokkify/marketdesk/pull/353))
- prepare validate for the ci-kit modules migration ([#416](https://github.com/quokkify/marketdesk/pull/416))
- **pricing:** run the price research on the stand against a Hermes mock ([#513](https://github.com/quokkify/marketdesk/pull/513))
- record the autopilot stage focus ([#445](https://github.com/quokkify/marketdesk/pull/445))
- remove dead wiring and unused dependencies ([#446](https://github.com/quokkify/marketdesk/pull/446))
- remove mnemosyne MCP server config ([#413](https://github.com/quokkify/marketdesk/pull/413))
- **renovate:** adopt the supply-chain hardening and stack grouping presets ([#465](https://github.com/quokkify/marketdesk/pull/465))
- **renovate:** restore npm, docker and gradle managers ([#356](https://github.com/quokkify/marketdesk/pull/356))
- **template:** update shared project template (25 PRs, [#349](https://github.com/quokkify/marketdesk/pull/349)–[#551](https://github.com/quokkify/marketdesk/pull/551))
- **template:** update shared project template to ci-kit v3.0.0 ([#348](https://github.com/quokkify/marketdesk/pull/348))
- **workflows:** run pull request checks for dev as well as main ([#546](https://github.com/quokkify/marketdesk/pull/546))

</details>
