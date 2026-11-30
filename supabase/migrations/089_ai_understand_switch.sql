-- The switch for understand-first (_shared/ai/understand.ts): 'on' makes a model read each message with the conversation before a lookup is chosen.
-- Starts off. Only an admin may change it (the existing ai_settings policies).
alter table public.ai_settings drop constraint if exists ai_settings_key_check;
alter table public.ai_settings add constraint ai_settings_key_check check (key in ('tone', 'understand'));
insert into public.ai_settings (key, value) values ('understand', 'off') on conflict (key) do nothing;
