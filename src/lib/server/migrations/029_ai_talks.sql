-- A question can go on with an earlier one: all questions of a talk have the same talk_id. It is no reference, because
-- each question goes after 90 days, the first one of a talk before the others.
alter table ai_question
  add talk_id uuid,
  -- The fit that is worked on, as it was when the question was asked.
  add esf text;
update ai_question set talk_id = id;
alter table ai_question
  alter talk_id set not null,
  -- A question that goes on with none begins a talk.
  alter talk_id set default gen_random_uuid(),
  -- What the player has deleted leaves nothing behind.
  add check (text is not null or esf is null);
create index on ai_question (talk_id);
