-- The refits of a fit in a doctrine: copies, for the same hull. They count nowhere as fits of their own.
create table doctrine_refit (
  id uuid primary key default gen_random_uuid(),
  fit_id uuid not null references doctrine_fit on delete cascade,
  place int not null check (place between 1 and 10),
  name text not null check (char_length(name) <= 200),
  esf text not null,
  unique (fit_id, place)
);
