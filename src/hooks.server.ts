import { randomUUID } from 'node:crypto';
import { subscribe } from 'node:diagnostics_channel';
import type { ServerResponse } from 'node:http';
import { text } from '@sveltejs/kit';
import type { Handle, HandleServerError, ServerInit } from '@sveltejs/kit/hooks';
import { onlyListed } from './lib/server/access.ts';
import { checkOwner } from './lib/server/advisor/shares.ts';
import { COOKIE_OPTIONS, readSession, SESSION_COOKIE } from './lib/server/auth/sessions.ts';
import { watchErrors } from './lib/server/alert.ts';
import { CHOICE_OPTIONS, pathOf, THEME_COOKIE, THEME_PARAM, themeInLink, themeOf } from './lib/server/choices.ts';
import { getConfig, isLocal } from './lib/server/config.ts';
import { asChange, closeDb, getDb, isLockTimeout } from './lib/server/db.ts';
import { texts } from './lib/i18n.ts';
import { inLanguage, LANGUAGE_COOKIE } from './lib/server/language.ts';
import { networkOf } from './lib/server/limits.ts';
import { errorCode, log } from './lib/server/log.ts';
import { NewerDatabase, refuseNewer } from './lib/server/migrate.ts';
import { placesEach } from './lib/server/places.ts';

const TEXTS = texts({
  de: {
    title: 'Fitsune: die Werkstatt für EVE-Online-Fittings',
    about: 'Fits bauen und mit deinen Skills durchrechnen, echte Fits finden, günstig einkaufen und Doktrinen mit Corp, Allianz und Freunden teilen.',
    strange: 'Diese Anfrage kam nicht von Fitsune.',
    busy: 'Das ging gerade nicht. Versuche es gleich noch einmal.',
    down: 'Fitsune ist gerade nicht erreichbar. Versuche es gleich noch einmal.',
    unknown: 'Seite nicht gefunden',
    broken: (id: string) => `Interner Fehler (Nummer ${id})`,
  },
  en: {
    title: 'Fitsune: the workshop for EVE Online fittings',
    about: 'Build fits and calculate them with your own skills, find fits that were really flown, buy them cheaply and share doctrines with corporation, alliance and friends.',
    strange: 'This request did not come from Fitsune.',
    busy: 'That did not work just now. Try again in a moment.',
    down: 'Fitsune cannot be reached right now. Try again in a moment.',
    unknown: 'Page not found',
    broken: (id) => `Internal error (number ${id})`,
  },
});

const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];
// For answers that are no page of SvelteKit, such as files and src/error.html. Pages get theirs from vite.config.ts.
const BARE_POLICY = "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' https://login.eveonline.com";

/** For every answer of this server, also for files and redirects that never reach the hook below. */
const HEADERS = {
  'strict-transport-security': 'max-age=31536000',
  'referrer-policy': 'same-origin',
  'x-content-type-options': 'nosniff',
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  // The hook replaces it.
  'content-security-policy': BARE_POLICY,
};

// Public game data: the answer is the same for everybody and browsers keep it, so no session is read for it.
const PUBLIC_ROUTE = '/daten/[version]/[file]';

/**
 * Open to everybody also when only listed players may in: the start page, the login, what the law asks for and the files of
 * the app. Every other route is closed then without a session, a new one too.
 */
const OPEN_ROUTES = ['/', '/auth/login', '/auth/callback', '/auth/logout', '/auth/abgelehnt', '/health', PUBLIC_ROUTE, '/datenschutz', '/ueber', '/sprache', '/design'];

// These wait for no lock.
const WITHOUT_LOCKS = ['/sync', '/preise', '/auth/login', '/sprache', '/design'];
/**
 * Two changes of one visitor at once, because each can wait for a lock with a connection in the hand. 27 more wait, less
 * long than PostgreSQL waits for a lock, see db.ts.
 */
const inTurn = placesEach(2, { maxWaiting: 27, waitMs: 4000 });

// Runs before the server listens, so a bad setting stops the start and not the first request.
export const init: ServerInit = () => {
  const { origin, operator } = getConfig();
  if (!isLocal(origin) && !(operator.name && operator.contact)) {
    log('warn', 'OPERATOR_NAME and OPERATOR_CONTACT are missing: /datenschutz does not say who runs this public Fitsune');
  }
  watchErrors();
  // The last request is answered by then.
  process.once('sveltekit:shutdown', () => void closeDb());
  // The start does not wait for the database.
  void refuseNewer(getDb()).catch((error: unknown) => {
    if (!(error instanceof NewerDatabase)) return;
    console.error(error.message);
    process.exit(1);
  });
  void checkOwner(getDb()).catch((error: unknown) => log('warn', 'owner not checked', { reason: errorCode(error) }));
  // The adapter sends files itself and has no place for headers. Node tells of each request before anybody answers it.
  subscribe('http.server.request.start', (message) => {
    const { response } = message as { response: ServerResponse };
    for (const [name, value] of Object.entries(HEADERS)) response.setHeader(name, value);
  });
};

