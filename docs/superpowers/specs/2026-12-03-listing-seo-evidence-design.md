# Listing SEO with guard rails and search evidence — design

Date: 2026-12-03. Status: draft for owner approval.

## Intent

The owner wants the three live OLX adverts to be found, and asked which graph needs work. The
answer is the `seo` node of the info check (`infoCheckGraph` → `ListingSeoProposals` → agent
`listing-seo@1.0.0`). It writes buyer-facing copy without knowing OLX's limits, without the search
measurements the system already has, and without remembering what the owner rejected.

Observed on production on 2026-12-03 (three live adverts, published 2026-11-21, 17 / 16 / 9
views, no view recorded after 2026-11-26, 0 messages):

- The live projector advert contains a note meant for the seller: "przed publikacją warto
  potwierdzić, że ta ocena jest zgodna z wybranym stanem produktu". It came from an applied SEO
  suggestion. The AirPods advert says "Według opisu są w bardzo dobrym stanie".
- The applied nail-drill title is 77 characters. `OLX_TITLE_MAX_LENGTH` is 70. It is enforced in
  the revive route of `ProductAssistanceGraph` and, for a product without a listing, in the info
  check's code checks; `ListingSeoProposals` does not check it.
- AirPods received four description suggestions that say the same thing in other words; all four
  were dismissed. Duplicate suppression compares normalised text, so a rewording passes.
- `ListingResponseGraph` measured search positions on 2026-11-23 (for example "airpods 4 bez anc":
  205 of 341; "frezarka do paznokci": 254 of 1000+). None of it reaches the SEO agent, whose input
  is name, description, local category, condition, tags and image count.

The same measurements also say what this change cannot do: the adverts already contain the words
of the probed queries and were still deep two days after publication. Copy is one lever; advert
freshness and price are stronger and are out of scope here.

## Goals

- No SEO suggestion can put seller-facing notes or hedges into public advert copy, exceed the OLX
  title limit, or repeat a suggestion the owner dismissed.
- A public description that already contains such a note is reported by the info check.
- When a completed response run exists for the listing, the suggestion is built on its buyer
  queries and the seller sees which measurement it rests on.

## Non-goals

