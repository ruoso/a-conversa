# Parking lot — items for human review

This file is the queue for decisions the automated WBS loop (orchestrator +
closer + refinement_writer) **must not** make on its own: judgment calls,
"should we revisit X later" questions, scope/descope decisions, and anything
that would otherwise be (mis)encoded as a self-perpetuating "audit" WBS task.

**Why this exists:** an open question encoded as a WBS task gets picked up by
the orchestrator, can't be closed by an implementer (the work is a human
call), and spawns a successor — the loop that produced the
`extract_pending_axiom_mark_projector` v1–v9 chain (removed 2026-05-30).
Instead of a task, the closer appends an entry here and moves on. The human
triages this file and either resolves the item, wires real *implementation*
work into a milestone, or deletes the entry.

**Who writes here:** the closer (`orchestrator/prompts/closer.md`, ritual
step 4) appends entries — both items it hits during the ritual and items the
implementer / refinement_writer flagged for human review in their return
summaries. The orchestrator's `human-intervention-needed` stop also points
here.

## Format

Append one `###` block per item, newest at the bottom:

```
### <YYYY-MM-DD> — <short title>
- **Source**: closer for `<task_id>` (commit `<sha>`), or the audit/run that surfaced it.
- **Question**: the decision the loop could not make.
- **Why parked**: judgment call / preconditions unmet / scope decision.
- **Suggested resolution**: options or a recommendation, if any.
```

When the human resolves an item, delete its block (git history preserves it).

---

### 2026-05-30 — Native-speaker review of pt-BR + es-419 translations

