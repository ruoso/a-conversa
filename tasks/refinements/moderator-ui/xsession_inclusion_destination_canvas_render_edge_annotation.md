# Refinement: `moderator_ui.mod_graph_rendering.xsession_inclusion_destination_canvas_render_edge_annotation`

## TaskJuggler back-link

`task xsession_inclusion_destination_canvas_render_edge_annotation` in
[tasks/30-moderator-ui.tji](../../30-moderator-ui.tji) (under
`task mod_graph_rendering`, line 402). Source-of-debt note recorded there by
the `xsession_inclusion_edge_annotation_render_loader` closer (2026-06-15).

## Effort estimate

**1.5d** (from the `.tji` block). Generalizes the node-canvas sidecar seam to
edges and annotations: one wire-schema generalization, the shared server
egress helper, one client store slice, two more client projector arms (edge
selector + annotation projection), and Vitest + Cucumber + Playwright
coverage.

## Inherited dependencies

- `!xsession_inclusion_destination_canvas_render` (sibling node task,
  **settled** — done 2026-06-16, commit `6e3682ad`) —
  [tasks/refinements/moderator-ui/xsession_inclusion_destination_canvas_render.md](xsession_inclusion_destination_canvas_render.md).
  Built the **node-canvas seam this task extends**:
  - the optional `borrowedNode` sidecar on the `event-applied` frame payload
    (`packages/shared-types/src/ws-envelope.ts` ≈1400–1432) and its
    `eventAppliedBorrowedNodeSchema`;
  - the shared `buildEventAppliedFrame(event, borrowed?)` egress helper
    (`apps/server/src/ws/broadcast/event-applied-frame.ts:52-71`), wired into
    both live broadcast (`broadcast/event-applied.ts`) and catch-up slice
    replay (`handlers/catch-up.ts`);
  - the per-session `borrowedNodeContent` map on the client store
    (`packages/shell/src/ws/store-contract.ts:82-95`,
    `defaultStore.ts:34-42,99-165`);
  - the `projectNodes` `entity-included{node}` arm
    (`apps/moderator/src/graph/GraphCanvasPane.tsx:834-873`, threaded at the
    call site `:1478-1484`).

  **Today these handle nodes only.** Edges and annotations are not hydrated
  at egress, not carried in the store, and not rendered by the client
  projectors.
- `backend.cross_session_permissions.xsession_inclusion_edge_annotation_render_loader`
  (**settled** — done 2026-06-15, commit `ebc505fc`) —
  [tasks/refinements/backend/xsession_inclusion_edge_annotation_render_loader.md](../backend/xsession_inclusion_edge_annotation_render_loader.md).
  Generalized the **server** projection to all three entity kinds:
  `loadBorrowedEntities(executor, events): Promise<BorrowedEntities>`
  (`apps/server/src/events/borrowed-entities.ts:136`) returning
  `BorrowedEntities { nodes, edges, annotations }` (types in
  `apps/server/src/projection/replay.ts` ≈1583–1635: `BorrowedNode`,
  `BorrowedEdge`, `BorrowedAnnotation`). The loader resolves the **full
  FK-dependency closure** of a cited edge/annotation (its endpoint
  nodes/annotations, an annotation's target node/edge, a target edge's own
  endpoints) — see its D2/D3. Its **D5 explicitly deferred client-canvas
  rendering to this task.**

**Also landed (enables the e2e), not a `depends` edge:**
`backend.cross_session_permissions.xsession_native_edge_annotation_materialization`
(done 2026-06-16, commit `b2a5fc67`) extended `materializeEntityRow` to write
`edge-created→edges` and `annotation-created→annotations` global rows (plus
`entity-included{edge}→session_edges`, `entity-included{annotation}→session_annotations`).
This means a source session can now build an edge/annotation, have it
materialized to the global tables, make the session public, and have it cited
into a destination — the round-trip the Playwright e2e exercises.

**Pending dependency:** none — both predecessors are done.

## What this task is

When a destination session **cites** (borrows) an edge or annotation from
another public session, the citation enters the destination's event log as a
single `entity-included` event carrying only `{ entity_kind, entity_id,
included_by, included_at }`
([packages/shared-types/src/events.ts:415-422](../../../packages/shared-types/src/events.ts))
— **no role, no content, no endpoints.** The borrowed edge's role and
endpoint references live only in the global `edges` table; the borrowed
annotation's kind/content/target only in `annotations`. The
`xsession_inclusion_edge_annotation_render_loader` work made the
**server-side** projection correct (it resolves the entity *and its full FK
closure* and seeds them just-in-time), but the **moderator operate console
renders client-side** from the WS event log. The edge selector
(`selectEdgesForSession`) switches only on `edge-created`, and the annotation
projection only on `annotation-created`; neither has an `entity-included`
case nor access to the borrowed content. A cited edge or annotation therefore
stays invisible on the destination canvas, exactly as a cited node did before
its sibling task.

