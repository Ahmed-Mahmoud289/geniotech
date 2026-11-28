create table if not exists public.ai_chat_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  request_count int not null default 0 check (request_count between 1 and 20),
  primary key (user_id, window_start)
);

alter table public.ai_chat_usage enable row level security;
revoke all on public.ai_chat_usage from public, anon, authenticated;
grant all on public.ai_chat_usage to service_role;

create or replace function public.consume_ai_chat_quota(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_window_start timestamptz := to_timestamp(floor(extract(epoch from now()) / 3600) * 3600);
  v_request_count int;
begin
  delete from public.ai_chat_usage
  where user_id = p_user_id
    and window_start < v_window_start - interval '24 hours';

  insert into public.ai_chat_usage (user_id, window_start, request_count)
  values (p_user_id, v_window_start, 1)
  on conflict (user_id, window_start) do update
    set request_count = public.ai_chat_usage.request_count + 1
    where public.ai_chat_usage.request_count < 20
  returning request_count into v_request_count;

  return found;
end;
$$;

revoke all on function public.consume_ai_chat_quota(uuid) from public, anon, authenticated;
grant execute on function public.consume_ai_chat_quota(uuid) to service_role;