- **Source**: Every new label added to the catalog needs human review
- **Question**: every string the surfaces ship has a drafted pt-BR + es-419 translation flagged `PENDING` in the `*.review.json` trackers; these need a native-speaker (+ philosophical-accuracy, for the methodology vocabulary) review pass per locale before a real show.
- **Why parked**: native-speaker sign-off is inherently human work — the agent can draft translations but cannot review/approve them, so it does not belong in the WBS (same reasoning as audit tasks). It was never a task for the orchestrator loop.
- **Suggested resolution**: when the v1 surfaces are string-complete, run one review pass per locale over the `packages/i18n-catalogs` `*.review.json` trackers and sign them off. There is no need to add detailed parking lot items for each one, nor WBS tasks. The review will be done in a single pass at the end.
- **Triage 2026-06-10**: 12 per-key entries that closers had appended despite the instruction above were consolidated back into this one (git history preserves them — they spanned 2026-06-02 through 2026-06-10 and are all tracked in the `*.review.json` files anyway). Closers: do **not** append per-key i18n-review entries; this umbrella is the single record. One addition the trackers do NOT cover: the per-locale walkthrough content overlays at `apps/root/src/walkthrough/overlays/{pt-BR,es-419}.json` (26 translated texts each — node wordings, annotation contents, the N15 reword). The end-of-project review pass covers the trackers **plus those two overlay files**.
- **Triage 2026-06-11**: the review now has a non-technical-reviewer workflow. `packages/i18n-catalogs/review/{pt-BR,es-419}.review.md` are generated sheets (English original + draft translation + a Status field per entry, instructions at the top); reviewers edit them — typically in a PR — and `make sync-reviews` imports the edits (wording fixes → catalogs / walkthrough overlays, sign-offs → the trackers' `signed_off` lists) and regenerates the sheets. The sheets cover every en-US key not yet signed off **plus the walkthrough overlays** — deliberately more than the trackers' `pending` lists, which had drifted (294 shipped keys, including 14 `methodology.*`, were never appended). Remaining human work: send the sheets to the reviewers, merge their PRs, run `make sync-reviews`, and triage any FLAG entries it reports.

### 2026-05-31 — Should annotations be withdrawable post-commit?

- **Source**: closer for `moderator_ui.mod_annotation_ui.mod_annotation_context_menu` (Decision §3, Open questions §2).
- **Question**: do annotations need post-commit withdrawal semantics? Two defensible answers: (a) yes → new `withdraw-annotation` proposal kind + `annotation-withdrawn` event + visibility/projection integration; (b) no → annotations are append-only (a moderator who regrets an annotation must annotate it or live with it, matching the methodology spec's framing of annotations as commentary rather than first-class structural entities).
- **Why parked**: architectural decision with real implementation consequences either way; not an agent-implementable judgment call. The "Withdraw annotation" context menu item was explicitly deferred in Decision §3 pending this call.
- **Suggested resolution**: decide whether the methodology spec intends annotations to be retractable. If yes, spec a `mod_withdraw_annotation_action` task (new proposal kind + event + projection arm + UI gesture); if no, close this item and the "Withdraw annotation" menu item stays permanently out of scope.
- **Triage 2026-06-10**: deliberately **deferred until real-show feedback** — annotations stay append-only for now and the "Withdraw annotation" menu item stays out of scope, but the question is not closed: revisit after moderators have used annotations in a real session. Note the *dispute* half of this space is settled — ADR 0038 records that annotations ARE disputable post-commit via substance-facet votes (which also resolved the former 2026-06-02 "disputable post-commit?" entry; `annotation_facet_vote_seam` proceeds as registered).

### 2026-06-11 — OBS compositing smoothness for `cytoscape-node-html-label` at 1080p

- **Source**: closer for `post_implementation_audits.per_facet_step_pill` (Decision §11b).
- **Question**: does per-node HTML via `cytoscape-node-html-label` composite smoothly on real OBS streaming hardware at 1920×1080 under a live session with ~40 statement nodes? The agent-checkable half (Playwright dense-graph audit — no scrollbars, no console errors at 40 nodes) was recorded in `tests/e2e/audience-step-pill.spec.ts` scenario (d). The subjective compositing-smoothness half requires real OBS hardware.
- **Why parked**: subjective frame-rate / compositing perception is inherently a human checkpoint; Playwright cannot assert streaming quality. Frame-time assertions were considered and rejected as flaky-by-construction (Decision §11). The fallback if this fails is documented in Decision §0 (B): revert to Cytoscape canvas labels + DOM overlays.
- **Suggested resolution**: run the audience broadcast surface with ~40 statement nodes as an OBS browser source at 1920×1080 and verify compositing is smooth. If it fails, the Decision §0 (B) fallback is the documented path; if it passes, delete this entry.

### 2026-06-12 — Topic search: `pg_trgm` trigram index (future perf gate)

- **Source**: closer for `session_discovery.sd_schema` (Decision §D4).
- **Question**: at what session-count does `topic ILIKE '%q%'` become too slow for the public-sessions list, and should a `pg_trgm` GIN index be added at that point?
- **Why parked**: ADR 0016 bars Postgres extensions in v1 — enabling `pg_trgm` requires `CREATE EXTENSION` and a superseding ADR; deliberately not registered as a WBS task because the orchestrator would pick it up and force-enable the extension against Decision D4. Both lists bound their candidate set before the topic filter applies (public list via partial index; my-sessions via membership), so `ILIKE` over a small filtered set is adequate at v1 scale.
- **Suggested resolution**: revisit when real-show session volumes are known. If `ILIKE` is measured slow, write a superseding ADR to `pg_trgm`, add `CREATE EXTENSION pg_trgm` to a new migration, and register a `session_discovery.sd_topic_index` task in `tasks/75-session-discovery.tji` gated on M11.

### 2026-06-13 — Extract shared `ConfirmActionModal` (snapshot + end + restart consolidation)

- **Source**: closer for `session_lifecycle.sl_mod_lifecycle_actions.sl_mod_restart_action` (Decision D2).
- **Question**: now that three lifecycle confirm modals exist (snapshot-confirm, end-session, restart-session), should they be consolidated into a shared `ConfirmActionModal` component?
- **Why parked**: D2 decided against extraction at the second use (restart) because the estimate did not carry the refactor scope, and the two existing modals already diverge (error-code semantics, visibility gating). The genuine consolidation trigger is a *third* lifecycle confirm; three copies is where a shared base pays off. This is a judgment-call refactor (optional cleanup, not required functionality) and would need a human to decide whether the consolidation is worth the churn of re-validating the shipped-and-tested end + snapshot components.
- **Suggested resolution**: if a third lifecycle confirm modal lands (or when D2's "third confirm" trigger fires), evaluate extracting `ConfirmActionModal` to absorb snapshot-confirm / end / restart together (`apps/moderator/src/layout/`). If extracted, retire the per-action duplicates and re-pin their component tests through the shared base.

### 2026-06-13 — Pristine OBS capture mode (`?chrome=none` toggle) for the audience live route

- **Source**: closer for `session_lifecycle.sl_live_replay_link.sl_replay_link_audience` (refinement D5 / Open questions).
- **Question**: should the audience live route support a surface-wide `?chrome=none`-style query parameter that hides *all* live-route overlays (the replay chip, the `<ChapterMarker>` lower-third, the `<PrivateSessionCta>`) for producers who want a completely clean OBS browser-source capture?
- **Why parked**: speculative and unrequested — no current requirement asks for it. The existing OBS no-input audit (`mount.test.tsx:243–288`) already permits static affordances; producers who want a pristine capture today use OBS crop/overlay to exclude chrome, which is documented in `aud_chapter_marker_render.md` Decision §6. Adding a `?chrome=none` toggle would be a separate surface-wide concern outside the scope of any single overlay task.
- **Suggested resolution**: if a producer reports that the corner chip (or the chapter marker) is objectionable in an OBS capture, evaluate a `?chrome=none` mode that conditionally suppresses all `pointer-events-auto` overlays on the live route. If implemented, wire a task under `audience` gated on M12.

### 2026-06-14 — "Solo" labeling on audience/replay surfaces for shared solo sessions

- **Source**: closer for `solo_prep.sp_mod_solo_ui` (refinement Open questions; also parked in `docs/solo-prep.md:149-151`).
- **Question**: should the audience and replay surfaces of a *shared* solo session carry a visible "solo" label so a viewer understands it was one-person worldview mapping rather than a two-sided debate? Without a label the replay looks like a normally structured session with only one participant, which may confuse viewers or misrepresent the format.
- **Why parked**: product/design judgment call — there is no current requirement, the `/m` console treatment is the only surface `sp_mod_solo_ui` owns, and `docs/solo-prep.md:149-151` explicitly scopes this out. It is a human decision whether and how to distinguish a solo replay from a one-participant-dropped live debate.
- **Suggested resolution**: after the first solo prep session is used in practice, decide whether audience/replay confusion is a real problem. If yes, evaluate adding a `SoloBadge` or similar label to the audience header and replay timeline surfaces, registered as a task under `solo_prep` gated on M13.

### 2026-06-15 — Post-creation privacy toggle in the moderator UI

- **Source**: closer for `solo_prep.sp_e2e` (refinement Decision D2).
- **Question**: the moderator console has no UI affordance for flipping a session's privacy after creation — `InviteParticipants.tsx` renders it as a display-only span. The `PATCH /api/sessions/:id/privacy` endpoint is shipped and the sp_e2e cite flow drives it directly. Should a privacy toggle be added to the moderator console?
- **Why parked**: general moderator-UI gap, not a solo-prep-specific behavior. sp_e2e's Decision D2 explicitly calls it out and defers it to the parking lot — "creating solo-prep WBS leaves for them would mis-scope the milestone." No current requirement asks for the UI control.
- **Suggested resolution**: if operators need post-creation privacy control in the UI, register a `moderator_ui.mod_privacy_toggle` task (a toggle or button on the session settings/invite surface that calls `PATCH /api/sessions/:id/privacy`) wired to an appropriate milestone (M13 or later).

### 2026-06-15 — Citation UI in the moderator console

- **Source**: closer for `solo_prep.sp_e2e` (refinement Decision D2).
- **Question**: the moderator console has no UI affordance for citing a node from another public session — the sp_e2e cite step drives `POST /api/sessions/:id/include` directly. Should a citation UI be added?
- **Why parked**: general moderator-UI gap, not a solo-prep-specific behavior. sp_e2e's Decision D2 defers it here — "a post-creation privacy toggle and a citation UI … are surfaced for the parking lot in the return summary." No current requirement asks for the UI flow.
- **Suggested resolution**: if operators need an in-console citation flow, design and register a `moderator_ui.mod_cite_node` task after clarifying the UX (search-by-session, drag-from-gallery, etc.) and wire it to an appropriate milestone.

### 2026-06-16 — Should the client consume the `snapshot-state` projection for borrowed-node rendering?

- **Source**: closer for `moderator_ui.mod_graph_rendering.xsession_inclusion_destination_canvas_render` (refinement Decision D3).
- **Question**: on the >500-event snapshot-fallback catch-up path (`catch-up.ts` Case 2) the client already discards the server-side projection for **native** nodes. Borrowed-node rendering therefore also fails on this path — but so does all other catch-up rendering for large sessions, which is a pre-existing broader limitation. Should the client be taught to consume `serializeProjectionForWire` output from `snapshot-state` frames, covering both native and borrowed nodes in one change?
- **Why parked**: architectural design call — making the client consume the server projection is a distinct and larger change that affects all node types, not just borrowed ones. The implementer's D3 explicitly scoped it out: "requires the client to consume `serializeProjection` output (a distinct architectural change) and is unrelated to the cited-node debt; folding it in would balloon a 1.5d task." The sp_e2e citation flow produces a small destination log so this path is not hit in the current e2e.
- **Suggested resolution**: if large-session catch-up rendering becomes a real user problem (moderator opens a >500-event session and sees a blank canvas), design and register a task to thread `snapshot-state`'s `projection` payload through `applySnapshot` in `defaultStore.ts`, hydrate `session.events` or a parallel projection cache, and teach the projectors to render from it. This is a separate milestone-level architectural work item, not a cross-session debt item.
