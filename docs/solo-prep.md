# Solo Prep

> Status: **Shipped** under milestone **M13** (`m_solo_prep`). The two
> semantic bends — agreement satisfied-by-construction for a party of one
> and the operator holding the position — are recorded in
> [ADR 0049](adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md).
> The design narrative below is preserved as the record of intent; it
> matched what shipped (see [Tracking](#tracking)). The implementation-shape
> choices that were open during design are now closed under
> [Open questions](#open-questions).

Solo Prep is a debate session with no other participants: one person
maps **their own side** of a topic — building, classifying, and
stress-testing their argument graph alone, as preparation before a live
debate (or simply as a way to think a position through). It is the first
realization of the "map your own worldview" idea once parked as
out-of-scope for v1 in [DESIGN.md](../DESIGN.md) and
[architecture.md](architecture.md#scope-v1), now shipped as a session mode.

The design intent is to add this mode while **reusing the existing
session machinery wholesale**. A Solo Prep session is, mechanically, a
normal session with a single participant. Almost nothing is
special-cased; what little changes follows directly from there being only
one person in the room.

## What stays the same

A Solo Prep session is a regular event-sourced session
([architecture.md](architecture.md#sessions-and-the-global-graph)) and
inherits the platform's behavior unchanged:

- **The graph and the global entities.** Nodes and edges are the same
  global M-N entities; classification, substance, and axiom facets are
  session-scoped exactly as in a normal session.
- **The moderator console (`/m`).** The solo user works in the existing
  moderator surface — it already carries every graph operation (capture,
  classify, decompose, mark axioms, run diagnostics), and the discovery
  dispatch already routes a host/moderator there
  ([architecture.md](architecture.md#frontend-surfaces)). No new surface;
  see [moderator-ui.md](moderator-ui.md).
- **Discovery and privacy.** A prep session is **private by default and
  sharable** — the same posture as any session. The owner may flip it
  public, at which point it appears on the public list once started,
  subject to the same lobby-secrecy gate.
- **Cross-session citation.** A *public* prep session's nodes are citable
  into new sessions exactly like any public session's nodes
  ([architecture.md](architecture.md#cross-session-reference-permissions)).
  Citation binds no one — a referenced node **starts fresh** in the new
  session (participants re-engage with classification, substance, axioms),
  so citing prep work does not smuggle prep stances into a real debate.
  (This is distinct from *promotion*, which is out of scope — see below.)
- **Audience and replay.** A prep session is a real event log, so it has
  the same audience (`/a`) and replay surfaces as any session. They are
  mainly meaningful once a prep session is shared, but the machinery is
  not removed for solo.
- **Lifecycle.** A prep session moves through lobby → live → ended and is
  restartable, on the same `started_at` / `ended_at` markers and the same
  end/restart transitions
  ([architecture.md](architecture.md#session-lifecycle-markers)).
- **Diagnostics.** The full diagnostic surface stays on. Internal
  contradictions and axiom-marking are exactly as meaningful solo as in a
  debate. **Category-mismatch** diagnostics, which by definition compare
  two debaters classifying the same content differently, simply never
  fire when there is one perspective — they idle rather than being
  special-cased away.

## What changes

Two departures, both consequences of a single participant.

### A single participant, seated as host/moderator

A Solo Prep session has exactly **one participant**, recorded as the
host/moderator — there is no debater seat. This extends the existing
`host == moderator` conflation ([architecture.md](architecture.md#identity-and-auth),
v1 role conflation) by one more step: in solo the same person is also the
sole **position-holder**.

So solo mode collapses the operator/debater *capability* split that the
live format keeps separate. The lone user performs both:

- **operator acts** — capture, classify, draw edges, decompose,
  interpretive split; and
- **acts normally reserved to a debater** — **axiom-marking** ("nothing
  could change my mind") and **substance stances**.

Letting the operator mark axioms is deliberate, not an oversight:
surfacing your own bedrock axioms is the whole point of worldview
mapping. The neutral-moderator-doesn't-hold-positions rule is a live-debate
constraint that has no party to protect when there is one person.

### Agreement is trivially satisfied for a party of one

The foundational rule of the format is that
[**all participants must agree on every change before it lands**](methodology.md#agreement-rule).
With one participant, that rule is **already satisfied**: every facet's
agreement needs only the sole participant's stance, which is present the
moment they act. So the rule is not removed or overridden — it is the
invariant *evaluated for a party of one*, and it always passes.

In the UI this shows as **visible-but-pre-satisfied**: the per-facet vote
indicators and the commit gate still render on `/m`, but they are
trivially green and never block. The net behavior is auto-commit,
presented as "already agreed" rather than as "no voting." (Exact control
treatment is a prototyping detail; the principle is what's fixed.)

### Entry point: a flag on session creation

A Solo Prep session is started by a **"Just me — solo prep" checkbox on the
existing New Session form** — the same creation endpoint, with a boolean
`solo` flag on the session row (immutable after creation; carried in the
`session-created` event payload as well as the row). No dedicated route and
no separate creation flow. My Sessions badges solo rows with a **"Solo
prep"** badge so they read clearly in the list. The flag is what drives the
visible-but-pre-satisfied agreement treatment and the operator-holds-position
capability on `/m`.

## Out of scope for the first cut

- **Rehearsing both sides / steelmanning the opponent.** The solo user
  maps a single perspective. Puppeting a second debater seat to argue
  against yourself is a distinct, richer mode and is deferred. (The
  single-seat model leaves room to add a debater-B seat later without a
  data migration.)
- **Promotion into a live debate.** A prep session is not converted into
  a multi-participant live debate in v1 — there is no "open this prep up
  to real debaters" path. Note this is *promotion*, not *citation*:
  citing a public prep session's nodes into a separate new debate is
  allowed (above), because the cited nodes start fresh and bind no one.
- **AI-assisted or canned opponents.** No generated counter-arguments;
  consistent with the platform-wide "manual classification only" stance.

## Tracking

Solo Prep shipped as **its own WBS milestone** — **M13** (`m_solo_prep`),
registered in [`tasks/99-milestones.tji`](../tasks/99-milestones.tji) with
refinement docs under `tasks/refinements/solo_prep/` — and a **dedicated
ADR**,
[ADR 0049](adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md).
The ADR records the genuine semantic decision this mode makes: that the
agreement rule is satisfied-by-construction for a party of one
(auto-commit), and that solo collapses the operator/debater capability
split so the lone participant may mark axioms and hold substance stances.
That is exactly the kind of single, consequential choice the ADR
convention exists to capture
([docs/adr/README.md](adr/README.md)) — unlike the restart endpoint,
which declined a new ADR precisely because it bent no invariant.

## Open questions

All closed — recorded here as the resolution of the implementation-shape
choices that were open during design.

- **The `solo` flag's concrete shape** — *resolved* as a **boolean `solo`
  column** on `sessions`, not a `mode` enum. The column is immutable after
  creation, carried in the `session-created` event payload as well as the
  row, and exposed on `SessionResponse` / `MySessionResponse` but
  deliberately **not** on `PublicSessionResponse`. The creation control is a
  **"Just me — solo prep"** checkbox (description: "Map one side of a topic
  on your own — there's no second participant, and your decisions commit as
  you make them."), and My Sessions rows carry a **"Solo prep"** badge —
  both localized for en-US / pt-BR / es-419. (The single-seat boolean still
  leaves room to add a future both-sides mode without a data migration —
  see [ADR 0049](adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md).)
- **Whether the audience/replay surfaces need any "solo" labeling** —
  *resolved* for v1 as **no labeling**: a shared solo session replays and is
  watched through the existing `/a` and replay surfaces with no cosmetic
  "solo" marker. Whether a viewer of a shared prep session should see a label
  so they read it as one-person worldview mapping rather than a two-sided
  debate is a human product-design judgment, **parked as a future product
  decision** — not a WBS task (it has no agent-implementable target). See
  [ADR 0049](adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md)
  Consequences.
- **Milestone and ADR numbers** — *assigned*: milestone **M13**
  (`m_solo_prep`) and
  [ADR 0049](adr/0049-solo-prep-party-of-one-agreement-and-operator-position.md).
