-- Money is in nano-USD: 1 USD = 1000000000.

-- Which version of the text on what goes to the AI the player has agreed to.
create table ai_consent (
  account_id uuid primary key references account on delete cascade,
  version int not null,
  agreed_at timestamptz not null default now()
);

-- A player's own key, encrypted like the tokens of EVE and bound to the account.
create table ai_key (
  account_id uuid primary key references account on delete cascade,
  ciphertext bytea not null,
  key_id text not null,
  last4 text not null check (char_length(last4) = 4),
  stored_at timestamptz not null default now()
);

-- What the key of the operator has cost in each month (UTC). Whoever changes a row or counts questions locks it first.
create table ai_month (
  month date primary key check (extract(day from month) = 1),
  spent bigint not null default 0 check (spent >= 0),
  -- For the questions that are running.
  reserved bigint not null default 0 check (reserved >= 0)
);

create table ai_question (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account on delete cascade,
  -- The month it began in. Its cost belongs there, also when it ends in the next one.
  month date not null references ai_month,
  -- Null when the player has deleted it: the row still counts.
  text text check (char_length(text) between 1 and 1000),
  pilot_id bigint references character on delete set null,
  fit_id uuid references fit on delete set null,
  -- Paid by the player's own key: it touches no month.
  own boolean not null,
  state text not null default 'running' check (state in ('running', 'done', 'refused', 'unreachable', 'aborted')),
  -- Uses up one of the free questions.
  counts boolean not null default true,
  reserved bigint not null check (reserved > 0),
  spent bigint not null default 0 check (spent >= 0),
  result jsonb,
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  check ((state = 'running') = (ended_at is null))
);
create index on ai_question (account_id, created_at);
create index on ai_question (created_at);
create index on ai_question (pilot_id);
create index on ai_question (fit_id);
create index on ai_question (month) where state = 'running';
-- The second guard: the first is the lock of the month.
create unique index ai_question_one_running on ai_question (account_id) where state = 'running';
