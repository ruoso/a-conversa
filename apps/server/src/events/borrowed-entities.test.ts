// Unit suite for `loadBorrowedEntities` (`borrowed-entities.ts`) against
// a real migrated schema in pglite. Verifies the cross-session
// cited-entity loader's DB step: it resolves a borrowed node/edge/
// annotation's content from the global `nodes` / `edges` / `annotations`
// tables, walks the transitive closure of an edge's endpoints and an
// annotation's target to a fixpoint, runs no query when nothing is
// borrowed, and omits an unresolvable directly-cited id (so the
// projection fold's `ReplayError` fires loudly rather than dropping the
// citation).
//
// Refinement: tasks/refinements/backend/xsession_inclusion_edge_annotation_render_loader.md
// ADRs:        docs/adr/0021-event-envelope-discriminated-union-with-zod.md,
//              docs/adr/0022-no-throwaway-verifications.md

import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

import type { Event } from '@a-conversa/shared-types';

import { loadBorrowedEntities } from './borrowed-entities.js';
import type { SessionEventReadExecutor } from './read.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = resolve(HERE, '..', '..', 'migrations');

const SESSION_ID = '11111111-1111-4111-8111-111111111111';
const NATIVE_NODE_ID = '66666666-6666-4666-8666-666666666666';
const BORROWED_NODE_ID = '77777777-7777-4777-8777-777777777777';
const BORROWED_NODE_ID_2 = '88888888-8888-4888-8888-888888888888';
const MISSING_NODE_ID = '99999999-9999-4999-8999-999999999999';
const BORROWED_EDGE_ID = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const BORROWED_ANNOTATION_ID = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';
const T0 = '2026-05-10T12:00:00.000Z';
const T1 = '2026-05-10T12:00:01.000Z';

async function applyMigrations(db: PGlite): Promise<void> {
  const entries = await readdir(MIGRATIONS_DIR, { withFileTypes: true });
  const sqlFiles = entries
    .filter((e) => e.isFile() && e.name.endsWith('.sql'))
    .map((e) => e.name)
    .sort();
  for (const filename of sqlFiles) {
    const sql = await readFile(join(MIGRATIONS_DIR, filename), 'utf8');
    await db.exec(sql);
  }
}

function asExecutor(db: PGlite): SessionEventReadExecutor {
  return {
    async query<TRow extends Record<string, unknown>>(
      text: string,
      params?: ReadonlyArray<unknown>,
    ): Promise<{ rows: TRow[] }> {
      const result = await db.query<TRow>(text, params as unknown[] | undefined);
      return { rows: result.rows };
    },
  };
}

/** Seed a user and return its id (the `created_by` FK target). */
async function seedUser(db: PGlite): Promise<string> {
  const res = await db.query<{ id: string }>(
    `INSERT INTO users (oauth_subject, screen_name) VALUES ($1, $2) RETURNING id`,
    ['authelia:source', 'source-user'],
  );
  return res.rows[0]!.id;
}

async function seedNode(db: PGlite, id: string, wording: string, createdBy: string): Promise<void> {
  await db.query(
    `INSERT INTO nodes (id, wording, created_by, created_at) VALUES ($1, $2, $3, $4)`,
    [id, wording, createdBy, T0],
  );
}

