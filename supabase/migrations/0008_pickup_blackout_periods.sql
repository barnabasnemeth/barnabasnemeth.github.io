begin;

-- Preserve the configured dates and messages as pickup blackouts.
insert into public.blackout_ranges (id, starts_on, ends_on, blocks_cakes_only, message)
select id, starts_on, ends_on, false,
  case
    when message = 'Az ünnepi szünet alatt nem fogadunk online rendelést. Köszönjük a megértést!'
      then 'Az ünnepi szünet alatt nincs átvétel. Kérjük, válasszon másik napot.'
    else message
  end
from public.order_submission_pauses;

-- Restore checkout with its existing server-side validation of pickup dates.
drop function public.submit_order(jsonb);
alter function private.submit_order(jsonb) set schema public;
grant execute on function public.submit_order(jsonb) to anon, authenticated, service_role;

alter table public.order_submission_pauses set schema private;
revoke all on private.order_submission_pauses from public, anon, authenticated, service_role;
notify pgrst, 'reload schema';

commit;