This task closes that client gap for edges and annotations by **generalizing
the node-canvas seam**: deliver the borrowed entity's content — *and the
borrowed members of its FK closure* — to the moderator client over the WS
stream, carry them in the client store, and teach `selectEdgesForSession`
and the annotation projection to render a borrowed edge/annotation from an
`entity-included` event.

## Why it needs to be done

The cross-session citation feature (solo-prep / `m_solo_prep`, M13) is only
half-rendered after the node task: a moderator who cites an *edge* (a
relationship between two claims) or an *annotation* (a note on a claim/edge)
into the session they are operating still sees nothing for it, even though
the server holds the correct projection and the join-table grant is durable.
Edges and annotations are the structural connective tissue of the argument
graph — a borrowed node with no borrowed edges is an isolated dot. This is
the last hop that makes a cited relationship visible to a human operator, and
it **repays the edge/annotation canvas debt** the
`xsession_inclusion_edge_annotation_render_loader` closer deferred here (its
"Deferred follow-up" section). It is the terminal node of the
cross-session-rendering chain (loader → node-canvas → edge/annotation-canvas);
nothing else depends on it.

## Inputs / context

Real paths and line numbers (verified against the tree at refinement time):

**Client renderers (extend here):**
- `apps/moderator/src/graph/GraphCanvasPane.tsx:628` — `projectNodes(events, highlights?, facetStatusIndex?, borrowedNodes?)`; the `entity-included{node}` arm at `:834-873` is the template for the edge/annotation arms. Call site `:1478-1484` threads `borrowedNodeContent`.
- `apps/moderator/src/graph/selectors.ts:663` — `selectEdgesForSession(state, sessionId, highlights?)`. The main loop filters `event.kind !== 'edge-created'` (`:724`) and resolves **polymorphic endpoints** (`source_node_id ?? source_annotation_id`, `target_node_id ?? target_annotation_id`) at `:734-766`, skipping edges incident to superseded/missing nodes (`:750-753`). **No `entity-included` arm today.** Emits edges with `type: 'statement'`. Called from `GraphCanvasPane.tsx:1404-1441`.
- `apps/moderator/src/graph/selectors.ts:636-646` — `projectModeratorAnnotations(events)` → filters `entity-removed{annotation}`, delegates to shell `projectAnnotations(events)` (switches on `annotation-created`). `projectAnnotationHostEdges(annotations, promotedSet, events)` at `:1045-1066` tethers promoted annotations to hosts.
- `apps/moderator/src/graph/StatementEdge.tsx` — the borrowed edge renders through this component; stable test ids `graph-edge-label-<id>` (`:316`) and `annotation-badge-list-edge-<id>` (`:347`).
- `apps/moderator/src/graph/AnnotationBadge.tsx:95` — test id `annotation-badge-<id>` (a borrowed annotation renders through this). `apps/moderator/src/graph/AnnotationHostEdge.tsx:51` — test id `annotation-host-edge-<id>` (promoted-annotation pseudo-edge).

**WS delivery (the content-delivery seam — generalize):**
- `apps/server/src/ws/broadcast/event-applied-frame.ts:52-71` — `buildEventAppliedFrame(event, borrowed?: BorrowedEntities)`. Today: hydrates `borrowedNode` **only** for `entity-included{node}`; returns the bare `{ event }` frame otherwise. The closure `borrowed.edges` / `borrowed.annotations` are already in scope but unused on the wire.
- `apps/server/src/ws/broadcast/event-applied.ts` (live egress) and `apps/server/src/ws/handlers/catch-up.ts` (slice-replay egress, the path a freshly-opened destination console hits) — both already route through `buildEventAppliedFrame` with the `loadBorrowedEntities` result.

**Wire schema (generalize):**
- `packages/shared-types/src/ws-envelope.ts` ≈1400–1432 — `eventAppliedBorrowedNodeSchema = { wording, kind }` and `eventAppliedPayloadSchema = { event, borrowedNode?: … }`. This is the single optional sidecar field this task generalizes to a closure.

