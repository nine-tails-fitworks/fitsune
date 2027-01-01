-- Fits from lost ships, the same for all visitors. Nothing in here says whose ship it was.
create table library_fit (
  id uuid primary key default gen_random_uuid(),
  -- Hull, modules, rigs and subsystems. The rest of the row comes from the newest find.
  fingerprint text not null unique,
  ship_type_id bigint not null,
  esf text not null check (octet_length(esf) <= 65536),
  -- [{type, quantity, unbuyable?, worn?}]
  parts jsonb not null,
  -- {skill: level}
  required jsonb not null,
  -- From here on with all skills at V.
  dps double precision not null,
  ehp double precision not null,
  repair double precision not null,
  speed double precision not null,
  cap_stable boolean not null,
  tank text not null check (tank in ('shield', 'armor', 'hull')),
  -- False: needs implants or had modules that were off.
  fits_all5 boolean not null,
  -- The values lack what its mutated modules have rolled.
  mutated boolean not null,
  price double precision,
  -- The game data the values are from.
  build int not null,
  -- Counted from the sightings.
  seen int not null,
  last_seen date not null
);
create index on library_fit (build);

create table library_sighting (
  fit_id uuid not null references library_fit on delete cascade,
  source text not null check (source in ('killmail')),
  -- The number of the killmail.
  ref text not null,
  day date not null,
  system_id bigint,
  region_id bigint,
  activity text,
  faction_id bigint,
  tier int,
  checked_at timestamptz not null default now(),
  primary key (fit_id, source, ref)
);
create index on library_sighting (day);

-- What the worker has to know about zKillboard when it starts again. One row at most.
create table library_archive (
  one_row boolean primary key default true check (one_row),
  -- When anything was asked for last.
  asked_at timestamptz,
  -- Nothing is asked for before this.
  paused_until timestamptz,
  -- {day: count} of the days that can be wanted, and when they were asked for.
  totals jsonb,
  totals_at timestamptz,
  -- {day: ms}: days that failed or are just being read, and until when they rest.
  resting jsonb not null default '{}'
);

-- The days that are stored completely.
create table library_day (
  day date primary key,
  -- What the archive said when it was read. Another number later means that killmails came in.
  count int not null,
  loaded_at timestamptz not null default now()
);
