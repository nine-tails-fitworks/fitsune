-- Who leads a circle, and who is asked to take it over, is in it. Both end with the membership, whoever ends that.
alter table room
  add column offered_to bigint,
  -- Stays when nobody leads any more. Only the owner gets to know it, see leadChoice.
  add column last_lead_id bigint references character on delete set null,
  add check (kind = 'friends' or offered_to is null),
  add foreign key (id, lead_character_id) references membership (room_id, character_id) on delete set null (lead_character_id),
  add foreign key (id, offered_to) references membership (room_id, character_id) on delete set null (offered_to);

create index on room (last_lead_id);

-- A link into a circle of friends. Whoever has it can join once, so only its hash is here.
create table invitation (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references room on delete cascade,
  token_hash bytea not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days'
);
create index on invitation (room_id);
create index on invitation (expires_at);
