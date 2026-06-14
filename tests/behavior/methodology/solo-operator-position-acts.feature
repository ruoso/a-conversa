Feature: methodology engine — the solo operator holds the position (axiom-mark + substance)
  # Per ADR 0049 decision (2) / `sp_operator_position_acts`: in a solo
  # session (`session-created` carried `solo: true`) the lone
  # host/moderator is the sole position-holder, so the operator/debater
  # capability split collapses — the moderator may both perform the
  # operator acts AND the two acts the methodology treats as a debater's:
  # declaring a personal axiom-mark and holding a substance stance. The
  # neutral-moderator invariant still holds for real debates: a non-solo
  # moderator's axiom-mark is rejected with the solo-gated reason
  # `moderator-cannot-hold-position`, while a debater's is unaffected.
  #
  # The Vitest tests at
  # apps/server/src/methodology/handlers/proposeAxiomMark.test.ts cover
  # the propose-side rule in isolation. This feature covers the
  # engine/replay seam: events are round-tripped through pglite's
  # `session_events`, replayed through `projectFromLog` (so the
  # projection carries the captured `solo` flag), `validateAction` runs
  # against the resulting projection, and the emitted events are appended
  # + re-projected so the committed attribution (axiom-mark keyed by the
  # moderator; substance facet value) is asserted on the read side.
  #
  # Substance is NOT solo-gated — moderators legitimately propose
  # substance candidates in real debates; the solo difference (those
  # candidates auto-agree) is delivered by `sp_agreement_satisfied`. This
  # feature pins the solo passing path only.
  #
  # Refinement: tasks/refinements/solo_prep/sp_operator_position_acts.md

  Scenario: solo operator axiom-marks self — committed projection records the mark keyed by the moderator
    Given a solo session with a lone moderator and a visible node for solo-operator-position tests
    When the moderator constructs a propose-axiom-mark action on their own behalf against the visible node
    And the methodology engine validates the propose action against the projected session
    Then the validation result is Valid
    When the resulting axiom-mark proposal is committed and the solo projection is replayed
    Then the committed projection records an axiom-mark on the node keyed by the moderator

  Scenario: solo operator holds substance — the moderator's set-node-substance commits and the facet derives the proposed value
    Given a solo session with a lone moderator and a node whose classification facet is committed
    When the moderator constructs a set-node-substance propose action with value "agreed"
    And the methodology engine validates the propose action against the projected session
    Then the validation result is Valid
    When the resulting set-node-substance proposal is committed and the solo projection is replayed
    Then the node's substance facet derives status "committed" with value "agreed"

  Scenario: guard — a non-solo moderator may not axiom-mark, but a debater on the same node may
    Given a non-solo session with a moderator, two debaters, and a visible node for solo-operator-position tests
    When the moderator constructs a propose-axiom-mark action on their own behalf against the visible node
    And the methodology engine validates the propose action against the projected session
    Then the validation result is Rejected with reason "moderator-cannot-hold-position"
    When a debater constructs a propose-axiom-mark action on their own behalf against the same node
    And the methodology engine validates the propose action against the projected session
    Then the validation result is Valid
