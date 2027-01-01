-- In how many killmails NPCs were seen, by day and by region or tier of the Abyss.
create table npc_seen (
  day date not null,
  region_id bigint,
  tier int,
  -- One of them, or neither: then it is the number of killmails with any NPC that counts.
  faction_id bigint,
  type_id bigint,
  kills int not null,
  check ((region_id is null) <> (tier is null)),
  check (faction_id is null or type_id is null),
  unique nulls not distinct (day, region_id, tier, faction_id, type_id)
);

-- The known days have none of this yet, and their finds have neither region nor activity. They are read again.
delete from library_day;
