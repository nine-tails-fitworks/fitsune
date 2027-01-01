-- Whose skills and implants a question about the fit on the workbench is calculated with, as they are chosen there. Without
-- a pilot it is all skills at V or, with no_skills, none. Null: as if nobody had chosen implants.
alter table ai_question
  add no_skills boolean not null default false,
  add implants text check (implants ~ '^(pilot|fit|none|clone:[1-9][0-9]{0,14})$'),
  add check (text is not null or implants is null);
