import { afterEach, expect, test, vi } from 'vitest';
import { handleError } from '../src/hooks.server.ts';
import { log } from '../src/lib/server/log.ts';
import { AI_KEYS } from '../tools/fake-ai/server.ts';

afterEach(() => void vi.restoreAllMocks());

const capture = (level: 'info' | 'error') => vi.spyOn(console, level).mockImplementation(() => {});

test('the log hides secrets at any depth', () => {
  const spy = capture('info');
  log('info', 'login', {
    token: 's1',
    nested: [{ code: 's2', deeper: { Cookie: 's3', authorization: 's4', client_secret: 's5', state: 's6' } }],
    refresh_token: { value: 's7' },
    dbPassword: 's8',
    sessionId: 's9',
    databaseUrl: 's0',
    youtube: { key: 's1', apiKey: 's2', YOUTUBE_API_KEY: 's3', 'x-goog-api-key': 's4' },
    character: 'Mira',
  });
  const line = spy.mock.calls[0]![0] as string;
  expect(line).not.toMatch(/s\d"/);
  expect(line).not.toContain('\n');
  const entry = JSON.parse(line);
  expect(entry).toMatchObject({ level: 'info', event: 'login', token: '[hidden]', character: 'Mira' });
  expect(entry.nested[0].deeper.state).toBe('[hidden]');
  expect(entry.time).toBeTruthy();
});

test('a question, an answer and a key of the AI are hidden, also inside of a text', () => {
  const spy = capture('info');
  log('info', 'advisor', { question: 's1', answer: { text: 's2' }, ownKey: 's3', aiKey: 's4', reason: 'invalid x-api-key: sk-ant-api03-s5_x-y was refused', error: new Error('sk-ant-s6') });
  log('info', 'advisor', { input: 11, cacheWrite: 12, cacheRead: 13, output: 14 });
  const line = spy.mock.calls[0]![0] as string;
  expect(line).not.toMatch(/s\d[_"]/);
  expect(JSON.parse(line).reason).toBe('invalid x-api-key: [hidden] was refused');
  expect(JSON.parse(spy.mock.calls[1]![0] as string)).toMatchObject({ input: 11, cacheWrite: 12, cacheRead: 13, output: 14 });
});

test('a key of any provider is hidden inside of a text', () => {
  const spy = capture('info');
  for (const key of Object.values(AI_KEYS)) {
    log('info', 'advisor', { reason: `Incorrect API key provided: ${key}.` });
    const line = spy.mock.calls.at(-1)![0] as string;
    expect(line).toContain('[hidden]');
    expect(line).not.toContain(key.slice(-8));
  }
  log('info', 'words', { reason: 'task-sk-1 and eur_x stay' });
  expect(spy.mock.calls.at(-1)![0]).toContain('task-sk-1 and eur_x stay');
});

test('logging never throws', () => {
  const spy = capture('info');
  const loop: Record<string, unknown> = {};
  loop.self = loop;
  log('info', 'loop', { id: 'error-1', loop });
  expect(JSON.parse(spy.mock.calls[0]![0] as string)).toMatchObject({ event: 'loop', id: 'error-1' });
});

test('an unexpected error shows the user only a number', async () => {
  const spy = capture('error');
  const result = await handleError({
    kind: 'unknown',
    error: new Error('database password is hunter2'),
    event: { route: { id: '/x' }, request: new Request('http://localhost/x') } as never,
  });
  const id = /Nummer ([0-9a-f-]{36})/.exec(result!.message!)![1]!;
  expect(result!.message).not.toContain('hunter2');
  const entry = JSON.parse(spy.mock.calls[0]![0] as string);
  expect(entry).toMatchObject({ id, route: '/x', error: { message: 'database password is hunter2' } });
});