**Client store (carry the closure):**
- `packages/shell/src/ws/store-contract.ts:82-95` — `borrowedNodeContent: ReadonlyMap<string, EventAppliedBorrowedNode>` on `BaseWsSessionState`.
- `packages/shell/src/ws/defaultStore.ts:34-42` (`makeInitialSessionState`), `:99-165` (`applyEvent(event, borrowedNode?)` populates the map for `entity-included{node}`; raw `Event` still stored verbatim in `session.events`).

**Server resolver (reuse, do not reinvent):**
- `apps/server/src/events/borrowed-entities.ts:136` — `loadBorrowedEntities`. Batched `SELECT … WHERE id = ANY($1)` per kind + transitive FK-closure fixpoint; throws on an unresolvable *transitive* dependency (loader D4).
- `apps/server/src/projection/replay.ts` ≈1583–1635 — `BorrowedNode { id, wording, … }`, `BorrowedEdge { id, role, sourceNodeId, sourceAnnotationId, targetNodeId, targetAnnotationId, … }`, `BorrowedAnnotation { id, kind, content, targetNodeId, targetEdgeId, … }`, `BorrowedEntities { nodes, edges, annotations }`.

**Citation seam (drives the e2e):**
- `apps/server/src/sessions/routes.ts:4348-4632` — `POST /api/sessions/:id/include`; body schema (`:939-955`) accepts `entityKind ∈ {node, edge, annotation}`; dispatch table (`:4413-4429`) maps each to its `session_*` join table. The node e2e already calls this with `entityKind: 'node'` (`tests/e2e/solo-prep-flow.spec.ts:376-380`).
- `tests/e2e/solo-prep-flow.spec.ts:407-427` — the node task's destination-console assertion block this task extends (`statement-node-<id>` / `statement-node-wording-<id>`).

**Event type:** `packages/shared-types/src/events.ts` — `entity-included` payload is `{ entity_kind, entity_id, included_by, included_at }`; the canonical stored event has no slot for resolved content (by design — Constraint 1).

## Constraints / requirements

1. **Do not mutate the canonical event log.** As with the node task and the
   server loader (D1), borrowed edge/annotation content + closure is
   *resolved data*, not log entries; it travels as a sidecar on the
   client-facing frame, never as a forged `edge-created` / `annotation-created`.
