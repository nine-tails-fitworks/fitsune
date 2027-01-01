-- A doctrine belongs to its room and not to the one who has begun it.
create table doctrine (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references room on delete cascade,
  visibility text not null default 'all' check (visibility in ('all', 'fcs')),
  archived boolean not null default false,
  -- For the export only, nobody is shown this. Null: the character is gone.
  created_by bigint references character on delete set null,
  created_at timestamptz not null default now(),
  -- Counts every change of the content, so that nobody writes over one they have not seen.
  revision int not null default 1,
  -- Until the cleanup, who leads can bring it back.
  deleted_at timestamptz
);
create index on doctrine (room_id);
create index on doctrine (created_by);

create table doctrine_version (
  id uuid primary key default gen_random_uuid(),
  doctrine_id uuid not null references doctrine on delete cascade,
  -- Null: the draft, there is at most one.
  number int,
  published_at timestamptz,
  name text not null check (char_length(name) <= 200),
  note text not null default '' check (char_length(note) <= 5000),
  change text not null default '' check (char_length(change) <= 500),
  unique (doctrine_id, number),
  check ((number is null) = (published_at is null))
);
create unique index on doctrine_version (doctrine_id) where number is null;

create table doctrine_position (
  version_id uuid not null references doctrine_version on delete cascade,
  place int not null check (place between 1 and 20),
  role text not null check (role in ('damage', 'logistics', 'boost', 'tackle', 'ewar', 'scout', 'other')),
  count int not null check (count between 1 and 256),
  required boolean not null,
  primary key (version_id, place)
);

-- A copy: what becomes of the fit in somebody's hangar changes nothing here.
create table doctrine_fit (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null,
  position int not null,
  place int not null check (place between 1 and 5),
  -- The same fit has the same key in every version.
  key uuid not null,
  name text not null check (char_length(name) <= 200),
  ship_type_id bigint not null,
  esf text not null,
  note text not null default '' check (char_length(note) <= 500),
  unique (version_id, position, place),
  unique (version_id, key),
  foreign key (version_id, position) references doctrine_position on delete cascade
);

-- Adds an origin to the ones there are, whichever that is: other migrations add some too, before this one or after it.
do $$
declare known record;
begin
  for known in
    select conname, pg_get_expr(conbin, conrelid) as rule from pg_constraint
    where conrelid = 'fit'::regclass and contype = 'c'
      and conkey = array[(select attnum from pg_attribute where attrelid = conrelid and attname = 'origin')]
  loop
    execute format('alter table fit drop constraint %I, add constraint %1$I check ((%s) or origin = ''doctrine'')', known.conname, known.rule);
  end loop;
end $$;
