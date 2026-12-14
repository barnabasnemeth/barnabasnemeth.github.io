begin;

create table public.order_submission_pauses (
  id uuid primary key default gen_random_uuid(),
  starts_on date not null,
  ends_on date not null,
  message text not null default '',
  constraint order_submission_pause_dates check (ends_on >= starts_on),
  constraint order_submission_pause_message_length check (char_length(message) <= 1000)
);

alter table public.order_submission_pauses enable row level security;
revoke all on public.order_submission_pauses from public, anon, authenticated;
grant select on public.order_submission_pauses to anon, authenticated;
grant insert, update, delete on public.order_submission_pauses to authenticated;
grant all on public.order_submission_pauses to service_role;

create policy order_submission_pauses_read on public.order_submission_pauses
  for select to anon, authenticated using (true);

create policy order_submission_pauses_admin on public.order_submission_pauses
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

insert into public.order_submission_pauses (starts_on, ends_on, message)
values ('2026-12-24', '2027-01-04', 'Az ünnepi szünet alatt nem fogadunk online rendelést. Köszönjük a megértést!');

-- Keep the existing checkout implementation behind the guarded public RPC.
create schema if not exists private;
alter function public.submit_order(jsonb) set schema private;
revoke all on function private.submit_order(jsonb) from public, anon, authenticated, service_role;

create function public.submit_order(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (clock_timestamp() at time zone 'Europe/Budapest')::date;
  v_message text;
begin
  select coalesce(nullif(btrim(p.message), ''), 'Az online rendelés átmenetileg szünetel.')
    into v_message
  from public.order_submission_pauses p
  where v_today between p.starts_on and p.ends_on
  order by p.ends_on desc, p.starts_on desc, p.id
  limit 1;

  if found then
    raise exception using message = v_message, detail = 'order_submission_paused';
  end if;

  return private.submit_order(payload);
end;
$$;

revoke all on function public.submit_order(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.submit_order(jsonb) to anon, authenticated, service_role;

commit;
