import { locale, tag, texts } from '../i18n.ts';
import { iskShort, number, percent } from '../bench/format.ts';
import type { Damage } from '../sim/stats.ts';
import { TIERS, type Activity } from './activity.ts';
import type { LibraryState, Period, Work } from './days.ts';
import { inUnits, RANGES, sortBy, type Column, type Filter, type Ranged, type Refused, type Sort } from './filter.ts';
import type { Rats } from './rats.ts';

const TIER_NAMES = Object.entries(TIERS).map(([name, tier]) => `T${tier} (${name})`);
/** Days are written like 2026-12-24. */
export const shownDay = (day: string) => (locale() === 'de' ? day.split('-').reverse().join('.') : new Date(day).toLocaleDateString(tag(), { dateStyle: 'medium', timeZone: 'UTC' }));
/** Without the year. */
const shortDay = (day: string) => (locale() === 'de' ? shownDay(day).slice(0, -4) : new Date(day).toLocaleDateString(tag(), { day: 'numeric', month: 'short', timeZone: 'UTC' }));
const SPANS = texts({
  de: { minutes: (count: number) => `etwa ${count} ${count === 1 ? 'Minute' : 'Minuten'}`, hours: (count: number) => `etwa ${count} ${count === 1 ? 'Stunde' : 'Stunden'}` },
  en: { minutes: (count) => `about ${count} ${count === 1 ? 'minute' : 'minutes'}`, hours: (count) => `about ${count} ${count === 1 ? 'hour' : 'hours'}` },
});
const about = (minutes: number) => (minutes < 60 ? SPANS.minutes(minutes) : SPANS.hours(Math.round(minutes / 60)));

