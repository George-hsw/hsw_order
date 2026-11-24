-- The Analytics agent can go live: its two tools are wired to the same rules as the Analytics screen. Admin only (app_events is admin only).
-- The edge function hides the agent when the analytics module is not wired in, so this is safe to apply before the function is deployed.
update public.ai_agents set status = 'active' where agent = 'analytics' and version = 1 and status = 'draft';
