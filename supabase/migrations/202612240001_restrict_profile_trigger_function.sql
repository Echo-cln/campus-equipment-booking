-- Trigger-only profile bootstrap must not be callable through the public Data API.
revoke all on function public.create_profile_for_auth_user() from public, anon, authenticated;
grant execute on function public.create_profile_for_auth_user() to postgres;
