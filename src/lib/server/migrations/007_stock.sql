-- `clones`: the jump clones. `assets`: only when the rows of asset were fetched, its data is empty.
-- Added to the kinds there are, whichever that is: other migrations add some too, before this one or after it.
do $$
declare known record;
begin
  for known in
    select conname, pg_get_expr(conbin, conrelid) as rule from pg_constraint
    where conrelid = 'character_data'::regclass and contype = 'c'
      and conkey = array[(select attnum from pg_attribute where attrelid = conrelid and attname = 'kind')]
  loop
    execute format('alter table character_data drop constraint %I, add constraint %1$I check ((%s) or kind in (''clones'', ''assets''))', known.conname, known.rule);
  end loop;
end $$;

-- What a character owns, summed up per place: containers and ships count for the place they are at. Where somebody keeps
-- what is valuable for spies: always read with the account. Hangs on character_data, so whatever deletes that deletes this.
create table asset (
  character_id bigint not null,
  kind text not null default 'assets' check (kind = 'assets'),
  type_id bigint not null,
  -- station:<id>, structure:<id>, system:<id> in space, or other:<id>
  place text not null check (place ~ '^(station|structure|system|other):[0-9]+$'),
  -- Part of a ship: in a slot, or in the bay for its drones or fighters.
  fitted boolean not null,
  -- A copy of a blueprint.
  copy boolean not null,
  -- A ship that is unpacked.
  assembled boolean not null,
  quantity bigint not null check (quantity > 0),
  primary key (character_id, type_id, place, fitted, copy, assembled),
  foreign key (character_id, kind) references character_data on delete cascade
);

-- The names of the places of these assets and clones, as this character can see them.
create table place_name (
  character_id bigint not null,
  kind text not null check (kind in ('assets', 'clones')),
  place text not null,
  -- Null when EVE has refused it.
  name text check (char_length(name) <= 200),
  asked_at timestamptz not null default now(),
  primary key (character_id, kind, place),
  foreign key (character_id, kind) references character_data on delete cascade
);
