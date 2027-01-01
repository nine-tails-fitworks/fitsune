-- A time of an answer, for asking how old it is. One more than 5 minutes ahead comes from a clock that was wrong. It counts
-- as long ago, so that EVE is asked again and nobody keeps a right until that time comes.
create function answered_at(at timestamptz) returns timestamptz language sql stable as $$
  select case when at > now() + interval '5 minutes' then '-infinity' else at end
$$;

-- Who leads which corporation, see provenDirectors in rooms/director.ts. `checked_at` is the age of the oldest answer the
-- proof rests on. A role counts only as long as Fitsune may ask for it. The head of a corporation is public.
create view proven_director as
select character.id as character_id, corporation_id, least(answered_at(affiliation_checked_at), answered_at(fetched_at)) as checked_at
from character
  join character_data on character_data.character_id = character.id and kind = 'director'
  join character_token on character_token.character_id = character.id
where least(affiliation_checked_at, fetched_at) >= (data->>'since')::timestamptz + interval '1 hour'
  and 'esi-characters.read_corporation_roles.v1' = any(scopes) and 'corporation' <> all(groups_off)
union all
select character.id, corporation_id, least(answered_at(affiliation_checked_at), answered_at(checked_at))
from character join eve_group on kind = 'corporation' and eve_id = corporation_id and ceo_id = character.id
where checked_at > corporation_since;

-- What a character is in its corporation and alliance right now. No row: nothing that anybody could rely on. The only
-- place with these deadlines, the same as in rooms/deadlines.ts.
create view standing as
select character.id as character_id, account_id, own.kind, own.eve_id,
  coalesce(own.lead_at > now() - interval '24 hours', false) as is_lead,
  -- Everything the row says is recent enough to change something with it.
  answered_at(affiliation_checked_at) > now() - interval '3 hours'
    and not coalesce(own.lead_at > now() - interval '24 hours' and own.lead_at <= now() - interval '3 hours', false) as is_fresh
from character
  cross join lateral (
    select 'corporation' as kind, corporation_id as eve_id,
      (select max(checked_at) from proven_director where character_id = character.id) as lead_at
    union all
    select 'alliance', alliance_id,
      (select max(least(proven_director.checked_at, answered_at(eve_group.checked_at))) from proven_director
        join eve_group on eve_group.kind = 'alliance' and eve_group.eve_id = alliance_id and executor_id = proven_director.corporation_id
      where character_id = character.id)
  ) own
where own.eve_id is not null
  and answered_at(affiliation_checked_at) > now() - interval '24 hours'
  and answered_at(owner_confirmed_at) > now() - interval '24 hours'
  and owner_confirmed_at > corporation_since;

create table room (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('corporation', 'alliance', 'friends')),
  -- The corporation or alliance.
  eve_id bigint,
  -- Only of a circle of friends: the account it belongs to, and the character of it that leads.
  account_id uuid references account on delete cascade,
  lead_character_id bigint,
  name text not null check (char_length(name) <= 200),
  created_at timestamptz not null default now(),
  -- Since when nobody is in it. Kept by the cleanup.
  empty_since timestamptz,
  unique (kind, eve_id),
  check ((kind = 'friends') = (eve_id is null)),
  check ((kind = 'friends') = (account_id is not null)),
  check (kind = 'friends' or lead_character_id is null),
  -- The lead is always a character of the account the circle belongs to.
  foreign key (lead_character_id, account_id) references character (id, account_id) on delete set null (lead_character_id)
);
create index on room (account_id);
create index on room (lead_character_id);

-- A character, never an account.
create table membership (
  room_id uuid not null references room on delete cascade,
  character_id bigint not null references character on delete cascade,
  joined_at timestamptz not null default now(),
  share_fly boolean not null default false,
  share_ready boolean not null default false,
  primary key (room_id, character_id)
);
create index on membership (character_id);

-- Ends with the membership, not with the one who gave it.
create table appointment (
  room_id uuid not null,
  character_id bigint not null,
  role text not null check (role in ('fc', 'manager')),
  by_character_id bigint references character on delete set null,
  at timestamptz not null default now(),
  primary key (room_id, character_id, role),
  foreign key (room_id, character_id) references membership on delete cascade
);
create index on appointment (by_character_id);

-- Null: the character is gone. For 'ended' there is no actor.
create table room_log (
  id bigint generated always as identity primary key,
  room_id uuid not null references room on delete cascade,
  at timestamptz not null default now(),
  kind text not null check (kind in ('opened', 'joined', 'left', 'ended', 'appointed', 'dismissed', 'published', 'visibility',
    'archived', 'deleted', 'restored', 'handed_over')),
  actor_id bigint references character on delete set null,
  subject_id bigint references character on delete set null,
  role text check (role in ('fc', 'manager')),
  doctrine_id uuid
);
create index on room_log (room_id, at);
create index on room_log (at);
create index on room_log (actor_id);
create index on room_log (subject_id);

-- For the player alone: what this character is not in any more. Nothing about the room but its name.
create table room_ended (
  id uuid primary key default gen_random_uuid(),
  character_id bigint not null references character on delete cascade,
  kind text not null,
  name text not null,
  at timestamptz not null default now()
);
create index on room_ended (character_id);

-- Who may see and do what in a room: one row for each character that has joined and may read now. Every query about a
-- room joins this with the account of the session. The better right always includes the lesser ones.
create view room_access as
select room.id as room_id, room.kind, character.account_id, character.id as character_id,
  (mine.is_lead or exists (select from appointment where appointment.room_id = room.id and appointment.character_id = character.id)) as is_fc,
  (mine.is_lead or exists (select from appointment where appointment.room_id = room.id and appointment.character_id = character.id and role = 'manager')) as is_manager,
  mine.is_lead,
  mine.is_fresh
from membership
  join room on room.id = membership.room_id
  join character on character.id = membership.character_id
  cross join lateral (
    select is_lead, is_fresh from standing
    where standing.character_id = character.id and standing.kind = room.kind and standing.eve_id = room.eve_id
    union all
    -- Nobody but the players decides who is a friend, so nothing gets old here.
    select character.id is not distinct from room.lead_character_id, true where room.kind = 'friends'
  ) mine;
