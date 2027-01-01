-- What EVE says a type is worth on average, from /markets/prices. For estimates only, never beside prices of a market.
create table type_price (
  type_id bigint primary key,
  price double precision not null,
  updated_at timestamptz not null default now()
);

-- What the parts of a fit are worth together. A row only when each of them has a price. Beside library_fit, because all of
-- them change every day and its rows are large.
create table library_price (
  fit_id uuid primary key references library_fit on delete cascade,
  price double precision not null,
  -- When the oldest price in it came from EVE.
  priced_at timestamptz not null
);
alter table library_fit drop column price;

-- Every level that has to be there, each as skill * 8 + level: a list of numbers is compared faster than JSON.
alter table library_fit add column levels int[];
update library_fit set levels = array(select key::int * 8 + value::int from jsonb_each_text(required));
alter table library_fit alter column levels set not null, drop column required;

-- A search reads one of these from end to end and none of the large rows. That needs a vacuum after each change:
-- storeDay does one, and the others leave it to autovacuum.
create index library_fit_search on library_fit (seen desc, id) include (ship_type_id, tank, dps, ehp, repair, speed);
create index library_sighting_search on library_sighting (activity, region_id, faction_id, tier) include (fit_id);
alter table library_fit set (autovacuum_vacuum_scale_factor = 0.01, autovacuum_vacuum_insert_scale_factor = 0.01);
alter table library_sighting set (autovacuum_vacuum_scale_factor = 0.01, autovacuum_vacuum_insert_scale_factor = 0.01);

alter table fit drop constraint fit_origin_check;
alter table fit add constraint fit_origin_check check (origin in ('editor', 'text', 'game', 'library', 'advisor'));