export const handle: Handle = (input) =>
  inLanguage(input.event.cookies.get(LANGUAGE_COOKIE), input.event.request.headers.get('accept-language'), (lang) => {
    // What src/app.html leaves open.
    const head: Record<string, string> = { lang, theme: themeOf(input.event.cookies.get(THEME_COOKIE)), origin: getConfig().origin.origin, title: TEXTS.title, about: TEXTS.about };
    return answer({ ...input, resolve: (event) => input.resolve(event, { transformPageChunk: ({ html }) => html.replace(/%fitsune\.(\w+)%/g, (whole, key: string) => head[key] ?? whole) }) });
  });

const answer: Handle = async ({ event, resolve }) => {
  const { origin, sso } = getConfig();
  const { request, cookies, locals } = event;
  locals.session = null;
  let response: Response;
  const theme = event.isDataRequest || request.method !== 'GET' ? undefined : themeInLink(event.url);
  if (theme) {
    // Keeps what the link asks for, and goes on without it: the address may be passed on or be kept for after the login.
    const to = new URL(event.url);
    to.searchParams.delete(THEME_PARAM);
    response = new Response(null, { status: 303, headers: { location: pathOf(to), 'set-cookie': cookies.serialize(THEME_COOKIE, theme, CHOICE_OPTIONS) } });
    // SvelteKit checks only the content types of forms.
  } else if (!SAFE_METHODS.includes(request.method) && request.headers.get('origin') !== origin.origin) {
    response = text(TEXTS.strange, { status: 403 });
  } else {
    try {
      const token = event.route.id === PUBLIC_ROUTE ? undefined : cookies.get(SESSION_COOKIE);
      if (token) locals.session = await readSession(getDb(), token);
      const { id } = event.route;
      const changes = !SAFE_METHODS.includes(request.method);
      const locks = id === '/auth/callback' || (changes && !WITHOUT_LOCKS.includes(id ?? ''));
      // The session can end while a change waits for its turn or runs, for example when the account is deleted. Then it
      // does nothing more or fails on what is gone, and the answer is the one for a missing session.
      const sessionEnded = async () => changes && token && locals.session && !(await readSession(getDb(), token));
      let ended = false;
      const run = async () => ((ended = Boolean(await sessionEnded())) ? new Response() : asChange(async () => resolve(event)));
      const closed = !locals.session && !OPEN_ROUTES.includes(id ?? '') && (await onlyListed(getDb()));
      response = closed
        ? new Response(null, { status: 303, headers: { location: '/' } })
        : locks
        ? ((await inTurn(locals.session?.accountId ?? networkOf(event.getClientAddress()), run, request.signal)) ??
          text(TEXTS.busy, { status: 503 }))
        : await resolve(event);
      if (ended || (response.status >= 400 && (await sessionEnded()))) {
        locals.session = null;
        const gone = cookies.serialize(SESSION_COOKIE, '', { ...COOKIE_OPTIONS, maxAge: 0 });
        response = new Response(null, { status: 303, headers: { location: '/', 'set-cookie': gone } });
      }
    } catch (error) {
      // An error that leaves this hook would be answered without the headers below.
      log('error', 'request failed', { method: request.method, route: event.route.id, error });
      response = text(TEXTS.down, { status: 503 });
    }
  }
  const { headers } = response;

  // Also a page without a session: brought back from the cache after a login it would take the account for logged out.
  const isPage = headers.get('content-type')?.startsWith('text/html') && !headers.has('cache-control');
  if (locals.session || headers.has('set-cookie') || isPage) headers.set('Cache-Control', 'private, no-store');

  // The policy is fixed at build time. Browsers also check the redirect after a form, so a fake SSO is added here.
  const csp = headers.get('content-security-policy') ?? BARE_POLICY;
  const local = sso.base.protocol === 'http:' ? ` ${sso.base.origin}` : '';
  headers.set('content-security-policy', csp.replace("form-action 'self'", `form-action 'self'${local}`));
  return response;
};

export const handleError: HandleServerError = ({ kind, error, event }) => {
  // Unknown addresses and actions. Messages of our own pass as they are.
  if (kind === 'framework' && error.status === 404) return { message: TEXTS.unknown };
  if (kind !== 'unknown') return;
  if (isLockTimeout(error)) {
    log('warn', 'lock not free in time', { method: event.request.method, route: event.route.id });
    return { status: 503, message: TEXTS.busy };
  }
  const id = randomUUID();
  // The route and not the URL: a URL can carry a login code.
  log('error', 'request failed', { id, method: event.request.method, route: event.route.id, error });
  return { message: TEXTS.broken(id) };
};
