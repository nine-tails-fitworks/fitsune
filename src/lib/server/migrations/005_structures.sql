-- The trade places an account has chosen, in its order. None: the trade hubs, see places.ts.
create table market_place (
  account_id uuid not null references account on delete cascade,
  kind text not null check (kind in ('station', 'structure')),
  place_id bigint not null,
  position int not null,
  isk_per_m3 float8 not null default 0 check (isk_per_m3 between 0 and 1000000),
  -- Of a station only. A structure has its name in structure_access, so that it goes together with the access.
  name text check (char_length(name) <= 200),
  region_id bigint,
  primary key (account_id, kind, place_id),
  check ((kind = 'station') = (name is not null and region_id is not null))
);

-- Which character has shown to EVE that it may trade in which structure. Valuable for spies: always read with the account.
create table structure_access (
  character_id bigint not null references character on delete cascade,
  structure_id bigint not null,
  name text not null check (char_length(name) <= 200),
  -- The last answer of the market of this structure to this character. Null after a refusal.
  proved_at timestamptz,
  -- EVE has refused. It is only asked again on a click.
  refused boolean not null default false,
  primary key (character_id, structure_id)
);
create index on structure_access (structure_id);

-- The sell orders of a structure, one complete set for all who have access. No sellers, and not who has loaded it.
create table structure_market (
  structure_id bigint primary key,
  fetched_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create table structure_order (
  structure_id bigint not null references structure_market on delete cascade,
  type_id bigint not null,
  -- [{price, remain, min}]
  orders jsonb not null,
  primary key (structure_id, type_id)
);
