-- The ships of a character that are unpacked and at hand, with the rigs that are built in: EVE destroys a rig that is
-- taken out, so it is nothing to count, to price or to move, and not in `asset`. Only the question who is ready reads
-- this. The same ships are one row. Hangs on character_data as `asset` does, so whatever deletes that deletes this.
create table built_ship (
  character_id bigint not null,
  kind text not null default 'assets' check (kind = 'assets'),
  ship_type_id bigint not null,
  -- By type, one as often as it is built in.
  rigs bigint[] not null,
  count integer not null check (count > 0),
  primary key (character_id, ship_type_id, rigs),
  foreign key (character_id, kind) references character_data on delete cascade
);

-- Which questions about a character were answered: only for its player, who else would never hear of a doctrine that was
-- there for an hour. One row for each day and version, whatever is asked, switched or refreshed that day. A version never
-- changes, and a room publishes 20 a day at most. The cleanup deletes it after 30 days.
create table readiness_asked (
  room_id uuid not null,
  character_id bigint not null,
  -- Both may be deleted by now.
  doctrine_id uuid not null,
  version_id uuid not null,
  -- In UTC.
  day date not null,
  -- Its name in this version.
  doctrine text not null,
  fits integer not null,
  primary key (room_id, character_id, version_id, day),
  foreign key (room_id, character_id) references membership on delete cascade
);
create index on readiness_asked (day);
