-- Mackindro Supabase Row-Level Security (RLS) Policy
ALTER TABLE IF EXISTS public.devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.pairing_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.device_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own devices" ON public.devices;
CREATE POLICY "Users read own devices" ON public.devices
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users insert own devices" ON public.devices;
CREATE POLICY "Users insert own devices" ON public.devices
  FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users update own devices" ON public.devices;
CREATE POLICY "Users update own devices" ON public.devices
  FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users delete own devices" ON public.devices;
CREATE POLICY "Users delete own devices" ON public.devices
  FOR DELETE USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own pairing sessions" ON public.pairing_sessions;
CREATE POLICY "Users manage own pairing sessions" ON public.pairing_sessions
  FOR ALL USING (auth.uid() = initiator_user_id) WITH CHECK (auth.uid() = initiator_user_id);

DROP POLICY IF EXISTS "Users manage own device links" ON public.device_links;
CREATE POLICY "Users manage own device links" ON public.device_links
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
