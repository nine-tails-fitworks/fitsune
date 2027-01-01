-- Who may log in, as the operator has decided. What the lists mean is in access.ts.

-- One row at most. None: everybody may, unless blocked.
create table access_setting (
  one boolean primary key default true check (one),
  -- Only who is on the list 'allowed'.
  only_listed boolean not null
);

create table access_entry (
  id uuid primary key default gen_random_uuid(),
  -- Whoever is on both is blocked.
  list text not null check (list in ('allowed', 'blocked')),
  kind text not null check (kind in ('character', 'corporation', 'alliance')),
  eve_id bigint not null,
  name text not null check (char_length(name) between 1 and 200),
  -- Only for the operator.
  note text not null default '' check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  unique (list, kind, eve_id)
);
