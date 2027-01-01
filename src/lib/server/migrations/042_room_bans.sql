-- Reading a room of the own corporation or alliance needs no membership any more. Bans, moderators and invited corporations.

-- Whom a room locks out. What was banned and nothing else: whether Fitsune knows the character is not said anywhere, so
-- there is no reference to it. In a circle of friends also corporations and alliances, elsewhere only characters.
create table room_ban (
  room_id uuid not null references room on delete cascade,
  kind text not null check (kind in ('character', 'corporation', 'alliance')),
  eve_id bigint not null,
  -- As EVE names it.
  name text not null check (char_length(name) between 1 and 200),
  -- Null: the character is gone.
  by_character_id bigint references character on delete set null,
  -- Set by somebody who has led then. A moderator cannot lift it.
  by_lead boolean not null,
  at timestamptz not null default now(),
  primary key (room_id, kind, eve_id)
);
create index on room_ban (by_character_id);

-- Corporations and alliances whose characters read a circle of friends.
create table room_guest (
  room_id uuid not null references room on delete cascade,
  kind text not null check (kind in ('corporation', 'alliance')),
  eve_id bigint not null,
  name text not null check (char_length(name) between 1 and 200),
  at timestamptz not null default now(),
  primary key (room_id, kind, eve_id)
);
create index on room_guest (kind, eve_id);

-- What an account has done with a circle that it only reads because its corporation or alliance was invited, which anybody
-- can do: opened it once, or hidden it. No right depends on it, and who leads the circle is not told.
create table circle_seen (
  account_id uuid not null references account on delete cascade,
  room_id uuid not null references room on delete cascade,
  hidden boolean not null,
  primary key (account_id, room_id)
);
create index on circle_seen (room_id);

-- Came into a circle of friends by an invited corporation or alliance and not by a link: ends with that.
alter table membership add column as_guest boolean not null default false;

alter table appointment drop constraint appointment_role_check,
  add constraint appointment_role_check check (role in ('fc', 'manager', 'moderator'));
alter table room_log drop constraint room_log_role_check, drop constraint room_log_kind_check,
  add constraint room_log_role_check check (role in ('fc', 'manager', 'moderator')),
  add constraint room_log_kind_check check (kind in ('opened', 'joined', 'left', 'ended', 'appointed', 'dismissed', 'published', 'visibility',
    'archived', 'deleted', 'restored', 'handed_over', 'banned', 'unbanned', 'invited', 'uninvited')),
  -- Of a ban or an invitation: what it names. Never as subject_id, which would say that Fitsune knows the character.
  add column name text check (char_length(name) <= 200);

-- Whether others see this character as a leader. Not for any right: it ends when EVE says so and not when the answers get
-- old. That would happen to all characters of a player at once, and show who they are.
create function leads_room(here uuid, who bigint) returns boolean language sql stable as $$
  select who is not distinct from room.lead_character_id or exists (
    select from proven_director where character_id = who and corporation_id = case room.kind when 'corporation' then room.eve_id
      else (select executor_id from eve_group where eve_group.kind = 'alliance' and eve_group.eve_id = room.eve_id) end)
  from room where room.id = here
$$;

-- The only place that says whom a ban names: of the room itself, and in the room of a corporation also a character that is
-- banned in the room of the alliance it is in now. It sleeps for who leads, so nobody asks this without asking that too.
create function ban_names(here uuid, who bigint) returns boolean language sql stable as $$
  select exists (
    select from character join room_ban on room_ban.room_id = here
      and room_ban.eve_id = case room_ban.kind when 'character' then character.id when 'corporation' then corporation_id else alliance_id end
    where character.id = who
  ) or exists (
    select from character join room on room.id = here and room.kind = 'corporation'
      join room above on above.kind = 'alliance' and above.eve_id = character.alliance_id
      join room_ban on room_ban.room_id = above.id and room_ban.kind = 'character' and room_ban.eve_id = character.id
    where character.id = who
  )
$$;

-- For what others see and for the end of a membership. For a right see room_access, where an old proof of the lead is none.
create function is_banned(here uuid, who bigint) returns boolean language sql stable as $$
  select ban_names(here, who) and not coalesce(leads_room(here, who), false)
