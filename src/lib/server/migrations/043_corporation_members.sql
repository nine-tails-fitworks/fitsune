-- In the group of its own corporation a character takes part by itself, and FCs see which fits it can fly. What the player
-- has declined of that stays declined, also when the group is opened anew or the character comes back: so this names the
-- corporation or alliance and not the room. `part`: taking part, only of a corporation. `fly`: showing what it can fly.
create table room_declined (
  character_id bigint not null references character on delete cascade,
  kind text not null check (kind in ('corporation', 'alliance')),
  eve_id bigint not null,
  what text not null check (what in ('part', 'fly')),
  primary key (character_id, kind, eve_id, what)
);

-- From now on it is on until somebody switches it off. Whoever has used one of the switches has decided, and keeps what is set.
update membership set share_fly = true from character
where character.id = character_id and not share_fly
  and not exists (select from security_event where security_event.account_id = character.account_id and kind = 'sharing_changed');
