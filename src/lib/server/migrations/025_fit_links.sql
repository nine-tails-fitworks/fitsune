-- A copy of a fit for whoever has the link, also without a login. The address is a secret, so only its hash is here.
create table fit_link (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account on delete cascade,
  fit_id uuid not null references fit on delete cascade,
  token_hash bytea not null unique,
  name text not null check (char_length(name) <= 200),
  ship_type_id bigint not null,
  esf text not null check (octet_length(esf) <= 65536),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days'
);
create index on fit_link (account_id);
create index on fit_link (fit_id);
create index on fit_link (expires_at);