2. **Carry the FK closure, not just the cited entity.** An
   `entity-included{edge}` event names only the edge id; its endpoint nodes
   (and, for annotation-endpoint edges, endpoint annotations) carry **no**
   `entity-included` of their own. The sidecar for an edge citation must
   therefore carry the borrowed edge **plus every borrowed member of its FK
   closure** the renderers need (endpoint nodes; for an annotation, its target
   node/edge and that edge's endpoints). `loadBorrowedEntities` already
   resolves this closure into `BorrowedEntities` — the wire must convey it.
   A single-entity sidecar field (the node task's `borrowedNode`) cannot
   express this; generalization is mandatory, not cosmetic (see D1).
3. **Cover the two egress paths** (live `event-applied` broadcast and catch-up
   **slice** replay) through the one shared `buildEventAppliedFrame` helper,
   exactly as the node task did.
4. **The wire change stays additive/optional** — the generalized sidecar field
   is `optional`, so frames without it and consumers that ignore it
   (participant/audience) validate and behave unchanged.
5. **`selectEdgesForSession` and the annotation projection stay pure and
   deterministic** over their inputs. The borrowed content arrives as extra
   optional argument(s) defaulting to empty, the same pattern as
   `projectNodes`' `borrowedNodes` arg — every current call site and unit
   fixture is unaffected.
6. **A borrowed edge renders through the existing `StatementEdge`** (test id
   `graph-edge-label-<id>`) and **a borrowed annotation through the existing
   `AnnotationBadge` / `AnnotationHostEdge`** (test ids `annotation-badge-<id>`,
   `annotation-host-edge-<id>`) — no special-case floating renderer. Reuse the
   existing polymorphic-endpoint resolution (`selectors.ts:734-766`) and the
   existing "skip edge whose endpoint is not renderable" guard
   (`:750-753`); a borrowed edge whose endpoint is neither a native node nor
   present in the borrowed-node map does **not** render.
7. **Role / kind / content follow the global row** (whatever
   `loadBorrowedEntities` resolved): edge role from `BorrowedEdge.role`,
   annotation kind/content from `BorrowedAnnotation`. The destination does not
   replay the source's facet/classification commits, so render the resolved
   values and **pin the observed value with a test** rather than asserting a
   re-derived one (mirrors node task D5).
8. **No source-visibility re-check at render time** — inclusion is a durable
   grant (server D3); the client renders any borrowed entity the server
   hydrated for it.

## Acceptance criteria

Per **ADR 0022** (no throwaway verifications — every empirical check ships as
a committed test):

1. **Wire schema (Vitest, shared-types).** The `event-applied` payload sidecar
   is generalized from `borrowedNode?` to an optional **closure** field (e.g.
   `borrowedEntities?: { nodes?: …[]; edges?: …[]; annotations?: …[] }`)
   carrying the minimal fields each client renderer needs (`StatementNode`:
   `{ wording, kind }`; `StatementEdge`: `{ id, role, source*Id, target*Id }`;
   annotation: `{ id, kind, content, targetNodeId, targetEdgeId }`). Vitest
   asserts: a frame without the field still parses; a node-only closure
   round-trips; an edge-with-endpoints closure round-trips; an annotation
   closure round-trips. The node task's `entity-included{node}` content now
   travels under `borrowedEntities.nodes` (see D1 on migrating the field).
2. **Server hydration (Vitest, server pkg).** `buildEventAppliedFrame`, for an
   `entity-included` event whose `entity_id` is **borrowed** and
   `entity_kind ∈ {edge, annotation}`, attaches the entity **and the borrowed
   members of its FK closure** resolved from the `BorrowedEntities` argument
   (the edge + its borrowed endpoint nodes; the annotation + its borrowed
   target + that target's transitive borrowed members). Vitest: a native
   `entity-included` (id has a local `*-created`) gets **no** sidecar; a
   borrowed edge gets a closure carrying the edge and its borrowed endpoints;
   a borrowed annotation gets the annotation and its borrowed target; a
   non-`entity-included` frame is untouched; node hydration (criterion 1 of
   the node task) still works under the generalized field.
3. **Client carry (Vitest, shell pkg).** The store records the closure into
   per-session, per-kind maps keyed by `entity_id` (generalizing
   `borrowedNodeContent`). Vitest: a frame with an edge/annotation closure
   populates the edge/annotation (and any endpoint-node) maps; a frame without
   leaves them untouched; the raw `Event` is still stored verbatim in
   `session.events`; the node path still populates the node map.
4. **Edge projector (Vitest, moderator pkg).** `selectEdgesForSession` gains an
   optional borrowed-edge argument and an `entity-included{edge}` arm: with the
   id present in the borrowed-edge map **and** both endpoints resolvable (native
   node or present in the borrowed-node map) it emits a `StatementEdge` (role
   from the sidecar, polymorphic endpoints resolved via the existing helper);
   with the map empty it emits nothing for that event (back-compat); with an
   unresolvable endpoint it emits nothing (Constraint 6); native `edge-created`
   rendering is unchanged. `GraphCanvasPane` threads the store's borrowed-edge
   map into the call site (`:1404-1441`).
5. **Annotation projector (Vitest, moderator pkg).** `projectModeratorAnnotations`
   / `projectAnnotations` gains an `entity-included{annotation}` arm: with the
   id present in the borrowed-annotation map and its target resolvable, the
   annotation renders on its target (badge via `AnnotationBadge`, and host
   pseudo-edge via `AnnotationHostEdge` when promoted); empty map → nothing;
   native `annotation-created` rendering unchanged.
6. **Cucumber + pglite (system seam, ADR 0022).** A scenario crossing the WS
   protocol boundary: a destination session citing a foreign public **edge**
   (and, in a second scenario or a combined one, an **annotation**), when
   caught up via the **slice** path, emits an `event-applied` frame for the
   `entity-included` event whose payload carries the hydrated closure (edge +
   endpoint nodes; annotation + target). This pins the wire-observable behavior
   the backend/WS test policy requires (the way `ws_withdraw_proposal_message`
   pinned its broadcast shape). Add alongside the node borrowed-entity coverage
   in `tests/behavior/backend/ws-catch-up.feature`.
7. **Playwright e2e (repays the edge/annotation canvas debt; in scope and
   reachable).** Extend `tests/e2e/solo-prep-flow.spec.ts` (the spec the node
   task already grew a destination-console section onto, `:407-427`): in the
   source session build two nodes and an **edge** between them (and an
   **annotation** on a node), let materialization (`b2a5fc67`) write the global
   rows, make the source session public, cite the edge and annotation into the
   destination via `POST /api/sessions/:id/include` with `entityKind: 'edge'`
   and `entityKind: 'annotation'` (driving the seam the same way the node case
   drives `entityKind: 'node'`), open the **destination** operate console, and
   assert the cited edge renders (`graph-edge-label-<edgeId>` present, with its
   endpoint `statement-node-<id>` cards) and the cited annotation renders
   (`annotation-badge-<annotationId>`). This is **not** a deferred-e2e case —
   the surface is reachable today: `sp_e2e` built the `/include` endpoint for
   all three kinds, materialization populates the global rows, and the node
   task already opens the destination console. *(If `StatementEdge` lacks a
   stable per-edge `data-testid` for the assertion, `graph-edge-label-<id>`
   (`StatementEdge.tsx:316`) is the existing stable selector to assert on.)*
8. **Gates + ritual** (per [tasks/refinements/README.md](../README.md) and the
   build-before-commit rule): `pnpm run check` and the relevant package builds
   (`pnpm -F @a-conversa/moderator build`,
   `pnpm --filter @a-conversa/server run build`) succeed; `pnpm run test:smoke`
   (Vitest) green with the new cases; `pnpm run test:behavior:smoke` (Cucumber)
   green with the new scenario(s); `make test` (Playwright) green; no
   regression in projection / catch-up / store / edge-selector suites. Closer
   ritual: `complete 100` on the `.tji` task, `## Status` block appended here,
   `tj3 project.tjp 2>&1 | grep -iE "error|fatal"` silent.

## Decisions

- **D1 — Generalize the `event-applied` sidecar from the singular
  `borrowedNode?` field to a `borrowedEntities?` *closure* (per-kind
  nodes/edges/annotations), and migrate the node case under it.** An edge
  citation resolves to the edge **plus its borrowed endpoint nodes**, and an
  annotation to its **target plus transitive members** — a closure, never a
  single entity. Because the wire must carry a *set* of borrowed nodes for the
  endpoints regardless, the singular `borrowedNode` cannot express the
  edge/annotation case, so generalization is forced by the data, not chosen for
  tidiness. Folding the node case into `borrowedEntities.nodes` gives the
  client one delivery mechanism mirroring the server's already-unified
  `BorrowedEntities` shape (loader D1, "generalize, do not fork"). *Rejected —
  keep `borrowedNode?` and add parallel `borrowedEdge?` / `borrowedAnnotation?`
  fields:* you would still need a borrowed-*node* array for the edge's
  endpoints, so `borrowedNode` (singular) becomes redundant and you end up with
  three+ optional fields plus a node array where one closure object suffices;
  it also diverges from the server `BorrowedEntities` shape the helper already
  holds. *Rejected — a separate `entity-included-hydrated` frame kind:* widens
  the closed envelope discriminator and forces a second client reducer for what
  is one optional field on an existing frame (same reasoning the node task used
  to reject it). *Rolling-deploy note:* renaming the brand-new optional field
  means an old in-flight client during a deploy briefly loses borrowed-node
  hydration until it reconnects — acceptable: it affects only citation
  rendering, self-heals on reconnect, and the field shipped within the same
  monorepo two weeks prior. No ADR: this extends the node task's D1 + the
  loader's D1, introducing no new dependency or architectural seam.

- **D2 — Carry the closure in parallel per-session, per-kind maps in the client
  store (generalizing `borrowedNodeContent`), keyed by `entity_id`, and pass
  the relevant map into each projector as a new optional argument.** Keeps the
  canonical `Event` type and `session.events` clean (sequence-dedup invariant
  intact) and matches the established
  `projectNodes(events, …, borrowedNodes?)` shape. *Rejected — attach resolved
  content onto the stored `Event`:* pollutes the shared wire type and breaks
  the "events array holds raw events verbatim" invariant (same as node task
  D2).

- **D3 — Render a borrowed edge through `StatementEdge` via a new
  `entity-included{edge}` arm in `selectEdgesForSession`, reusing the existing
  polymorphic-endpoint resolution and endpoint-skip guard.** The borrowed edge
  is just an edge whose role + endpoint refs come from the sidecar instead of an
  `edge-created` payload; its endpoints render as borrowed nodes (from the node
  map, via `projectNodes`) or as native nodes. *Rejected — a dedicated
  borrowed-edge renderer/component:* duplicates `StatementEdge` and the
  endpoint-resolution logic for no behavioral gain.

- **D4 — Render a borrowed annotation through `AnnotationBadge` /
  `AnnotationHostEdge` via a new `entity-included{annotation}` arm in the
  annotation projection.** A borrowed annotation is a note on a (borrowed or
  native) target; it renders identically to a native annotation once its
  target is present in the closure. *Rejected — skip annotation rendering and
  defer it again:* the loader already resolves borrowed annotations + targets,
  the `/include` endpoint accepts `entityKind: 'annotation'`, and the
  edge/annotation debt is explicitly assigned here — deferring would leave a
  resolved-but-invisible entity and spawn yet another follow-up.

- **D5 — Deliver the FK closure whole in one frame's sidecar; the client does
  no seeding-order logic.** Unlike the server loader, which had to *seed*
  dependencies-first into a mutable projection (loader D2/D3), the client
  receives every borrowed member of the closure in the single citation frame's
  sidecar and populates all per-kind maps atomically. Each projector then reads
  its own kind independently; the edge projector simply skips an edge whose
  endpoint is absent and the annotation projector skips one whose target is
  absent (Constraint 6). This is the client mirror of the loader's invariant —
  the sidecar guarantees closure-completeness so the renderers never see a
  dangling reference. *Rejected — reconstruct the closure client-side by
  reading FK columns:* the client has no global-table access; the server is the
  only place the closure can be resolved, which is exactly why D1 carries it on
  the wire.

- **D6 — Scope to the live-broadcast + catch-up *slice* paths; the
  >500-event snapshot-fallback path stays out of scope (inherited from the
  node task's D3, already parked).** The snapshot path discards the server
  projection for **native** edges/annotations too, so borrowed-entity rendering
  on a >500-event catch-up is one facet of a pre-existing, broader client
  limitation — not introduced or owned here. The question of whether the client
  should ever consume the snapshot projection is parked in
  [tasks/parking-lot.md](../../parking-lot.md) (node task D3); this task assumes
  live-only borrowed-entity projection and does **not** re-open it. *Rejected —
  fix the snapshot path here:* a distinct "client consumes
  `serializeProjection` output" change, unrelated to the cited-edge/annotation
  debt, that would balloon a 1.5d task.

## Open questions

(none — all decided)

## Status

**Done** — 2026-06-16.

- Generalized the `event-applied` WS sidecar from singular `borrowedNode?` to a `borrowedEntities?` closure (`packages/shared-types/src/ws-envelope.ts`, `.test.ts`) carrying nodes/edges/annotations; node case migrated under `borrowedEntities.nodes`.
- `buildEventAppliedFrame` (`apps/server/src/ws/broadcast/event-applied-frame.ts`, `.test.ts`) now walks the cited entity's FK closure and attaches the full `borrowedEntities` payload for `entity-included{edge}` and `entity-included{annotation}` events.
- Client store (`packages/shell/src/ws/store-contract.ts`, `defaultStore.ts`, `.test.ts`, `client.ts`) adds `borrowedEdgeContent`/`borrowedAnnotationContent` per-session maps populated by `applyEvent(event, borrowedEntities?)`.
- `selectEdgesForSession` (`apps/moderator/src/graph/selectors.ts`, `.test.ts`) gained an `entity-included{edge}` arm (with shared `pushEdge` + endpoint-renderability guard); `projectModeratorAnnotations` gained a borrowed-annotation arm.
- `GraphCanvasPane.tsx` (`.test.tsx`) emits borrowed endpoint/target nodes via `emitBorrowedNode` and threads the two new borrowed maps at all three call sites.
- Cucumber scenario "catch-up slice hydrates cited edge and annotation closures" added to `tests/behavior/backend/ws-catch-up.feature` + step file; node assertion migrated to `borrowedEntities.nodes`.
- Playwright `tests/e2e/solo-prep-flow.spec.ts` extended: draws an edge, commits an annotation in the source, cites both into the destination, and asserts `graph-edge-label-<id>`, endpoint `statement-node-<id>`, and `annotation-badge-<id>` render on the destination console.
- Fixer passes resolved a layout-settle timing issue (`waitForBoundingBoxStable` before tidy-up) and a viewport-clip issue (`ensureHandlesInViewport` zoom-out loop after tidy-up), and corrected a solo-session commit-gate bug (`deriveAllAgree` solo corollary + `deriveSessionSolo` threading through `PendingProposalsPane`, `useProposalCommitChord`, `AxiomMarkSubmenu`, `proposalFilter`).
- 305 Vitest cases, 370 Cucumber scenarios / 2746 steps, and the full Playwright e2e all green.
