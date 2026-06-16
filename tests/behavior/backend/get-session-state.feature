Feature: GET /sessions/:id/state — projected state at a log position

  An authenticated user GETs /sessions/:id/state?position=N. The server
  reads the session's event log, replays it to position N, and returns
  the materialized projection as `{ sessionId, sequence, projection }` —
  byte-identical in field names and structure to the WS `snapshot`
  payload, so a consumer can reuse WS-snapshot handling code unchanged.
  Where GET /sessions/:id/events returns the raw event log (the source of
  truth), this endpoint returns the derived view, gated by the same
  visibility predicate the session-metadata and event-log endpoints
  apply. Position is event-sequence space: 0 is the empty baseline; N is
  the state after the event whose sequence === N.

  This feature exercises the endpoint end-to-end against the migrated
  schema in pglite: `sessions`, `session_participants`, and
  `session_events` are real tables; the read runs through the production
  handler — including the real replay primitive — against the same
  DbPool adapter the session-management scenarios use. This is the
  protocol-seam pin required by the backend e2e policy — the endpoint
  crosses the HTTP/replay boundary.

  Refinement: tasks/refinements/backend/get_at_position.md
  ADRs:        docs/adr/0021-event-envelope-discriminated-union-with-zod.md,
               docs/adr/0022-no-throwaway-verifications.md,
               docs/adr/0023-web-framework-fastify.md

  Background:
    Given the replay server is built with the pglite-backed pool
    And a user with oauth_subject "authelia:alice" exists with screen_name "alice"
    And I have a valid session cookie for that user

  Scenario: A visible session returns its full-log projection at the head position
    Given a public session with topic "Public debate" exists for that user at "2026-05-09T10:00:00.000Z"
    And the most recently created session has a projectable event log
    When I GET the state at position 3 for the most recently created session
    Then the response status is 200
    And the response body's sequence is 3
    And the response body's projection.lastAppliedSequence is 3
    And the response body's projection.nodes array has 1 entry

  Scenario: A visible session returns the empty baseline projection at position 0
    Given a public session with topic "Public debate" exists for that user at "2026-05-09T10:00:00.000Z"
    And the most recently created session has a projectable event log
    When I GET the state at position 0 for the most recently created session
    Then the response status is 200
    And the response body's sequence is 0
    And the response body's projection.lastAppliedSequence is 0
    And the response body's projection.nodes array has 0 entries

  Scenario: A private session is NOT visible to a non-participant (404)
    Given a user with oauth_subject "authelia:ben" exists with screen_name "ben"
    And a private session with topic "Alice's private" exists for user "alice"
    And the most recently created session has a projectable event log
    When I GET the state at position 0 for the most recently created session as user "ben"
    Then the response status is 404
    And the response body's error.code is "not-found"

  Scenario: A position above the log's head sequence returns 400 (out of range)
    Given a public session with topic "Public debate" exists for that user at "2026-05-09T10:00:00.000Z"
    And the most recently created session has a projectable event log
    When I GET the state at position 99 for the most recently created session
    Then the response status is 400
    And the response body's error.code is "validation-failed"

  # Cross-session cited-node rendering loader: the destination log carries
  # an `entity-included(node)` for a node created in another session (no
  # in-log `node-created`). The read-side loader resolves the borrowed
  # node from the global `nodes` table and seeds it at the citation point,
  # so the projection renders it instead of throwing a ReplayError.
  # Refinement: xsession_inclusion_render_loader (acceptance criterion 5).
  Scenario: A destination session that cited a foreign node renders the borrowed node
    Given a source session minted a public node, and a destination session cited it
    When I GET the state at position 2 for the most recently created session
    Then the response status is 200
    And the response body's sequence is 2
    And the response body's projection.lastAppliedSequence is 2
    And the response body's projection.nodes array has 1 entry
    And the response body's projection.nodes[0].wording is "A claim minted in the source session."

  # Cross-session cited-edge rendering loader: the destination log carries
  # an `entity-included(edge)` for an edge created in another session (no
  # in-log `edge-created`). The read-side loader resolves the borrowed
  # edge from the global `edges` table AND walks its transitive closure —
  # both endpoint nodes — seeding the whole closure dependencies-first at
  # the citation point, so the projection renders the connected edge
  # instead of throwing a ReplayError.
  # Refinement: xsession_inclusion_edge_annotation_render_loader (criterion 6).
  Scenario: A destination session that cited a foreign edge renders the borrowed edge and its endpoint nodes
    Given a source session minted a public edge between two nodes, and a destination session cited the edge
    When I GET the state at position 2 for the most recently created session
    Then the response status is 200
    And the response body's sequence is 2
    And the response body's projection.lastAppliedSequence is 2
    And the response body's projection.nodes array has 2 entries
    And the response body's projection.edges array has 1 entry
    And the response body's projection.edges[0] connects the two borrowed nodes

  # Cross-session cited-annotation rendering loader: the destination log
  # carries an `entity-included(annotation)` for an annotation created in
  # another session (no in-log `annotation-created`). The loader resolves
  # the borrowed annotation from the global `annotations` table AND its
  # target node, seeding both at the citation point.
  # Refinement: xsession_inclusion_edge_annotation_render_loader (criterion 6).
  Scenario: A destination session that cited a foreign annotation renders the borrowed annotation and its target
    Given a source session minted a public annotation on a node, and a destination session cited the annotation
    When I GET the state at position 2 for the most recently created session
    Then the response status is 200
    And the response body's sequence is 2
    And the response body's projection.lastAppliedSequence is 2
    And the response body's projection.nodes array has 1 entry
    And the response body's projection.annotations array has 1 entry
    And the response body's projection.annotations[0].content is "A note minted in the source session."
