/* Public browser settings. The Supabase publishable/anon key is intended for
   browser use; RLS is the security boundary. Never put a service_role key here. */
window.SITE_CONFIG = Object.freeze({
  supabaseUrl: "https://tintwvmqaqwcvrmtywln.supabase.co",
  courseApiBaseUrl: "http://127.0.0.1:5500/course-api",
  courseApiTimeoutMs: 8000,
  supabaseAnonKey: "sb_publishable_v_6WkrShLaOQst-VwZrA2w_ub6LM6Od",
  requestTimeoutMs: 8000,
  pageSize: 5,
  calendarMinYear: 2000,
  calendarMaxYear: 2100
});
