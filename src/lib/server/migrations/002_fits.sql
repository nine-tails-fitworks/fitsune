create table fit (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account on delete cascade,
  name text not null check (char_length(name) <= 200),
  ship_type_id bigint not null,
  note text not null default '' check (char_length(note) <= 10000),
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  origin text not null check (origin in ('editor', 'text', 'game')),
  origin_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on fit (account_id);
-- A fit imported from the game exists once per account.
create unique index on fit (account_id, origin_hash) where origin = 'game';

create table fit_version (
  fit_id uuid not null references fit on delete cascade,
  number int not null,
  -- Versions of one fit can be of different ships.
  ship_type_id bigint not null,
  esf text not null check (octet_length(esf) <= 65536),
  created_at timestamptz not null default now(),
  primary key (fit_id, number)
);
