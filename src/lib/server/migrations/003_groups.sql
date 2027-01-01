-- The groups of permissions the player has switched off, see scopes.ts. Fitsune does not use them, whatever the token can do.
alter table character add groups_off text[] not null default '{}';
-- Every login asks for the same ones now.
alter table login_attempt drop column scopes;
