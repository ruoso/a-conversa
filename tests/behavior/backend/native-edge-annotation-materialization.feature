Feature: Source-side materialization of natively-created edges and annotations

  Natively-created edges and annotations must land in the relational
  index tables the cross-session reference machinery reads directly —
  `edges` / `session_edges` and `annotations` / `session_annotations` —
  so that a second session can cite them. Before this, `materializeEntityRow`
  handled only `node-created` / `entity-included{node}`, so every
  propose/commit-created edge and annotation was invisible to
  `canReferenceEdge` / `canReferenceAnnotation`, and a `/include` of one
  403'd with `entity-not-referenceable`.

  These scenarios cross the protocol/replay boundary against the migrated
  pglite schema:

    - A `capture-node` propose carrying a connecting edge flows through
      the real WS propose handler, landing `edges` + `session_edges`.
    - An `annotate` commit flows through the real WS commit handler (now
      wired to `materializeEntityRow`); the engine emits the paired
      `entity-included{annotation}`, landing `annotations` +
      `session_annotations`.
    - A second session cites both via the real `POST /sessions/:id/include`.
    - Re-applying the same materialization events is idempotent.

  Refinement:
  tasks/refinements/backend/xsession_native_edge_annotation_materialization.md
  ADRs:        docs/adr/0022-no-throwaway-verifications.md,
               docs/adr/0027-entity-and-facet-layers-strict-separation.md,
               docs/adr/0046-interpretive-split-edge-inheritance-commit-time-carry.md

  Background:
    Given a ws-auth-gated server is built against the pglite-backed pool
    And the sessions server is built with the pglite-backed pool
    And a user with oauth_subject "authelia:alice-ws" exists with screen_name "alice-ws"
    And the cucumber world has a valid session cookie for that user

  Scenario: A natively proposed connecting edge is materialized and becomes citable cross-session
    Given a propose-ready session with a materialized node for "alice-ws" exists with id "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01" and node id "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1"
    When an authenticated WebSocket client connects to "/api/ws"
    And the client sends a subscribe envelope for session "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01"
    And the client captures node "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaac1" connected by edge "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaae1" to node "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1" in session "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01" at expectedSequence 3
    Then the edges table has 1 row for edge "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaae1"
    And the session_edges table has 1 row for session "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01" and edge "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaae1"
    When "alice-ws" creates a public destination session named "Edge destination"
    And "alice-ws" includes the edge "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaae1" into the destination session
    Then the include response status is 200
    And the edge "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaae1" is a member of the destination session

  Scenario: A natively committed annotation is materialized and becomes citable cross-session
    Given a commit-ready annotate session for "alice-ws" exists with id "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01" and node id "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1" and pending proposal id "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbc1" with all participants agreeing
    When an authenticated WebSocket client connects to "/api/ws"
    And the client sends a subscribe envelope for session "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01"
    And the client commits proposal "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbc1" in session "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01" at expectedSequence 9
    Then the annotations table has 1 row targeting node "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1"
    And the session_annotations table has 1 row for session "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01"
    And I remember the annotation on node "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1"
    When "alice-ws" creates a public destination session named "Annotation destination"
    And "alice-ws" includes the remembered annotation into the destination session
    Then the include response status is 200
    And the remembered annotation is a member of the destination session

  Scenario: Re-applying the same edge materialization events is idempotent
    Given global nodes "cccccccc-cccc-4ccc-8ccc-ccccccccca01" and "cccccccc-cccc-4ccc-8ccc-ccccccccca02" and session "cccccccc-cccc-4ccc-8ccc-ccccccccc501" hosted by "alice-ws" exist
    When edge "cccccccc-cccc-4ccc-8ccc-ccccccccce01" from "cccccccc-cccc-4ccc-8ccc-ccccccccca01" to "cccccccc-cccc-4ccc-8ccc-ccccccccca02" created by "alice-ws" is materialized twice in session "cccccccc-cccc-4ccc-8ccc-ccccccccc501"
    Then the edges table has 1 row for edge "cccccccc-cccc-4ccc-8ccc-ccccccccce01"
    And the session_edges table has 1 row for session "cccccccc-cccc-4ccc-8ccc-ccccccccc501" and edge "cccccccc-cccc-4ccc-8ccc-ccccccccce01"
