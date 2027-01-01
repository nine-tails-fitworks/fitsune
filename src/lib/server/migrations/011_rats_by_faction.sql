-- Outside the Abyss a type is counted with its faction now, because a seasonal event brings a second one into a region.
alter table npc_seen drop constraint npc_seen_check1;

-- The known days have the types without a faction. They are read again.
delete from library_day;
