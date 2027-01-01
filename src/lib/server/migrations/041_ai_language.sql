-- The language of the page a question was asked from. The AI answers in it, also when the talk began in another one.
alter table ai_question
  add locale text not null default 'de' check (locale in ('de', 'en'));
