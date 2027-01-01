-- What an FC is told about a character that shares it: yes, no, or null when nobody can say. Never why.
create table readiness (
  room_id uuid not null,
  character_id bigint not null,
  doctrine_fit_id uuid not null references doctrine_fit on delete cascade,
  can_fly boolean,
  ready boolean,
  -- How old the skills and assets were that this rests on. Null: not shared or not known.
  skills_at timestamptz,
  assets_at timestamptz,
  -- The version of the game data.
  build text not null,
  primary key (room_id, character_id, doctrine_fit_id),
  foreign key (room_id, character_id) references membership on delete cascade
);
create index on readiness (doctrine_fit_id);
create index on readiness (character_id);

-- Answers go in the same moment as what they rest on, whoever takes it away: a switch of the player, one that turns off
-- the data, EVE, or the cleanup. What is still allowed is calculated again.
create function forget_readiness() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'membership' then
    delete from readiness where room_id = old.room_id and character_id = old.character_id;
  else
    delete from readiness where character_id = old.character_id;
  end if;
  return null;
end $$;
create trigger forget_readiness after update of share_fly, share_ready on membership
  for each row when (old.share_fly <> new.share_fly or old.share_ready <> new.share_ready) execute function forget_readiness();
create trigger forget_readiness after delete on character_data
  for each row when (old.kind in ('skills', 'assets')) execute function forget_readiness();
create trigger forget_readiness after delete on character_token
  for each row execute function forget_readiness();

-- Every question that may be answered now: a character that shares something, and a fit of the newest version of a
-- doctrine that is there for all. The only place that says so. `skills_at` and `assets_at` are null when they are not
-- shared, not permitted, not there or older than 90 days: then there is no answer either.
create view question as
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
where (share_fly or share_ready) and visibility = 'all' and not archived and deleted_at is null;