export const LIBRARY_TEXTS = texts({
  de: {
    title: 'Bibliothek',
    notSetUp: 'Die Bibliothek ist nicht eingerichtet: es fehlt ZKILL_CONTACT.',
    why: 'Ihre Fits kommen aus dem Archiv von zKillboard, und das will wissen, wie es den Betreiber erreicht. Diese Angabe trägt er in die Datei .env ein. Bis dahin fragt Fitsune nirgends nach Fits.',
    nothingNew: 'Es kommt nichts Neues dazu: es fehlt ZKILL_CONTACT. Fitsune fragt nirgends nach Fits.',
    onlyVideos: 'Die Fits hier stammen bisher nur aus Videos.',
    empty: 'Noch ist kein Tag geladen.',
    period: {
      name: 'Zeitraum',
      names: { 1: '24 Stunden', 7: '7 Tage', 30: '30 Tage' } satisfies Record<Period, string>,
      /** The days that are shown. */
      shown: (since: string, newest: string) => (since === newest ? shownDay(since) : `${shortDay(since)} bis ${shownDay(newest)}`),
      missing: ({ missing, last }: Pick<LibraryState, 'missing' | 'last'>, period: Period) =>
        period === 1 ? `Der ${shownDay(last)} fehlt noch.` : `${missing} von ${period} Tagen ${missing === 1 ? 'fehlt' : 'fehlen'}.`,
      absent: (days: string[]) => `zKillboard hat keine Verluste vom ${days.map((day) => shortDay(day)).join(', ')}`,
      signIn: 'Angemeldet kannst du sie laden.',
    },
    work: {
      load: 'Fehlende Tage laden',
      stop: 'Anhalten',
      keep: 'Laufend aktuell halten',
      apply: 'Übernehmen',
      noWorker: 'Es lädt nichts: Der Worker läuft nicht. Starte ihn in einem zweiten Fenster mit „npm run worker“.',
      done: (done: number, all: number) => `${done} von ${all} ${all === 1 ? 'Tag' : 'Tagen'} geladen`,
      /** While a worker is there. */
      now: ({ reading, left, minutes, waits }: NonNullable<Work['loading']>, last: string): string => {
        if (waits?.why === 'paused') return `zKillboard möchte eine Pause. Weiter in ${about(waits.minutes)}.`;
        if (waits?.why === 'unreachable') return `zKillboard antwortet gerade nicht. Nächster Versuch in ${about(waits.minutes)}.`;
        if (waits?.why === 'failed') return `Der Rest ließ sich nicht lesen. Nächster Versuch in ${about(waits.minutes)}.`;
        if (waits?.why === 'later') return `zKillboard hat den ${shownDay(last)} noch nicht fertig. Fitsune fragt jede Stunde nach.`;
        if (reading === null) return 'Gleich geht es los.';
        return left === 1 ? `Der ${shownDay(reading)} lädt, fertig in ${about(minutes)}.` : `Gerade lädt der ${shownDay(reading)}. Alles fertig in ${about(minutes)}.`;
      },
    },
    filters: 'Sortieren und filtern',
    /** On the button at the head of a column. */
    filterOf: (column: string, isOn: boolean) => `${column} filtern${isOn ? ', aktiv' : ''}`,
    fields: {
      period: 'Zeitraum',
      ship: 'Schiff', group: 'Schiffsklasse', activity: 'Einsatz', region: 'Region', faction: 'Rattenfraktion', tier: 'Abyss-Stufe', tank: 'Tank',
      dps: 'DPS von', dpsMax: 'DPS bis', ehp: 'EHP von', ehpMax: 'EHP bis', repair: 'Reparatur von (EHP/s)', repairMax: 'Reparatur bis (EHP/s)', speed: 'Tempo von (m/s)', speedMax: 'Tempo bis (m/s)',
      priceMin: 'Preis von (Mio. ISK)', price: 'Preis bis (Mio. ISK)', seen: 'Verluste von', seenMax: 'Verluste bis', cap: 'Capacitor',
      fly: 'Kann ich fliegen', hull: 'Rumpf habe ich', owned: 'Alles habe ich', fitted: 'Verbautes zählt mit', sort: 'Sortiert nach',
    } satisfies Record<keyof Filter, string>,
    any: 'alle',
    anyOf: { group: 'alle Klassen', region: 'alle Regionen', faction: 'alle Rattenfraktionen', tier: 'alle Abyss-Stufen' } as Partial<Record<keyof Filter, string>>,
    unknownId: (id: string | number) => `unbekannt (Nr. ${id})`,
    badNumber: (withThousands: boolean) => `Das kann Fitsune nicht lesen. Schreib eine Zahl ab 0, zum Beispiel 1.500${withThousands ? ' oder 40k' : ''}.`,
    notSearched: 'Nicht gesucht: eine Zahl in den Filtern ist nicht lesbar.',
    activities: { abyss: 'Abyss', npc: 'gegen NPCs', pvp: 'gegen Spieler', other: 'unbekannt' } satisfies Record<Activity, string>,
    tanks: { shield: 'Schild', armor: 'Panzer', hull: 'Hülle' },
    tiers: TIER_NAMES,
    sorts: { ship: 'Schiff', fly: 'Fliegbar', owned: 'Bestand', dps: 'DPS', ehp: 'EHP', repair: 'Reparatur', speed: 'Tempo', cap: 'Capacitor', price: 'Preis', seen: 'Häufigkeit' } satisfies Record<Column, string>,
    capacitors: { stable: 'stabil', empty: 'leert sich' },
    search: 'Suchen',
    all: 'Alle Filter weg',
    found: (total: number, atLeast: boolean, shown: number) =>
      `${atLeast ? 'Über ' : ''}${number(total)} ${total === 1 ? 'Fit' : 'Fits'}${shown < total ? `, hier die ersten ${number(shown)}` : ''}.`,
    basis: 'Werte mit allen Skills auf V, Preise geschätzt.',
    basisFor: (name: string) => `Werte für ${name}, Preise geschätzt.`,
    own: {
      pilot: 'Skills von',
      all5: 'Alles auf V',
      implants: 'Implantate',
      implantOptions: { '': 'eigene Implantate', none: 'ohne Implantate' },
      calculated: (done: number, total: number, atLeast: boolean) => `${number(done)} von ${atLeast ? 'über ' : ''}${number(total)} Treffern gerechnet`,
      /** When there are more hits than those. */
      first: (done: number, total: number, atLeast: boolean, sort: Sort): string => `Gerechnet sind die ersten ${number(done)} von ${atLeast ? 'über ' : ''}${number(total)}, nach ${sort.startsWith('-') ? sortText(sort) : LIBRARY_TEXTS.sorts[sortBy(sort)]}${OF_PILOT.includes(sortBy(sort)) ? ' bei allen Skills auf V' : ''}`,
      /** What only the first ones have been looked at for. */
      onlyThese: (count: number, sort: Sort): string => `Nach „${LIBRARY_TEXTS.sorts[sortBy(sort)]}“ sortiert sind nur die ${number(count)} häufigsten.`,
      atMost: '„bis“ und „leert sich“ gelten auch für die Werte mit allen Skills auf V. Fits, die erst mit deinen Skills dazu passen, fehlen.',
      left: (count: number) => `Davon ${count === 1 ? 'bleibt' : 'bleiben'} ${number(count)}.`,
      narrow: 'Grenze die Suche ein, dann sind alle dabei.',
      none: (name: string) => `Für ${name} bleibt kein Fit übrig.`,
      flyWaits: '„Kann ich fliegen“ wirkt erst, wenn gerechnet ist.',
      flyFails: '„Kann ich fliegen“ wirkt nicht: Die Werte für deinen Piloten lassen sich gerade nicht rechnen.',
      sortWaits: 'Nach „Fliegbar“ ist noch nicht sortiert: Das geht erst, wenn dein Browser gerechnet hat.',
      sortFails: 'Nach „Fliegbar“ ist nicht sortiert: Die Werte für deinen Piloten lassen sich gerade nicht rechnen.',
      flyWithoutSkills: (name: string) => `„Kann ich fliegen“ wirkt nicht, weil für ${name} kein Skillstand da ist.`,
      more: (count: number) => `${number(count)} weitere zeigen`,
      noEngine: 'Bis dahin stehen hier die Werte mit allen Skills auf V.',
      implantsOnly: 'wohl nur mit Implantaten',
      yes: 'ja',
      no: 'nein',
      lacks: (first: string, isSkill: boolean, others: number) => `${isSkill ? 'es fehlt ' : ''}${first}${others > 0 ? ` und noch ${number(others)}` : ''}`,
      waits: 'Werte mit Alles V',
      unreadable: 'nicht gerechnet, Werte mit Alles V',
      /** So many parts of the fit are there. */
      parts: (have: number, of: number) => `${number(have)} von ${number(of)}`,
      rest: (rest: number, atLeast: boolean) => `Teilen, Rest ${rest === 0 && atLeast ? 'ohne bekannten Preis' : `${atLeast ? 'mindestens' : 'etwa'} ${iskShort(rest)} ISK`}`,
      complete: 'Teilen, alles da',
      stock: (age: string) => `Bestand: ${age.replace('Stand ', '')}.`,
      without: (names: string[]) => `Bestand ohne ${names.join(', ')}: nicht freigegeben oder noch nicht geladen.`,
      unknown: (names: string[]) => `Bestand unbekannt, für ${names.join(', ')} nicht freigegeben oder noch nicht geladen.`,
      unfiltered: 'Filtern und Sortieren danach wirkt so lange nicht.',
      assembled: 'Zusammengebaute Schiffe zählen nur mit „Verbautes zählt mit“.',
    },
    /** What one meets there, for a region or a tier. */
    rats: {
      in: (place: string) => `Ratten in ${place}`,
      from: (kills: number) => `aus ${number(kills)} Killmails:`,
      few: 'noch zu wenig Killmails, um etwas zu sagen.',
      /** All kinds of the Abyss together have no faction. */
      who: ({ faction, share }: Rats['profiles'][number]) => (faction === null ? 'Alle zusammen' : `${faction} ${percent(share)}`),
      says: ({ deals, resist }: Rats['profiles'][number]): string => `machen ${shares(deals)}, schieß ${weakest(resist)}.`,
      others: (share: number) => `Andere ${percent(share)}.`,
    },
    none: 'Kein Fit passt zu allen Filtern.',
    without: 'Nimm oben einen Filter weg.',
    /** Behind the name of a filter, only read out. */
    away: ' wegnehmen',
    turned: (columns: Ranged[]): string => `Bei ${columns.map((name) => LIBRARY_TEXTS.sorts[name]).join(' und ')} ist „von“ größer als „bis“.`,
    /** Before links to longer periods. */
    longer: 'Oder such länger zurück:',
    noneInAbyss: 'Im Abyss gibt es keine Regionen und keine Rattenfraktionen, Stufen nur dort.',
    busy: 'Gerade wird viel gesucht. Versuch es gleich noch einmal.',
    slow: 'Diese Suche dauert zu lange. Grenze die Suche ein, zum Beispiel auf ein Schiff.',
    /** With the filter for all parts. */
    slowOwned: (period: Period) => `„Alles habe ich“ dauert bei so vielen Fits zu lange. Wähle ein Schiff oder eine Schiffsklasse${period === 1 ? '' : ', oder einen kürzeren Zeitraum'}.`,
    about: 'Was die Angaben bedeuten',
    explained: [
      'zKillboard gibt nur ganze Tage heraus, von Mitternacht bis Mitternacht in EVE-Zeit. „24 Stunden“ ist deshalb der letzte ganze Tag. Gezählt wird nur, was im Zeitraum verloren ging. Fits aus Videos haben keinen Tag und stehen immer da.',
      'Die Fits stammen von Schiffen, die zerstört wurden. Oft gesehen heißt also: wird viel geflogen. Ob er gut ist, sagt das nicht.',
      '„gegen NPCs“ heißt: Piraten haben mitgeschossen. Oft haben Spieler das Schiff zerstört, während es auf Rattenjagd war.',
      'Suchst du nach Einsatz, Region, Rattenfraktion oder Stufe, zählen nur die Verluste, die dazu passen.',
      'Preise sind geschätzt, aus den Durchschnittspreisen von EVE. Was die Teile an einem Handelsplatz kosten, siehst du in der Werkbank.',
    ],
    explainedOwn: [
      'Gerechnet werden die ersten 500 Treffer, danach stehen sie nach den Werten deines Piloten. Was du für DPS, EHP, Reparatur und Tempo verlangst, muss dein Pilot dann selbst erreichen.',
      'Die Suche filtert zuerst mit den Werten bei allen Skills auf V. Ein Fit, der erst durch deine Implantate über deine Grenze käme, fehlt darum.',
      'Fliegbar heißt: kein Skill fehlt, und CPU, Powergrid und Drohnenplatz reichen mit deinen Skills und Implantaten.',
      'Beim Bestand zählt jeder Fit für sich deinen ganzen Besitz an allen Orten, ohne Blaupausenkopien, eingebaute Rigs, Asset Safety und Dinge im All.',
    ],
    columns: { ship: 'Schiff und Einsatz', fly: 'Fliegbar', owned: 'Bestand', dps: 'DPS', ehp: 'EHP', repair: 'Reparatur', speed: 'Tempo', cap: 'Capacitor', price: 'Preis', seen: 'Verloren' } satisfies Record<Column, string>,
    /** A fit from a video: in the days that are shown nobody has lost it. */
    neverLost: 'nicht im Zeitraum',
    noPrice: 'unbekannt',
    mutated: 'Enthält Abyss-Module, gerechnet mit angenommenen Grundmodulen.',
    needsMore: 'Passt mit allen Skills auf V nicht ganz, wohl nur mit Implantaten.',
    outdated: 'Alter Datenstand, wird neu gerechnet.',
    times: (seen: number) => `${number(seen)}-mal`,
    /** No find is older than 60 days. */
    last: (day: string) => `zuletzt ${shortDay(day)}`,
    killmailOf: (ship: string) => `Neuester Verlust dieses Fits bei zKillboard: ${ship}`,
    /** In the workbench. */
    lost: (lost: Lost): string => lost.seen === 0 ? `${LIBRARY_TEXTS.video.from}.` : `${number(lost.seen)}-mal verloren, zuletzt am ${shownDay(lost.lastSeen)}, ${usedText(lost)}.`,
    /** For screen readers, after the name of a link that leads away. */
    newTab: ', neuer Tab',
    video: { from: 'aus einem YouTube-Video', terms: 'Bedingungen', termsOf: 'Bedingungen von YouTube, neuer Tab', privacy: 'Datenschutz', privacyOf: 'Datenschutz bei Google, neuer Tab' },
    gone: 'Diesen Fit gibt es in der Bibliothek nicht mehr.',
    /** The usual direction first. */
    directions: {
      ship: ['A bis Z', 'Z bis A'], fly: ['fliegbare zuerst', 'nicht fliegbare zuerst'], owned: ['viel zuerst', 'wenig zuerst'],
      dps: ['hoch zuerst', 'niedrig zuerst'], ehp: ['hoch zuerst', 'niedrig zuerst'], repair: ['hoch zuerst', 'niedrig zuerst'], speed: ['schnell zuerst', 'langsam zuerst'],
      cap: ['stabil zuerst', 'nicht stabil zuerst'], price: ['günstig zuerst', 'teuer zuerst'], seen: ['oft zuerst', 'selten zuerst'],
    } as Record<Column, [usual: string, other: string]>,
    /** What is asked for: a choice, and what lies between two amounts. One of them can be empty. */
    is: (field: string, value: string) => `${field} ${value}`,
    limits: (name: string, from: string, to: string, unit: string) => `${name} ${from && to ? `${from} bis ${to}` : from ? `ab ${from}` : `bis ${to}`}${unit}`,
    units: { dps: '', ehp: '', repair: ' EHP/s', speed: ' m/s', price: ' Mio. ISK', seen: '-mal' } satisfies Record<Ranged, string>,
    quoted: (text: string) => `„${text}“`,
    damages: { em: 'EM', thermal: 'Thermisch', kinetic: 'Kinetisch', explosive: 'Explosiv' } satisfies Record<keyof Damage, string>,
    either: (one: string, other: string) => `${one} oder ${other}`,
    used: {
      abyss: (_, tier) => `im Abyss, ${tier ?? 'Stufe unbekannt'}`,
      npc: (region) => `gegen NPCs${region === null ? '' : ` in ${region}`}`,
      pvp: (region) => `gegen Spieler${region === null ? '' : ` in ${region}`}`,
      other: (region) => `Einsatz unbekannt${region === null ? '' : `, in ${region}`}`,
    } as Record<Activity, (region: string | null, tier: string | null) => string>,
    often: (used: string, isMostly: boolean) => `${isMostly ? 'meist' : 'teils'} ${used}`,
  },
  en: {
    title: 'Library',
    notSetUp: 'The library is not set up: ZKILL_CONTACT is missing.',
    why: 'Its fits come from the archive of zKillboard, and zKillboard wants to know how to reach the operator. The operator enters this in the file .env. Until then Fitsune asks nowhere for fits.',
    nothingNew: 'Nothing new is added: ZKILL_CONTACT is missing. Fitsune asks nowhere for fits.',
    onlyVideos: 'So far the fits here come only from videos.',
    empty: 'No day is loaded yet.',
    period: {
      name: 'Period',
      names: { 1: '24 hours', 7: '7 days', 30: '30 days' },
      shown: (since, newest) => (since === newest ? shownDay(since) : `${shortDay(since)} to ${shownDay(newest)}`),
      missing: ({ missing, last }, period) => (period === 1 ? `${shownDay(last)} is still missing.` : `${missing} of ${period} days ${missing === 1 ? 'is' : 'are'} missing.`),
      absent: (days) => `zKillboard has no losses from ${days.map(shortDay).join(', ')}.`,
      signIn: 'You can load them when you are logged in.',
    },
    work: {
      load: 'Load missing days',
      stop: 'Stop',
      keep: 'Keep up to date',
      apply: 'Apply',
      noWorker: 'Nothing is loading: the worker is not running. Start it in a second window with “npm run worker”.',
      done: (done, all) => `${done} of ${all} ${all === 1 ? 'day' : 'days'} loaded`,
      now: ({ reading, left, minutes, waits }, last) => {
        if (waits?.why === 'paused') return `zKillboard wants a break. It goes on in ${about(waits.minutes)}.`;
        if (waits?.why === 'unreachable') return `zKillboard is not answering right now. Next try in ${about(waits.minutes)}.`;
        if (waits?.why === 'failed') return `The rest could not be read. Next try in ${about(waits.minutes)}.`;
        if (waits?.why === 'later') return `zKillboard has not finished ${shownDay(last)} yet. Fitsune asks again every hour.`;
        if (reading === null) return 'It starts in a moment.';
        return left === 1 ? `${shownDay(reading)} is loading, done in ${about(minutes)}.` : `${shownDay(reading)} is loading now. All done in ${about(minutes)}.`;
      },
    },
    filters: 'Sort and filter',
    filterOf: (column, isOn) => `Filter ${column}${isOn ? ', active' : ''}`,
    fields: {
      period: 'Period',
      ship: 'Ship', group: 'Ship class', activity: 'Activity', region: 'Region', faction: 'Rat faction', tier: 'Abyss tier', tank: 'Tank',
      dps: 'DPS from', dpsMax: 'DPS to', ehp: 'EHP from', ehpMax: 'EHP to', repair: 'Repair from (EHP/s)', repairMax: 'Repair to (EHP/s)', speed: 'Speed from (m/s)', speedMax: 'Speed to (m/s)',
      priceMin: 'Price from (M ISK)', price: 'Price to (M ISK)', seen: 'Losses from', seenMax: 'Losses to', cap: 'Capacitor',
      fly: 'I can fly it', hull: 'I have the hull', owned: 'I have everything', fitted: 'Count fitted items', sort: 'Sorted by',
    },
    any: 'all',
    anyOf: { group: 'all classes', region: 'all regions', faction: 'all rat factions', tier: 'all Abyss tiers' },
    unknownId: (id) => `unknown (no. ${id})`,
    badNumber: (withThousands) => `Fitsune cannot read this. Write a number from 0 up, for example 1,500${withThousands ? ' or 40k' : ''}.`,
    notSearched: 'Nothing was searched: a number in the filters cannot be read.',
    activities: { abyss: 'Abyss', npc: 'against NPCs', pvp: 'against players', other: 'unknown' },
    tanks: { shield: 'shield', armor: 'armor', hull: 'hull' },
    tiers: TIER_NAMES,
    sorts: { ship: 'Ship', fly: 'Can be flown', owned: 'Owned', dps: 'DPS', ehp: 'EHP', repair: 'Repair', speed: 'Speed', cap: 'Capacitor', price: 'Price', seen: 'Frequency' },
    capacitors: { stable: 'stable', empty: 'runs dry' },
    search: 'Search',
    all: 'Remove all filters',
    found: (total, atLeast, shown) => `${atLeast ? 'Over ' : ''}${number(total)} ${total === 1 ? 'fit' : 'fits'}${shown < total ? `, here are the first ${number(shown)}` : ''}.`,
    basis: 'Values with all skills at V, prices are estimates.',
    basisFor: (name) => `Values for ${name}, prices are estimates.`,
    own: {
      pilot: 'Skills of',
      all5: 'All skills at V',
      implants: 'Implants',
      implantOptions: { '': 'own implants', none: 'without implants' },
      calculated: (done, total, atLeast) => `${number(done)} of ${atLeast ? 'over ' : ''}${number(total)} hits calculated`,
      first: (done, total, atLeast, sort): string => `Only the first ${number(done)} of ${atLeast ? 'over ' : ''}${number(total)} are calculated, by ${sort.startsWith('-') ? sortText(sort) : LIBRARY_TEXTS.sorts[sortBy(sort)]}${OF_PILOT.includes(sortBy(sort)) ? ' with all skills at V' : ''}`,
      onlyThese: (count, sort): string => `Only the ${number(count)} most frequent ones are sorted by “${LIBRARY_TEXTS.sorts[sortBy(sort)]}”.`,
      atMost: '“to” and “runs dry” also apply to the values with all skills at V. Fits that only match with your skills are missing.',
      left: (count) => `${number(count)} of them ${count === 1 ? 'remains' : 'remain'}.`,
      narrow: 'Narrow the search down to include all of them.',
      none: (name) => `No fit remains for ${name}.`,
      flyWaits: '“I can fly it” only works once everything is calculated.',
      flyFails: '“I can fly it” does not work: the values for your pilot cannot be calculated right now.',
      sortWaits: 'The list is not sorted by “Can be flown” yet: that only works once your browser has done the calculation.',
      sortFails: 'The list is not sorted by “Can be flown”: the values for your pilot cannot be calculated right now.',
      flyWithoutSkills: (name) => `“I can fly it” does not work because there are no skills for ${name}.`,
      more: (count) => `Show ${number(count)} more`,
      noEngine: 'Until then you see the values with all skills at V.',
      implantsOnly: 'probably only with implants',
      yes: 'yes',
      no: 'no',
      lacks: (first, isSkill, others) => `${isSkill ? 'missing: ' : ''}${first}${others > 0 ? ` and ${number(others)} more` : ''}`,
      waits: 'values with all skills at V',
      unreadable: 'not calculated, values with all skills at V',
      parts: (have, of) => `${number(have)} of ${number(of)}`,
      rest: (rest, atLeast) => `parts, the rest ${rest === 0 && atLeast ? 'has no known price' : `costs ${atLeast ? 'at least' : 'about'} ${iskShort(rest)} ISK`}`,
      complete: 'parts, all there',
      stock: (age) => `Assets: ${age.toLowerCase()}.`,
      without: (names) => `Assets without ${names.join(', ')}: no permission, or not loaded yet.`,
      unknown: (names) => `Assets unknown: no permission for ${names.join(', ')}, or not loaded yet.`,
      unfiltered: 'Until then, filtering and sorting by them does nothing.',
      assembled: 'Assembled ships only count with “Count fitted items”.',
    },
    rats: {
      in: (place) => `Rats in ${place}`,
      from: (kills) => `from ${number(kills)} killmails:`,
      few: 'still too few killmails to say anything.',
      who: ({ faction, share }) => (faction === null ? 'All together' : `${faction} ${percent(share)}`),
      says: ({ deals, resist }): string => `deal ${shares(deals)}, shoot ${weakest(resist)}.`,
      others: (share) => `Others ${percent(share)}.`,
    },
    none: 'No fit matches all filters.',
    without: 'Remove a filter above.',
    away: ' remove',
    turned: (columns): string => `“From” is larger than “to” for ${columns.map((name) => LIBRARY_TEXTS.sorts[name]).join(' and ')}.`,
    longer: 'Or search further back:',
    noneInAbyss: 'The Abyss has no regions and no rat factions, and only the Abyss has tiers.',
    busy: 'Many people are searching right now. Try again in a moment.',
    slow: 'This search takes too long. Narrow it down, for example to one ship.',
    slowOwned: (period) => `“I have everything” takes too long with so many fits. Choose a ship or a ship class${period === 1 ? '' : ', or a shorter period'}.`,
    about: 'What this information means',
    explained: [
      'zKillboard only gives out whole days, from midnight to midnight in EVE time. So “24 hours” is the last whole day. Only what was lost in the period is counted. Fits from videos have no day and are always listed.',
      'The fits come from ships that were destroyed. So seen often means: flown a lot. It does not say whether the fit is good.',
      '“against NPCs” means: pirates were among the attackers. Often players destroyed the ship while it was hunting rats.',
      'If you search by activity, region, rat faction or tier, only the losses that match count.',
      'Prices are estimates from the average prices of EVE. The workbench shows what the parts cost at a trading place.',
    ],
    explainedOwn: [
      'The first 500 hits are calculated, then they are listed by the values of your pilot. What you ask for in DPS, EHP, repair and speed is then what your own pilot has to reach.',
      'The search first filters by the values with all skills at V. So a fit that only passes your limit because of your implants is missing.',
      'Can be flown means: no skill is missing, and CPU, powergrid and drone bay are sufficient with your skills and implants.',
      'For Owned, each fit counts all of your assets in all places by itself, without blueprint copies, fitted rigs, Asset Safety and things in space.',
    ],
    columns: { ship: 'Ship and activity', fly: 'Can be flown', owned: 'Owned', dps: 'DPS', ehp: 'EHP', repair: 'Repair', speed: 'Speed', cap: 'Capacitor', price: 'Price', seen: 'Lost' },
    neverLost: 'not in this period',
    noPrice: 'unknown',
    mutated: 'Contains Abyssal modules, calculated with assumed base modules.',
    needsMore: 'Does not quite fit with all skills at V, probably only with implants.',
    outdated: 'Old data, will be calculated again.',
    times: (seen) => (seen === 1 ? 'once' : `${number(seen)} times`),
    last: (day) => `last on ${shortDay(day)}`,
    killmailOf: (ship) => `Latest loss of this fit on zKillboard: ${ship}`,
    lost: (lost): string => (lost.seen === 0 ? `${LIBRARY_TEXTS.video.from}.` : `Lost ${LIBRARY_TEXTS.times(lost.seen)}, last on ${shownDay(lost.lastSeen)}, ${usedText(lost)}.`),
    newTab: ', new tab',
    video: { from: 'from a YouTube video', terms: 'Terms', termsOf: 'Terms of YouTube, new tab', privacy: 'Privacy', privacyOf: 'Privacy at Google, new tab' },
    gone: 'This fit is no longer in the library.',
    directions: {
      ship: ['A to Z', 'Z to A'], fly: ['can be flown first', 'cannot be flown first'], owned: ['most first', 'least first'],
      dps: ['high first', 'low first'], ehp: ['high first', 'low first'], repair: ['high first', 'low first'], speed: ['fast first', 'slow first'],
      cap: ['stable first', 'not stable first'], price: ['cheap first', 'expensive first'], seen: ['often first', 'rarely first'],
    },
    is: (field, value) => `${field}: ${value}`,
    limits: (name, from, to, unit) => `${name} ${from && to ? `${from} to ${to}` : from ? `at least ${from}` : `at most ${to}`}${unit}`,
    units: { dps: '', ehp: '', repair: ' EHP/s', speed: ' m/s', price: 'M ISK', seen: '×' },
    quoted: (text) => `“${text}”`,
    damages: { em: 'EM', thermal: 'Thermal', kinetic: 'Kinetic', explosive: 'Explosive' },
    either: (one, other) => `${one} or ${other}`,
    used: {
      abyss: (_, tier) => `in the Abyss, ${tier ?? 'tier unknown'}`,
      npc: (region) => `against NPCs${region === null ? '' : ` in ${region}`}`,
      pvp: (region) => `against players${region === null ? '' : ` in ${region}`}`,
      other: (region) => `activity unknown${region === null ? '' : `, in ${region}`}`,
    },
    often: (used, isMostly) => `${isMostly ? 'mostly' : 'partly'} ${used}`,
  },
});

