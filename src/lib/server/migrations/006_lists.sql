create table shopping_list (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on shopping_list (account_id);

create table shopping_item (
  list_id uuid not null references shopping_list on delete cascade,
  type_id bigint not null,
  position int not null,
  quantity bigint not null check (quantity > 0),
  -- Bought, so the plan leaves it out.
  done boolean not null default false,
  primary key (list_id, type_id)
);

-- What a packaged piece takes up, for types that are larger once they are unpacked. From EVE, the same for everybody.
create table packaged_volume (
  type_id bigint primary key,
  -- Null when EVE does not say it.
  m3 float8 check (m3 >= 0),
  fetched_at timestamptz not null default now()
);
