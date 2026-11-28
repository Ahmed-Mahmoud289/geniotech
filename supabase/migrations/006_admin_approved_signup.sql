create table if not exists public.signup_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  username text not null unique check (username = lower(username)),
  full_name text not null,
  contact_email text not null,
  role app_role not null check (role in ('teacher','student','parent')),
  age int check (age between 4 and 18),
  child_usernames text[] not null default array[]::text[],
  status text not null default 'pending' check (status in ('pending','approved')),
  approval_token_hash text unique,
  expires_at timestamptz not null default now() + interval '48 hours',
  created_at timestamptz not null default now()
);

alter table public.signup_requests enable row level security;
revoke all on public.signup_requests from anon, authenticated;
grant all on public.signup_requests to service_role;
