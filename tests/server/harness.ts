import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

export type App = {
  url: string;
  stdout(): string;
  stderr(): string;
  stop(): Promise<void>;
  /** A new browser: no cookies yet, and an address of its own unless one is given. */
  client(address?: string): Client;
  /** A browser logged in as this character. The app needs a database and a fake EVE. */
  loginAs(characterId: number): Promise<Client>;
};
export type Client = {
  cookies: Map<string, string>;
  /** Like a browser: sends and keeps cookies, names the origin of a change. Redirects are returned, not followed. */
  fetch(path: string, init?: RequestInit): Promise<Response>;
  /** Starts a login, picks the character at EVE and gives the callback address, which is not opened yet. */
  callbackFor(characterId: number): Promise<string>;
};

/** The login of the running app, as on a server. It has the password of the owner here. */
export const APP_ROLE = 'fitsune_app';
/** The same database with the login of the app. */
export const asApp = (url: string) => url.replace('//postgres:', `//${APP_ROLE}:`);

export const ADDRESS_HEADER = 'x-test-address';

type Env = Record<string, string | undefined>;

/** Runs build/ as its own process with test settings. `env` overrides them, undefined removes one. */
export async function startApp(env: Env = {}, nextPort = freePort): Promise<App> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await startOn(await nextPort(), env);
    } catch (error) {
      // Somebody took the free port before the app could.
      if (attempt === 5 || !String(error).includes('EADDRINUSE')) throw error;
    }
  }
}

async function startOn(port: number, env: Env): Promise<App> {
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['build'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      ORIGIN: url,
      DATABASE_URL: 'postgres://127.0.0.1:1/test',
      EVE_CLIENT_ID: 'test-client',
      EVE_CLIENT_SECRET: 'test-client-secret-0001',
      ESI_CONTACT: 'test@fitsune.invalid',
      TOKEN_KEYS: `k1:${Buffer.alloc(32, 1).toString('base64')}`,
      // The adapter takes the client address from here, so that tests do not share one login limit.
      ADDRESS_HEADER,
      EVE_SSO_URL: undefined,
      EVE_ESI_URL: undefined,
      // No test ever reaches the real AI, whatever is set on this computer.
      ANTHROPIC_API_KEY: undefined,
      AI_API_KEY: undefined,
      AI_MONTHLY_USD: undefined,
      AI_MODEL: undefined,
      AI_URL: 'http://127.0.0.1:1',
      ...env,
      ...(env.DATABASE_URL && { DATABASE_URL: asApp(env.DATABASE_URL) }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let [stdout, stderr] = ['', ''];
  child.stdout.on('data', (chunk) => (stdout += chunk));
  child.stderr.on('data', (chunk) => (stderr += chunk));
  // Not exit: the output may still be on its way then.
  const exited = once(child, 'close');
  const stop = async () => {
    child.kill();
    await exited;
  };
  for (const deadline = Date.now() + 15_000; Date.now() < deadline; await sleep(50)) {
    if (child.exitCode !== null) {
      await exited;
      throw new Error(`The app did not start: ${stderr}`);
    }
    // Without this line another process may be the one that answers on the port.
    if (stdout.includes('Listening on') && (await fetch(`${url}/health`).catch(() => null))) {
      const client = (address?: string) => createClient(url, address);
      return {
        url,
        stdout: () => stdout,
        stderr: () => stderr,
        stop,
        client,
        async loginAs(characterId) {
          const browser = client();
          const { status } = await browser.fetch(await browser.callbackFor(characterId));
          if (status !== 303 || !browser.cookies.has('__Host-session')) throw new Error(`The login failed with ${status}`);
          return browser;
        },
      };
    }
  }
  await stop();
  throw new Error(`The app did not answer in time: ${stderr}`);
}

/** Presses the button of a character on the login page of the fake EVE. Gives the callback address. */
export async function answerEve(loginPage: string, characterId: number): Promise<string> {
  const response = await fetch(loginPage, {
    method: 'POST',
    body: new URLSearchParams({ character: String(characterId) }),
    redirect: 'manual',
  });
  return response.headers.get('location')!;
}

function createClient(url: string, address = Array.from({ length: 4 }, () => randomInt(1, 224)).join('.')): Client {
  const cookies = new Map<string, string>();
  const client: Client = {
    cookies,
    async fetch(path, init = {}) {
      const headers = new Headers({ accept: 'text/html', 'accept-language': 'de', [ADDRESS_HEADER]: address });
      if (cookies.size > 0) headers.set('cookie', [...cookies].map(([name, value]) => `${name}=${value}`).join('; '));
      if (init.method && init.method !== 'GET') headers.set('origin', url);
      new Headers(init.headers).forEach((value, name) => headers.set(name, value));
      const response = await fetch(new URL(path, url), { redirect: 'manual', ...init, headers });
      for (const cookie of response.headers.getSetCookie()) {
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)!;
        if (/; Max-Age=0(;|$)/.test(cookie)) cookies.delete(name!);
        else cookies.set(name!, value!);
      }
      return response;
    },
    async callbackFor(characterId) {
      const response = await client.fetch('/auth/login', { method: 'POST' });
      if (response.status !== 303) throw new Error(`The login did not start: ${response.status}`);
      return answerEve(response.headers.get('location')!, characterId);
    },
  };
  return client;
}

export async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}
