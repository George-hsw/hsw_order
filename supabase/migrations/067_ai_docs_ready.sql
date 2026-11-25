-- A document is uploaded in batches (the cloud function has a compute limit per request), so it must not be searched until every section is in.
-- ready = false while it is being added; the upload marks it ready as its last step. Existing documents were loaded whole, so they are ready.
alter table public.ai_docs add column if not exists ready boolean not null default true;