function evId(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

function entityIncluded(sequence: number, entityKind: string, entityId: string): Event {
  return {
    id: evId(sequence),
    sessionId: SESSION_ID,
    sequence,
    kind: 'entity-included',
    actor: null,
    payload: {
      entity_kind: entityKind as 'node' | 'edge' | 'annotation',
      entity_id: entityId,
      included_by: '00000000-0000-4000-8000-00000000aaaa',
      included_at: T1,
    },
    createdAt: T1,
  };
}

function nodeCreated(sequence: number, nodeId: string, createdBy: string): Event {
  return {
    id: evId(sequence),
    sessionId: SESSION_ID,
    sequence,
    kind: 'node-created',
    actor: createdBy,
    payload: {
      node_id: nodeId,
      wording: 'native',
      created_by: createdBy,
      created_at: T0,
    },
    createdAt: T0,
  };
}

describe('loadBorrowedEntities', () => {
  it('resolves a borrowed node from the global nodes table by id', async () => {
    const db = new PGlite();
    try {
      await applyMigrations(db);
      const userId = await seedUser(db);
      await seedNode(db, BORROWED_NODE_ID, 'A claim from the source session.', userId);

      const events: Event[] = [entityIncluded(1, 'node', BORROWED_NODE_ID)];
      const resolved = await loadBorrowedEntities(asExecutor(db), events);

      expect(resolved.nodes.size).toBe(1);
      expect(resolved.edges.size).toBe(0);
      expect(resolved.annotations.size).toBe(0);
      expect(resolved.nodes.get(BORROWED_NODE_ID)).toEqual({
        id: BORROWED_NODE_ID,
        wording: 'A claim from the source session.',
        createdBy: userId,
        createdAt: T0,
      });
    } finally {
      await db.close();
    }
  }, 30_000);

  it('resolves a borrowed edge and walks its transitive closure (both endpoint nodes)', async () => {
    const db = new PGlite();
    try {
      await applyMigrations(db);
      const userId = await seedUser(db);
      await seedNode(db, BORROWED_NODE_ID, 'Source claim', userId);
      await seedNode(db, BORROWED_NODE_ID_2, 'Target claim', userId);
      await db.query(
        `INSERT INTO edges (id, role, source_node_id, target_node_id, created_by, created_at)
         VALUES ($1, 'supports', $2, $3, $4, $5)`,
        [BORROWED_EDGE_ID, BORROWED_NODE_ID, BORROWED_NODE_ID_2, userId, T0],
      );

      const events: Event[] = [entityIncluded(1, 'edge', BORROWED_EDGE_ID)];
      const resolved = await loadBorrowedEntities(asExecutor(db), events);

      // The cited edge plus both endpoint nodes (discovered via FK walk).
      expect(resolved.edges.size).toBe(1);
      expect(resolved.nodes.size).toBe(2);
      const edge = resolved.edges.get(BORROWED_EDGE_ID);
      expect(edge?.role).toBe('supports');
      expect(edge?.sourceNodeId).toBe(BORROWED_NODE_ID);
      expect(edge?.targetNodeId).toBe(BORROWED_NODE_ID_2);
      expect(edge?.sourceAnnotationId).toBeNull();
      expect(edge?.targetAnnotationId).toBeNull();
      expect(resolved.nodes.get(BORROWED_NODE_ID)?.wording).toBe('Source claim');
      expect(resolved.nodes.get(BORROWED_NODE_ID_2)?.wording).toBe('Target claim');
    } finally {
      await db.close();
    }
  }, 30_000);

  it('resolves a borrowed annotation whose target is an edge — the target edge and its endpoints', async () => {
    const db = new PGlite();
    try {
      await applyMigrations(db);
      const userId = await seedUser(db);
      await seedNode(db, BORROWED_NODE_ID, 'Source claim', userId);
      await seedNode(db, BORROWED_NODE_ID_2, 'Target claim', userId);
      await db.query(
        `INSERT INTO edges (id, role, source_node_id, target_node_id, created_by, created_at)
         VALUES ($1, 'supports', $2, $3, $4, $5)`,
        [BORROWED_EDGE_ID, BORROWED_NODE_ID, BORROWED_NODE_ID_2, userId, T0],
      );
      await db.query(
        `INSERT INTO annotations (id, kind, content, target_edge_id, created_by, created_at)
         VALUES ($1, 'note', $2, $3, $4, $5)`,
        [BORROWED_ANNOTATION_ID, 'A note on the edge.', BORROWED_EDGE_ID, userId, T0],
      );

      const events: Event[] = [entityIncluded(1, 'annotation', BORROWED_ANNOTATION_ID)];
      const resolved = await loadBorrowedEntities(asExecutor(db), events);

      // The cited annotation, its target edge, and the edge's two
      // endpoint nodes — the whole transitive closure.
      expect(resolved.annotations.size).toBe(1);
      expect(resolved.edges.size).toBe(1);
      expect(resolved.nodes.size).toBe(2);
      const annotation = resolved.annotations.get(BORROWED_ANNOTATION_ID);
      expect(annotation?.content).toBe('A note on the edge.');
      expect(annotation?.targetEdgeId).toBe(BORROWED_EDGE_ID);
      expect(annotation?.targetNodeId).toBeNull();
      expect(resolved.edges.get(BORROWED_EDGE_ID)?.targetNodeId).toBe(BORROWED_NODE_ID_2);
    } finally {
      await db.close();
    }
  }, 30_000);

  it('returns an empty closure and runs no query when nothing is borrowed', async () => {
    let queried = false;
    const spyExecutor: SessionEventReadExecutor = {
      query() {
        queried = true;
        return Promise.resolve({ rows: [] });
      },
    };
    // A native log (node created and included in-log) borrows nothing.
    const userId = '00000000-0000-4000-8000-00000000bbbb';
    const events: Event[] = [
      nodeCreated(1, NATIVE_NODE_ID, userId),
      entityIncluded(2, 'node', NATIVE_NODE_ID),
    ];
    const resolved = await loadBorrowedEntities(spyExecutor, events);
    expect(resolved.nodes.size).toBe(0);
    expect(resolved.edges.size).toBe(0);
    expect(resolved.annotations.size).toBe(0);
    expect(queried, 'no SELECT should run when nothing is borrowed').toBe(false);
  });

  it('omits an unresolvable directly-cited id so the projection fold can surface it', async () => {
    const db = new PGlite();
    try {
      await applyMigrations(db);
      // No `nodes` row for MISSING_NODE_ID — a should-never-happen.
      const events: Event[] = [entityIncluded(1, 'node', MISSING_NODE_ID)];
      const resolved = await loadBorrowedEntities(asExecutor(db), events);
      expect(resolved.nodes.has(MISSING_NODE_ID)).toBe(false);
      expect(resolved.nodes.size).toBe(0);
    } finally {
      await db.close();
    }
  }, 30_000);
});
