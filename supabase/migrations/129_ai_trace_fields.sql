-- George observability: the fields a trace needs to explain a request without keeping any data. Counts, names, timings and short labels only
-- (no rows, answers, audio, credentials or customer details; the question text is already limited and guarded). All columns have defaults, so older
-- rows and an older function keep working; the function retries without these columns if it is deployed first.
alter table public.ai_traces
  add column if not exists conversation_id text check (conversation_id is null or char_length(conversation_id) <= 64),
  add column if not exists agent_version int,
  add column if not exists prompt_version text not null default '' check (char_length(prompt_version) <= 64),
  add column if not exists filters text not null default '' check (char_length(filters) <= 200),
  add column if not exists constraints_ok boolean,
  add column if not exists first_answer_ms int check (first_answer_ms is null or first_answer_ms >= 0),
  add column if not exists tool_ms int not null default 0 check (tool_ms >= 0),
  add column if not exists model_ms int not null default 0 check (model_ms >= 0),
  add column if not exists failure text not null default '' check (char_length(failure) <= 64),
  add column if not exists retries int not null default 0 check (retries >= 0),
  add column if not exists action_outcome text not null default '' check (action_outcome in ('', 'proposed', 'confirmed', 'declined', 'expired', 'failed'));
create index if not exists ai_traces_failure_at on public.ai_traces (failure, at desc) where failure <> '';
