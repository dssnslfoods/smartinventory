-- Minimal stand-in for the Supabase platform pieces v12+ rely on.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated;
CREATE TABLE auth.users (id UUID PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS
  $$ SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.sub', true), ''),
                     NULLIF(current_setting('request.jwt.claims', true), '')::JSONB ->> 'sub')::UUID $$;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;

CREATE TABLE public.companies (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), slug TEXT UNIQUE, name TEXT);
CREATE TABLE public.user_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id), company_id UUID REFERENCES companies(id),
  role TEXT, is_active BOOLEAN DEFAULT true, full_name TEXT, email TEXT);
CREATE FUNCTION public.get_my_role() RETURNS TEXT LANGUAGE sql SECURITY DEFINER STABLE AS
  $$ SELECT COALESCE((SELECT role FROM public.user_profiles WHERE id = auth.uid()), 'guest') $$;
CREATE FUNCTION public.get_my_company_id() RETURNS UUID LANGUAGE sql SECURITY DEFINER STABLE AS
  $$ SELECT company_id FROM public.user_profiles WHERE id = auth.uid() $$;
CREATE FUNCTION public.update_updated_at() RETURNS TRIGGER LANGUAGE plpgsql AS
  $$ BEGIN NEW.updated_at = NOW(); RETURN NEW; END $$;
-- Supabase default: API roles get table privileges on public; RLS decides.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated;

-- Realtime (v28): the pieces the price broadcast uses. realtime.send mirrors
-- Supabase's own: it adds a random "id" to the payload unless one is there,
-- and writes the row. realtime.topic() reads the channel a test "joins".
CREATE SCHEMA realtime;
GRANT USAGE ON SCHEMA realtime TO anon, authenticated;
CREATE TABLE realtime.messages (
  id UUID DEFAULT gen_random_uuid(), topic TEXT, extension TEXT, payload JSONB,
  event TEXT, private BOOLEAN, inserted_at TIMESTAMP DEFAULT now());
ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON realtime.messages TO anon, authenticated;
CREATE FUNCTION realtime.topic() RETURNS TEXT LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('realtime.topic', true), '') $$;
GRANT EXECUTE ON FUNCTION realtime.topic() TO anon, authenticated;
CREATE FUNCTION realtime.send(payload JSONB, event TEXT, topic TEXT, private BOOLEAN DEFAULT true)
RETURNS VOID LANGUAGE sql SECURITY DEFINER AS
  $$ INSERT INTO realtime.messages (topic, extension, payload, event, private)
     VALUES (topic, 'broadcast',
             CASE WHEN payload ? 'id' THEN payload
                  ELSE jsonb_set(payload, '{id}', to_jsonb(gen_random_uuid())) END,
             event, private) $$;

-- Storage and Realtime publication (v32): the pieces the proof-photo policies
-- and the delivery feed use. storage.foldername mirrors Supabase's own.
CREATE SCHEMA storage;
GRANT USAGE ON SCHEMA storage TO anon, authenticated;
CREATE TABLE storage.buckets (
  id TEXT PRIMARY KEY, name TEXT, public BOOLEAN DEFAULT false,
  file_size_limit BIGINT, allowed_mime_types TEXT[]);
CREATE TABLE storage.objects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id TEXT REFERENCES storage.buckets(id), name TEXT, UNIQUE (bucket_id, name));
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO anon, authenticated;
CREATE FUNCTION storage.foldername(name TEXT) RETURNS TEXT[] LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE _parts TEXT[];
BEGIN
  SELECT string_to_array(name, '/') INTO _parts;
  RETURN _parts[1:array_length(_parts, 1) - 1];
END $$;
GRANT EXECUTE ON FUNCTION storage.foldername(TEXT) TO anon, authenticated;
CREATE PUBLICATION supabase_realtime;
