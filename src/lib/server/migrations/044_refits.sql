-- A refit is a fit of its own that belongs to another fit of the same account. Without that one it stays as a fit like any other.
alter table fit add unique (id, account_id);
alter table fit add parent_id uuid check (parent_id <> id);
alter table fit add foreign key (parent_id, account_id) references fit (id, account_id) on delete set null (parent_id);
create index on fit (parent_id) where parent_id is not null;
