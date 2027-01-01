create table account (
  id uuid primary key default gen_random_uuid(),
  -- null: the main character is gone
  main_character_id bigint,
  language text not null default 'de',
  settings jsonb not null default '{}',
  created_at timestamptz not null default now(),
  last_visit_at timestamptz not null default now()
);

create table character (
  -- the EVE character id
  id bigint primary key,
  account_id uuid not null references account on delete cascade,
  name text not null check (char_length(name) <= 200),
  owner_hash text not null,
  login_allowed boolean not null default false,
  -- EVE ended the grant; true until the player gives a new one
  grant_withdrawn boolean not null default false,
  linked_at timestamptz not null default now(),
  -- Target of the keys that keep a reference inside one account.
  unique (id, account_id)
);
create index on character (account_id);

-- Deferred, so that an account and its main character can be inserted in one transaction.
alter table account add foreign key (main_character_id, id) references character (id, account_id)
  on delete set null (main_character_id) deferrable initially deferred;

create table character_token (
  character_id bigint primary key references character on delete cascade,
  ciphertext bytea not null,
  key_id text not null,
  scopes text[] not null default '{}',
  updated_at timestamptz not null default now()
);

create table session (
  token_hash bytea primary key,
  id uuid not null unique default gen_random_uuid(),
  account_id uuid not null references account on delete cascade,
  character_id bigint not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  device text,
  foreign key (character_id, account_id) references character (id, account_id) on delete cascade
);
create index on session (account_id);
create index on session (character_id);

create table login_attempt (
  state_hash bytea primary key,
  browser_hash bytea not null,
  purpose text not null check (purpose in ('login', 'link', 'scopes')),
  account_id uuid references account on delete cascade,
  character_id bigint references character on delete cascade,
  scopes text[] not null default '{}',
  expires_at timestamptz not null,
  -- The callback came. Only rows for scopes stay until the grant is stored, so that switching off can still end them.
  used boolean not null default false,
  -- Applies when both are set; the single keys above cover a row with only one of them.
  foreign key (character_id, account_id) references character (id, account_id) on delete cascade
);
create index on login_attempt (account_id);
create index on login_attempt (character_id);

create table character_data (
  character_id bigint not null references character on delete cascade,
  kind text not null check (kind in ('skills', 'implants')),
  data jsonb not null,
  etag text,
  fetched_at timestamptz not null default now(),
  expires_at timestamptz not null,
  primary key (character_id, kind)
);

create table security_event (
  id bigint generated always as identity primary key,
  account_id uuid references account on delete set null,
  kind text not null,
  at timestamptz not null default now()
);
create index on security_event (account_id);
