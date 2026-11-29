-- Prevent direct API calls to trigger helpers. The RLS helper remains callable
-- by signed-in users because the staff policies call it during access checks.
revoke execute on function public.create_profile_for_new_user() from public, anon, authenticated;
revoke execute on function public.is_staff() from public, anon;
grant execute on function public.is_staff() to authenticated;