export const sortText = (sort: Sort): string => `${LIBRARY_TEXTS.sorts[sortBy(sort)]}, ${LIBRARY_TEXTS.directions[sortBy(sort)][sort.startsWith('-') ? 1 : 0]}`;
/** Another pilot has other values there. */
const OF_PILOT: Column[] = ['dps', 'ehp', 'repair', 'speed', 'cap'];

/** What is asked for, in words, and what has to go from the address to take it away. */
export function activeFilters(filter: Filter, refused: Refused, nameOf: (name: 'ship' | 'group' | 'region' | 'faction', id: number) => string): { names: (keyof Filter)[]; text: string }[] {
  const { fields, activities, tanks, tiers, capacitors, sorts } = LIBRARY_TEXTS;
  const { ship, group, activity, region, faction, tier, tank, cap } = filter;
  const one = (name: keyof Filter, text: string | false | undefined) => (text ? [{ names: [name], text }] : []);
  return [
    // The ship brings its class along.
    ...one('group', ship === undefined && group !== undefined && nameOf('group', group)),
    ...one('ship', ship !== undefined && nameOf('ship', ship)),
    ...one('activity', activity && LIBRARY_TEXTS.is(fields.activity, activities[activity])),
    ...one('region', region !== undefined && nameOf('region', region)),
    ...one('faction', faction !== undefined && nameOf('faction', faction)),
    ...one('tier', tier !== undefined && tiers[tier]),
    ...(['fly', 'hull', 'owned'] as const).flatMap((name) => one(name, filter[name] && fields[name])),
    ...(Object.keys(RANGES) as Ranged[]).flatMap((column) => {
      const [from, to] = RANGES[column].map((name) => {
        const [value, text] = [filter[name], refused[name]];
        return text !== undefined ? LIBRARY_TEXTS.quoted(text) : value === undefined ? '' : inUnits(name, value).toLocaleString(tag());
      }) as [string, string];
      return from || to ? [{ names: [...RANGES[column]], text: LIBRARY_TEXTS.limits(column === 'seen' ? LIBRARY_TEXTS.columns.seen : sorts[column], from, to, LIBRARY_TEXTS.units[column]) }] : [];
    }),
    ...one('tank', tank && LIBRARY_TEXTS.is(fields.tank, tanks[tank])),
    ...one('cap', cap && LIBRARY_TEXTS.is(fields.cap, capacitors[cap])),
  ];
}

