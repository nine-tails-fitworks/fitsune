-- A find can also come from the description of a video at YouTube. Then `ref` is the id of the video, `day` is when it was read
-- last, and there is no place and no activity.
alter table library_sighting drop constraint library_sighting_source_check;
alter table library_sighting add constraint library_sighting_source_check check (source in ('killmail', 'video'));
create index on library_sighting (ref) where source = 'video';

-- The videos that were read, also those without a fit. Nothing of the video but its id is kept.
create table library_video (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{11}$'),
  checked_at timestamptz not null default now()
);

-- What server and worker have to know about YouTube when they start again. One row at most.
create table library_youtube (
  one_row boolean primary key default true check (one_row),
  -- Nothing is asked for before this.
  paused_until timestamptz,
  -- When the channels were looked through last.
  channels_at timestamptz
);