$$;

-- Whether EVE has said lately where this character is. As long to read as in the view standing, but without a word about its owner.
create function is_placed(who bigint) returns boolean language sql stable as $$
  select exists (select from character where id = who and corporation_id is not null and answered_at(affiliation_checked_at) > now() - interval '24 hours')
$$;

-- Who may see and do what in a room: one row for each character that may read now. By itself reads who is in the
-- corporation or alliance of the room, or in one that is invited to the circle. Everything else needs a membership, which
-- `is_member` says. No row for who is banned, whatever speaks for it. Every query about a room joins this with the
-- account of the session. The better right always includes the lesser ones, but a moderator is no FC and no manager.
create or replace view room_access as
select mine.room_id, mine.kind, character.account_id, character.id as character_id,
  joined.yes and (mine.is_lead or exists (select from appointment where appointment.room_id = mine.room_id and appointment.character_id = character.id and role in ('fc', 'manager'))) as is_fc,
  joined.yes and (mine.is_lead or exists (select from appointment where appointment.room_id = mine.room_id and appointment.character_id = character.id and role = 'manager')) as is_manager,
  joined.yes and mine.is_lead as is_lead,
  mine.is_fresh,
  joined.yes as is_member,
  joined.yes and (mine.is_lead or exists (select from appointment where appointment.room_id = mine.room_id and appointment.character_id = character.id and role = 'moderator')) as is_moderator
from character
  cross join lateral (
    select room.id as room_id, room.kind, standing.is_lead, standing.is_fresh
    from standing join room on room.kind = standing.kind and room.eve_id = standing.eve_id
    where standing.character_id = character.id
    union all
    -- Nobody but the players decides who is a friend, so nothing gets old here. Only where a corporation is banned it
    -- has to be known in which one somebody is.
    select room.id, room.kind, room.lead_character_id is not distinct from character.id, true
    from membership join room on room.id = membership.room_id
    where membership.character_id = character.id and room.kind = 'friends' and not as_guest
      and (room.lead_character_id is not distinct from character.id or is_placed(character.id)
        or not exists (select from room_ban where room_ban.room_id = room.id and room_ban.kind <> 'character'))
    union all
    select room_guest.room_id, 'friends', false, bool_or(standing.is_fresh)
    from standing join room_guest on room_guest.kind = standing.kind and room_guest.eve_id = standing.eve_id
    where standing.character_id = character.id
      and not exists (select from membership where membership.room_id = room_guest.room_id and membership.character_id = character.id and not as_guest)
    group by room_guest.room_id
  ) mine
  cross join lateral (select exists (select from membership where membership.room_id = mine.room_id and membership.character_id = character.id) as yes) joined
where mine.is_lead or not ban_names(mine.room_id, character.id);

-- As in 024, but nothing is asked about somebody who is banned.
create or replace view question as
select membership.room_id, membership.character_id, account_id, character.name, share_fly, share_ready,
  doctrine.id as doctrine_id, version.name as doctrine, doctrine_fit.id as fit_id, doctrine_fit.name as fit, position, place, esf,
  case when share_fly and 'esi-skills.read_skills.v1' = any(scopes) and 'skills' <> all(groups_off) then
    (select fetched_at from character_data where character_data.character_id = character.id and kind = 'skills' and fetched_at > now() - interval '90 days') end as skills_at,
  case when share_ready and 'esi-assets.read_assets.v1' = any(scopes) and 'assets' <> all(groups_off) then
    (select fetched_at from character_data where character_data.character_id = character.id and kind = 'assets' and fetched_at > now() - interval '90 days') end as assets_at
from membership join character on character.id = membership.character_id
  left join character_token on character_token.character_id = character.id
  join doctrine on doctrine.room_id = membership.room_id
  cross join lateral (select id, name from doctrine_version where doctrine_id = doctrine.id and number is not null order by number desc limit 1) version
  join doctrine_fit on version_id = version.id
where (share_fly or share_ready) and visibility = 'all' and not archived and deleted_at is null
  and not is_banned(membership.room_id, membership.character_id);