const sorted = (damage: Damage, sign: 1 | -1) => (Object.entries(damage) as [keyof Damage, number][]).sort(([, a], [, b]) => sign * (a - b));
/** What is below 5 % is left out. */
const shares = (deals: Damage) => sorted(deals, -1).filter(([, share], i) => i === 0 || share >= 0.05).map(([type, share]) => `${LIBRARY_TEXTS.damages[type]} ${percent(share)}`).join(', ');
/** What they resist least, and the second one when it is nearly as good. */
function weakest(resist: Damage): string {
  const [[first, least], [second, next]] = sorted(resist, 1) as [[keyof Damage, number], [keyof Damage, number]];
  const { damages, either } = LIBRARY_TEXTS;
  return next - least < 0.05 ? either(damages[first], damages[second]) : damages[first];
}

export type Lost = { seen: number; lastSeen: string; activity: Activity; /** More than half of them. */ isMostly: boolean; /** Its name. */ region: string | null; tier: number | null };

/** What it was used for and where. `isAsked`: only losses of this activity are in it. */
export function usedText({ seen, activity, isMostly, region, tier }: Lost, isAsked = false): string {
  const { used, often } = LIBRARY_TEXTS;
  const text = used[activity](region, tier === null ? null : TIER_NAMES[tier]!);
  return seen > 1 && activity !== 'other' && !isAsked ? often(text, isMostly) : text;
}
