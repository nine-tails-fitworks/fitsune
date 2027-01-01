-- The worker loads the days that somebody has asked for and, as long as `keeps` is on, the new ones. What is there stays, and
-- nothing before the newest day comes by itself.
alter table library_archive
  add column keeps boolean not null default true,
  -- The new days begin here. Null: after the newest one that is there.
  add column kept_from date,
  -- Every missing day from the first to the second is asked for, by a click at this time.
  add column wanted_from date,
  add column wanted_to date,
  add column wanted_at timestamptz,
  -- The day that is being read.
  add column reading date,
  -- So long the last one took.
  add column day_seconds int,
  -- When a worker was there last.
  add column alive_at timestamptz;
