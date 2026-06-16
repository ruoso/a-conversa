// Unit suite for `loadBorrowedNodes` (`borrowed-nodes.ts`) against a
// real migrated schema in pglite. Verifies the cross-session
// cited-node loader's DB step: it resolves a borrowed node's content
// from the global `nodes` table, runs no query when nothing is
// borrowed, and omits an unresolvable id (so the projection fold's
// `ReplayError` fires loudly rather than dropping the citation).
//
// Refinement: tasks/refinements/backend/xsession_inclusion_render_loader.md
// ADRs:        docs/adr/0021-event-envelope-discriminated-union-with-zod.md,
//              docs/adr/0022-no-throwaway-verifications.md

import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

import type { Event } from '@a-conversa/shared-types';

import { loadBorrowedNodes } from './borrowed-nodes.js';
import type { SessionEventReadExecutor } from './read.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = resolve(HERE, '..', '..', 'migrations');

const SESSION_ID = '11111111-1111-4111-8111-111111111111';
const NATIVE_NODE_ID = '66666666-6666-4666-8666-666666666666';
const BORROWED_NODE_ID = '77777777-7777-4777-8777-777777777777';
const MISSING_NODE_ID = '88888888-8888-4888-8888-888888888888';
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

/** Seed a user and return its id (the `nodes.created_by` FK target). */
async function seedUser(db: PGlite): Promise<string> {
  const res = await db.query<{ id: string }>(
    `INSERT INTO users (oauth_subject, screen_name) VALUES ($1, $2) RETURNING id`,
    ['authelia:source', 'source-user'],
  );
  return res.rows[0]!.id;
}

function evId(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

function entityIncluded(sequence: number, entityId: string): Event {
  return {
    id: evId(sequence),
    sessionId: SESSION_ID,
    sequence,
    kind: 'entity-included',
    actor: null,
    payload: {
      entity_kind: 'node',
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

describe('loadBorrowedNodes', () => {
  it('resolves a borrowed node from the global nodes table by id', async () => {
    const db = new PGlite();
    try {
      await applyMigrations(db);
      const userId = await seedUser(db);
      await db.query(
        `INSERT INTO nodes (id, wording, created_by, created_at) VALUES ($1, $2, $3, $4)`,
        [BORROWED_NODE_ID, 'A claim from the source session.', userId, T0],
      );

      const events: Event[] = [entityIncluded(1, BORROWED_NODE_ID)];
      const resolved = await loadBorrowedNodes(asExecutor(db), events);

      expect(resolved.size).toBe(1);
      const node = resolved.get(BORROWED_NODE_ID);
      expect(node).toEqual({
        id: BORROWED_NODE_ID,
        wording: 'A claim from the source session.',
        createdBy: userId,
        createdAt: T0,
      });
    } finally {
      await db.close();
    }
  }, 30_000);

  it('returns an empty map and runs no query when nothing is borrowed', async () => {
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
      entityIncluded(2, NATIVE_NODE_ID),
    ];
    const resolved = await loadBorrowedNodes(spyExecutor, events);
    expect(resolved.size).toBe(0);
    expect(queried, 'no SELECT should run when no node is borrowed').toBe(false);
  });

  it('omits an unresolvable borrowed id so the projection fold can surface it', async () => {
    const db = new PGlite();
    try {
      await applyMigrations(db);
      // No `nodes` row for MISSING_NODE_ID — a should-never-happen.
      const events: Event[] = [entityIncluded(1, MISSING_NODE_ID)];
      const resolved = await loadBorrowedNodes(asExecutor(db), events);
      expect(resolved.has(MISSING_NODE_ID)).toBe(false);
      expect(resolved.size).toBe(0);
    } finally {
      await db.close();
    }
  }, 30_000);
});
