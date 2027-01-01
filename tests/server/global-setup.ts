import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { TestProject } from 'vitest/node';
import { connect } from '../../src/lib/server/db.ts';
import { migrate } from '../../src/lib/server/migrate.ts';
import { giveRights } from '../../src/lib/server/rights.ts';
import { localPostgres } from '../../tools/postgres.ts';
import { APP_ROLE, freePort } from './harness.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

/** Starts one PostgreSQL and builds the app once, so server tests never run against a missing or stale build. */
export default async function setup(project: TestProject) {
  const [database, build] = await Promise.allSettled([startDatabase(), buildApp()]);
  if (database.status === 'rejected') throw database.reason;
  if (build.status === 'rejected') {
    await database.value.stop();
    throw build.reason;
  }
  project.provide('databaseUrl', database.value.url);
  return database.value.stop;
}

export async function buildApp(): Promise<void> {
  // Vitest sets NODE_ENV=test, which would produce a development build.
  await promisify(execFile)(process.execPath, ['-e', "import('./tools/start.ts').then(({ buildApp }) => buildApp()).then(() => process.exit())"], {
    env: { ...process.env, NODE_ENV: 'production' },
    maxBuffer: 10 * 1024 * 1024,
  });
}

export async function startDatabase(): Promise<{ url: string; stop(): Promise<void> }> {
  const databaseDir = await mkdtemp(join(tmpdir(), 'fitsune-pg-'));
  const password = randomBytes(24).toString('hex');
  const port = await freePort();
  const server = localPostgres({ databaseDir, user: 'postgres', password, port, persistent: false });
  const { stop } = server;
  await server.start();
  try {
    const url = `postgres://postgres:${password}@127.0.0.1:${port}/postgres`;
    const admin = connect(url);
    await admin`create database fitsune_template`;
    await admin.end();
    const template = connect(url.replace(/postgres$/, 'fitsune_template'));
    try {
      await migrate(template);
      await giveRights(template, APP_ROLE, password);
    } finally {
      await template.end();
    }
    return { url, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
