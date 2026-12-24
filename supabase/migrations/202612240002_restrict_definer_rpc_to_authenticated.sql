-- These SECURITY DEFINER RPCs are used by signed-in application flows only.
-- Keep authenticated execution for RLS/workflow calls; remove PUBLIC and anon access.
revoke all on function public.is_admin() from public, anon;
revoke all on function public.reservation_slots(timestamptz,timestamptz) from public, anon;
revoke all on function public.start_reservation_conversation(uuid) from public, anon;

grant execute on function public.is_admin() to authenticated;
grant execute on function public.reservation_slots(timestamptz,timestamptz) to authenticated;
grant execute on function public.start_reservation_conversation(uuid) to authenticated;