- Refreshing or republishing an advert from MarketDesk, promotion, price changes.
- Re-measuring the position after an edit (the experiment loop; it needs autopilot's scheduler).
- Better buyer queries. The `queries` node derives phrases from the product name, so it never
  tried "rzutnik" for the projector. Worth a follow-up; not this change.
- Applying anything automatically, new proposal (HermesEvent) types, UI redesign.
- Giving the agent web access or competitor titles (the response graph design forbids keeping them).

## Anti-goals

- Query words added to a title when they are not true of the item.
- A guard that silently rewrites the agent's text. A suggestion either passes as written or is
  dropped.
- Hermes free text entering graph state or logs. The info check state keeps only app-authored
  items and event ids, as today.

## Approaches considered

1. **Guard rails only.** OLX-aware instruction, code checks on the output, rejected suggestions fed
   back. Fixes the defects above; changes nothing about what the suggestion is based on.
2. **Guard rails plus measurements** — chosen by the owner on 2026-12-03. Adds the OLX category
   path and the latest response run (queries, positions, missing words) to the agent input. Closes
   the existing chain "response graph says edit the title → Analyze proposes one" with evidence,
   without new infrastructure.
3. **Experiment loop.** Approach 2 plus an automatic re-probe N days after an applied edit. The only
   real proof that an edit helped; needs a scheduler and is slow on three listings.

## Design

### 1. Copy rules (domain, pure, no AI)

New `src/backend/domain/services/listingCopyRules.ts`. One function checks a piece of advert copy
and returns reason codes:

| Code | Rule |
|---|---|
| `title_too_long` | title longer than `OLX_TITLE_MAX_LENGTH` |
| `seller_note` | the text matches a fixed list of phrases that address the seller or hedge about the source: Polish and English forms of "before publishing", "worth confirming / please confirm", "according to the description", "the seller should", "requires confirmation" |
| `unchanged` | normalised text equals the current value |
| `repeats_rejected` | normalised text equals a dismissed suggestion for this product and field |

`normalizeRecommendation` (already in `MarketDeskAgentCatalog`) is the normaliser. The phrases are
constants with a test per phrase. They catch the leaks seen so far, not every possible one; the
instruction (section 3) is the first line of defence and the phrases are the second.

There are two phrase lists (decided after the whole-branch review, 2026-12-03). The strict list
holds phrases that cannot be ordinary advert copy ("before publishing", "worth confirming", "the
seller should", "according to the description" and their Polish forms) and applies everywhere.
The proposal-only list holds phrases that also occur in honest adverts ("proszę potwierdzić",
"według opisu", "wymaga potwierdzenia", "please confirm", "requires confirmation") and is applied
only to a new AI proposal, never to copy that is already live.

Used in four places:

- `ListingSeoProposals.propose`: a recommendation with any reason is not turned into an event. It
  is recorded with the existing outcome `suppressed` and logged with its reason code (no text).
- `ProductAssistanceGraph` revive route: replaces its own `fitsOlxTitle` check for the title and
  adds the same check for the description.
- Info check, `codeChecks` node: the **current** description is checked for `seller_note`. A match
  adds an item `{ key: 'description', status: 'fix', editField: 'description' }` with the fixed
  message "The description contains a note meant for the seller". Only the strict list is used, so
  the projector advert is reported and the AirPods sentence ("Według opisu są w bardzo dobrym
  stanie") is not: a false "fix" on a live advert costs more than a missed hedge.
- `ApproveHermesEventUseCase`: approving a title or description suggestion is refused, before
  anything is changed, when the title is over the OLX limit or the text matches the strict list.
  This covers suggestions created before these rules existed. "Unchanged" and "repeats a rejected
  value" never block an approval.

### 2. Agent input, `listing-seo@1.1.0`

`listingSeoInputSchema` gains four parts; everything else stays. One shared builder assembles the
input and both callers use it: `ListingSeoProposals` and the revive route's
`ProductAssistanceGraph.listingSeo`, which builds its own input today. `ListingSeoProposals` gets a
new dependency `responseRuns: Pick<IListingResponseRunRepository, 'findLatestCompleted'>`, and the
revive graph gets the same two reads; the container wiring changes accordingly.

```
marketplaceCategoryPath: string[] | null      // listing.marketplaceCategory.path
limits: { titleMaxLength: 70 }
search: {
  checkedAt: ISO date,
  queries: [{ query, position: number | null, checked: number, total: number | null }],
  missingWords: string[]
} | null
rejected: { title: string[], description: string[] }   // newest first
```

- `search` comes from `IListingResponseRunRepository.findLatestCompleted` for the primary listing.
  It is `null` when the product has no primary listing, there is no completed run, the run has no probe with status `ok`, or the run is
  older than 30 days. Positions are passed with `checkedAt`, so an old position reads as old.
- `missingWords` is **recomputed** against the current title with the existing pure
  `missingQueryWords`, not copied from the stored findings, so it stays right after a title edit.
- Queries were produced by the no-tools profile and passed `isSafeQuery` before storage; they are
  re-validated when read and a query that fails is dropped. `isSafeQuery` and its constants move
  from `infrastructure/external/listingResponsePrompts.ts` to the domain rules, so the builder
  stays a pure function; the prompt module imports it from there.
- `rejected` holds dismissed `suggested_better_title` / `update_description` values for the
  product: up to 5 titles and up to 3 descriptions. New repository method
  `IEventRepository.findDismissedByProduct(workspaceId, productId, types, limit)`. "Dismissed" is
  the event status, whoever set it; today only the owner dismisses these two types (the bulk
  dismissal in `PriceProposals` touches price types only). In the prompt each rejected description
  is cut to its first 500 characters; the `repeats_rejected` rule compares the full stored text.
- The profile version becomes `1.1.0`: the literal in the `MarketDeskAgentProfile` type and the
  "v1.0.0" inside the instruction string change with it. `HermesAI.analyzeListingSeo` hand-writes
  only the output JSON schema, so it needs no change.
- The source fingerprint stays a hash of the advert subject only (the `product` and `listing`
  parts, byte-identical to `1.0.0`), not of the whole input. `ApproveHermesEventUseCase` recomputes
  it from the live product and listing when it reconciles an applied suggestion, so it must not
  change when a response run or a dismissal appears (found during implementation, 2026-12-03).
  Duplicate suppression is keyed on the source plus the proposed value: after new evidence or a
  dismissal the next Analyze may still produce a suggestion inside the 30-day window whenever the
  agent proposes different text, and the copy rules stop rejected text from coming back.

### 3. Instruction

Added to the profile instruction, next to the existing safety lines:

- The advert is for OLX in Poland; write in the language of the supplied listing.
- Title: at most `limits.titleMaxLength` characters; item type, brand and model first; no internal
  part numbers ahead of words buyers type.
- Use a word from `search.missingWords` only when the supplied data shows it is true of the item.
- `proposedValue` is published as written and read by buyers. It never addresses the seller, never
  refers to "the description" as a source, never contains advice or a checklist. Anything the
  seller should confirm goes into `rationale`.
- Do not return a value equal or equivalent to one in `rejected`.

`OfflineHeuristicAIProvider.analyzeListingSeo` accepts the new input and ignores `search` and
`rejected`; its output goes through the same copy rules.

### 4. What the seller sees

No new screens. The event detail of a suggestion gets one app-authored evidence line when `search`
was present, built in code from the numbers, never from model text:

```
Listing SEO suggestion: title
<agent rationale>
Search check of 23 Nov: position 205 of 341 for "airpods 4 bez anc"; title lacks "słuchawki".
```

The line names the worst measured query (not found, else the deepest position). A title suggestion
also lists the missing words, as the union over all queries; a description suggestion carries the
position part only, because missing words are measured against the title. Without a response run
the detail is as today.

### 5. Flow

The graph shapes do not change.

```
infoCheckGraph:  codeChecks (+ seller_note on current copy) → seo → result
seo:             load latest response run + dismissed values → agent → copy rules → events
```

A failed read of the response run or of the dismissed values does not fail the SEO step: the
agent is called without that part and the failure is logged. An agent failure behaves as today
(`needs_human` on the info check).

## Tests

- Unit: `listingCopyRules` (each code, each phrase, Polish diacritics), evidence line builder,
  input builder (no run, stale run, run with failed probes, unsafe stored query).
- `ListingSeoProposals`: over-long title dropped, seller note dropped, repeat of a dismissed value
  dropped, each recorded as `suppressed`; new evidence changes the fingerprint.
- Info check: a current description with a seller note gives a `fix` item.
- Revive route: description with a seller note is not offered.
- Stand tests against the Hermes mock in `test-automation` (`ListingSeoTest`, `ListingSeoHermesTest`):
  seller note in a live description, dropped over-long title and noted description, the search
  evidence chain, a dismissed value not coming back, the approval guard, and the revive route. The
  SEO call reaches the mock only while the main Hermes profile answers its health probe, so the
  Hermes scenarios are sequential and the class switches the profile online once and offline once.
  `ProductAssistanceExperiment` updated for the new input.

## How we know it worked

After deploy, on the three production listings, pressing Analyze gives:

- the projector's info check reports the seller note in its description (the AirPods advert is
  not reported, see section 1);
- no suggestion longer than 70 characters and none repeating the four dismissed AirPods
  descriptions;
- each suggestion's detail carries the search line from the 23 November run (with missing words
  on title suggestions only, and only when some are missing).

Whether views grow afterwards is not a test of this change; see the non-goals.

## Decided by the owner

- The graph to work on is the SEO node, not the response graph.
- Approach 2: guard rails plus measurements.

## Claude's calls (not discussed, correct them when reading)

- A dropped suggestion is recorded as `suppressed`; no new outcome value and no migration.
- The seller-note check is a fixed phrase list, applied to suggestions and to the current
  description; current titles are not checked for it.
- A response run older than 30 days is ignored; positions are otherwise passed with their date.
- Missing words are recomputed against the current title.
- Views, watchers and days live are not passed to the agent: they decide *whether* to act (the
  funnel stage does that already), not *what to write*.
- Rejected values: 5 titles, 3 descriptions.
- An existing over-long title of a listed product is not flagged by this change: the code checks
  test the title length only for a product without a listing, and that stays as it is.

## Left to the builder

- Exact phrase list (start from the two production leaks), type and reason-code names, zod shapes.
- Where the evidence line is assembled and how the date is formatted (follow existing event copy).
- Query and index for `findDismissedByProduct`.
- Changelog entry and `docs/marketdesk-agents.md` update for the `1.1.0` profile.
