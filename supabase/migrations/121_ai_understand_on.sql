-- George reads each message together with the conversation before choosing what to look up (understand.ts): spelling fixed, "it" and "same
-- again" filled in, a follow-up kept with what was just said. Migration 089 added the switch and left it off; the owner asked for it on,
-- 2026-12-16, after everyday follow-ups ("how many left", "price?") were being read on their own. Each question then makes one more call to
-- the main chat model, with the recent turns of that chat (personal details already removed). Figures still come only from the data.
-- An admin can turn it off again on the AI quality screen. Safe to re-run: it does not turn it back on once an admin has changed it since.
update public.ai_settings set value = 'on', updated_at = now()
 where key = 'understand' and value = 'off' and updated_at < '2026-12-16';
