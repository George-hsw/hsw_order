-- Searching the manuals and procedures in the cloud with Supabase's own embedding model (gte-small), so nothing is sent to another service.
-- The vectors are padded with zeros to the table's 768 numbers (the cosine similarity is unchanged), so no column or index changes.
-- Which model made a document's numbers is kept on the document: after a model change, the documents made with the old one are uploaded again.
alter table public.ai_docs add column if not exists embed_model text not null default '' check (char_length(embed_model) <= 80);

-- A second choice after the local model: it is only used when the build has no local Ollama (the cloud). Stays inside Supabase, so it is fine for real data.
insert into public.ai_models (alias, fallback_rank, provider, model_id, data_class, supports_tools, status, approved)
select 'embed', 2, 'supabase', 'gte-small', 'real', false, 'active', true
where not exists (select 1 from public.ai_models where alias = 'embed' and provider = 'supabase' and model_id = 'gte-small');
