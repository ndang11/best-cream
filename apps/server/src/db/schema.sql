-- ==============================================================================
-- Best Cream — Supabase Profiles & Role-Based Authorization Schema
-- ==============================================================================
-- Run this in your Supabase Project's SQL Editor (https://app.supabase.com)
-- This creates the `public.profiles` table and triggers to sync with `auth.users`.

-- 1. Create custom role enum if not exists
DO $$ BEGIN
  CREATE TYPE public.user_role AS ENUM ('customer', 'staff', 'sales', 'admin');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- 2. Create public.profiles table
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT,
  phone TEXT,
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'staff', 'sales', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.daily_menus ADD COLUMN IF NOT EXISTS available_flavors JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.daily_menus ADD COLUMN IF NOT EXISTS notes TEXT;

-- 3. Enable Row Level Security (RLS)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- 4. RLS Policies
-- Users can view their own profile
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile"
  ON public.profiles FOR SELECT
  USING (auth.uid() = id);

-- Admins can view all profiles
DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
CREATE POLICY "Admins can view all profiles"
  ON public.profiles FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role = 'admin'
    )
  );

-- Users can update their own profile
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id);

-- 5. Automatically create or update profile on auth.users signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    COALESCE(NEW.raw_app_meta_data->>'role', NEW.raw_user_meta_data->>'role', 'customer')
  )
  ON CONFLICT (id) DO UPDATE
  SET full_name = COALESCE(EXCLUDED.full_name, public.profiles.full_name),
      role = COALESCE(EXCLUDED.role, public.profiles.role),
      updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 6. Attach trigger to auth.users
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT OR UPDATE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 7. Helper: Grant initial admin and sales roles to store staff
UPDATE public.profiles
SET role = 'admin'
WHERE email IN ('alex@bestcream.com', 'admin@bestcream.com');

UPDATE public.profiles
SET role = 'sales'
WHERE email IN ('sales@bestcream.com', 'staff@bestcream.com');

-- 8. Menu Items table
CREATE TABLE IF NOT EXISTS public.menu_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  flavor TEXT,
  description TEXT,
  price NUMERIC NOT NULL,
  original_price NUMERIC,
  discount_percent NUMERIC,
  in_stock BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  rating NUMERIC DEFAULT 5.0,
  image_url TEXT,
  is_special_offer BOOLEAN NOT NULL DEFAULT FALSE,
  offer_tag TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.menu_items ADD COLUMN IF NOT EXISTS original_price NUMERIC;
ALTER TABLE public.menu_items ADD COLUMN IF NOT EXISTS discount_percent NUMERIC;
ALTER TABLE public.menu_items ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.menu_items ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.menu_items ADD COLUMN IF NOT EXISTS is_special_offer BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.menu_items ADD COLUMN IF NOT EXISTS offer_tag TEXT;

-- 9. Product Reviews table
CREATE TABLE IF NOT EXISTS public.product_reviews (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  user_name TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
  comment TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Customer Favorites table
CREATE TABLE IF NOT EXISTS public.favorites (
  user_email TEXT NOT NULL,
  product_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_email, product_id)
);

-- 11. Toppings table
CREATE TABLE IF NOT EXISTS public.toppings (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tag TEXT,
  emoji TEXT,
  price NUMERIC NOT NULL,
  in_stock BOOLEAN NOT NULL DEFAULT TRUE
);

-- 12. Daily Menus table
CREATE TABLE IF NOT EXISTS public.daily_menus (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  available_flavors JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.daily_menus ADD COLUMN IF NOT EXISTS available_flavors JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.daily_menus ADD COLUMN IF NOT EXISTS notes TEXT;

-- 13. Orders table
CREATE TABLE IF NOT EXISTS public.orders (
  id TEXT PRIMARY KEY,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_amount NUMERIC NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'mtn-momo',
  phone_number TEXT NOT NULL DEFAULT '',
  customer_name TEXT,
  customer_email TEXT,
  payment_status TEXT DEFAULT 'paid',
  status TEXT NOT NULL DEFAULT 'pending',
  status_history JSONB DEFAULT '[]'::jsonb,
  cancel_reason TEXT,
  delivery_address TEXT,
  delivery_fee NUMERIC,
  distance_km NUMERIC,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  order_type TEXT,
  preferred_time TEXT,
  order_instructions TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.daily_menus ADD COLUMN IF NOT EXISTS available_flavors JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.daily_menus ADD COLUMN IF NOT EXISTS notes TEXT;

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_email TEXT;

