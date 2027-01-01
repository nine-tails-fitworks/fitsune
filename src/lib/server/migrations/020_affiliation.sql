-- What EVE says about where a character belongs. All null until it was asked, and null never gives access.
alter table character
  add corporation_id bigint,
  add alliance_id bigint,
  -- When Fitsune first saw this corporation. Seen again after another one, it counts anew.
  add corporation_since timestamptz,
  -- Of the last answer about this character, by the time it was asked.
  add affiliation_checked_at timestamptz,
  -- When EVE last gave no answer although only this character was asked about. Null: it did, or was not asked yet.
  add affiliation_failed_at timestamptz,
  -- How often that has happened since the last answer.
  add affiliation_failures int not null default 0,
  -- When EVE last named the owner this character is linked with.
  add owner_confirmed_at timestamptz;

-- Corporations and alliances, the same for everybody.
create table eve_group (
  kind text not null check (kind in ('corporation', 'alliance')),
  eve_id bigint not null,
  name text not null check (char_length(name) <= 200),
  ticker text not null check (char_length(ticker) <= 200),
  -- Of a corporation.
  ceo_id bigint,
  -- The corporation that leads an alliance. Null: EVE names none.
  executor_id bigint,
  checked_at timestamptz not null,
  primary key (kind, eve_id)
);

-- Adds a kind to the ones there are, whichever that is: other migrations add some too, before this one or after it.
do $$
declare known record;
begin
  for known in
    select conname, pg_get_expr(conbin, conrelid) as rule from pg_constraint
    where conrelid = 'character_data'::regclass and contype = 'c'
      and conkey = array[(select attnum from pg_attribute where attrelid = conrelid and attname = 'kind')]
  loop
    execute format('alter table character_data drop constraint %I, add constraint %1$I check ((%s) or kind = ''director'')', known.conname, known.rule);
  end loop;
end $$;
