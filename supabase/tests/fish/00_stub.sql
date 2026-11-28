-- Minimal stand-in for the Supabase platform pieces v12+ rely on.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated;
CREATE TABLE auth.users (id UUID PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID $$;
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
