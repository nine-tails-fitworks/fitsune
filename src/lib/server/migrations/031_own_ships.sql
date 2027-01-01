-- Every single ship of a character that is unpacked, wherever it is, with what is in it: `built_ship` sums them up and has
-- only the rigs. Valuable for spies as `asset` is: always read with the account and the permission. Hangs on
-- character_data as `asset` does, so whatever deletes that deletes this.
create table own_ship (
  character_id bigint not null,
  kind text not null default 'assets' check (kind = 'assets'),
  -- The number EVE has for this one ship.
  item_id bigint not null,
  ship_type_id bigint not null,
  -- As in `asset`.
  place text not null check (place ~ '^(station|structure|system|other):[0-9]+$'),
  -- What the player calls it. Null when it has no name, or EVE did not say it.
  name text check (char_length(name) between 1 and 100),
  -- [{flag, type, quantity, item}]: the place EVE names, and the number of the thing itself only for what was mutated.
  content jsonb not null check (jsonb_typeof(content) = 'array' and char_length(content::text) <= 100000),
  -- So many kinds of cargo are not in it, because there are too many.
  left_out integer not null check (left_out >= 0),
  primary key (character_id, item_id),
  foreign key (character_id, kind) references character_data on delete cascade
);
create index on own_ship (item_id);

-- What was loaded before has no ships. It stays and is loaded again with the next visit.
update character_data set expires_at = now() where kind = 'assets';

-- In which solar system a station or structure is. EVE says it with the name, so the names of the assets are asked for once more
-- and shown until then. Null until EVE has said it.
alter table place_name add column system_id integer check (system_id > 0);
update place_name set asked_at = '2000-01-01' where kind = 'assets' and name is not null and place !~ '^system:';
