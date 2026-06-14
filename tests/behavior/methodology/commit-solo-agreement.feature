Feature: methodology engine — solo (party-of-one) agreement satisfied-by-construction
  # Per ADR 0049 / `sp_agreement_satisfied`: in a solo session
  # (`session-created` carried `solo: true`) the lone host/moderator's
  # action alone drives a facet to `agreed` and lets the commit land —
  # there is no debater whose vote the unanimity gate could wait on, so
  # the empty non-moderator set is vacuously satisfied. The Vitest tests
  # at apps/server/src/methodology/handlers/commit.test.ts and
  # apps/server/src/projection/facet-status.test.ts cover the rule set in
  # isolation; this feature covers the integration path: events are
  # round-tripped through pglite's `session_events`, replayed through
  # `projectFromLog` (so the projection carries the captured `solo`
  # flag), and the resulting projection is the one `validateAction` and
  # `deriveFacetStatus` operate against.
  #
  # The bend is flag-gated, not empty-set-inferred: a non-solo session
  # with no debaters still rejects — the safety pin below proves it.
  #
  # Refinement: tasks/refinements/solo_prep/sp_agreement_satisfied.md

  Scenario: solo facet-keyed auto-commit — the lone moderator commits a classify-node with no debater votes
    # A solo session with only the moderator joined; a node-created and a
    # pending classify-node proposal. With no non-moderator participants
    # the facet's derived status reads `agreed` (read-side bend) and the
    # moderator's commit lands (write-side bend); after replay the facet
    # status is `committed`.
    Given a solo session with only the moderator and a pending classify-node proposal
    Then the classification facet's derived status is "agreed"
    When the moderator constructs a facet-keyed commit action against the classification facet
    And the methodology engine validates the commit action against the projected session
    Then the validation result is Valid
    When the resulting commit event is appended to the solo session log and the projection is replayed
    Then the classification facet's derived status is "committed"

  Scenario: solo structural auto-commit — the lone moderator commits a decompose with no debater votes
    # Same session shape: a structural proposal (decompose) commits from
    # the moderator alone — the structural unanimity arm is vacuously
    # satisfied for solo, so no `unanimous-agree-required` rejection.
    Given a solo session with only the moderator and a pending decompose proposal
    When the moderator constructs a proposal-keyed commit action against the decompose proposal
    And the methodology engine validates the commit action against the projected session
    Then the validation result is Valid

  Scenario: non-solo zero-debater rejection — the safety pin proving the bend is flag-gated
    # A non-solo session (`solo: false`) with only the moderator joined:
    # the same classify-node commit is rejected with
    # `unanimous-agree-required`. The vacuum-rejection stays a real
    # safety signal for a degenerate live session — the solo bend keys
    # off the `solo` flag, never off "the non-moderator set happens to be
    # empty".
    Given a non-solo session with only the moderator and a pending classify-node proposal
    When the moderator constructs a facet-keyed commit action against the classification facet
    And the methodology engine validates the commit action against the projected session
    Then the validation result is Rejected with reason "unanimous-agree-required"
