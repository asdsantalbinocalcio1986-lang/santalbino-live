-- Web Push per SANTA Live: sottoscrizioni private, outbox idempotente e dispatcher.
-- Nessuna notifica viene inviata durante l'installazione della migrazione.
create schema if not exists extensions;
create extension if not exists pg_net with schema extensions;

create table if not exists public.santalbino_push_subscriptions (
  endpoint text primary key check (length(endpoint) between 1 and 2048),
  p256dh text not null,
  auth text not null,
  owner_token_hash text not null,
  user_agent text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.santalbino_push_outbox (
  id uuid primary key default gen_random_uuid(),
  dedupe_key text not null unique,
  match_id text not null,
  kind text not null check (kind in ('event','convocati','formazioni')),
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed')),
  attempt_count integer not null default 0,
  last_error text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists santalbino_push_outbox_pending_idx
  on public.santalbino_push_outbox (created_at) where status in ('pending','sending');
alter table public.santalbino_push_subscriptions enable row level security;
alter table public.santalbino_push_outbox enable row level security;
revoke all on table public.santalbino_push_subscriptions from public, anon, authenticated;
revoke all on table public.santalbino_push_outbox from public, anon, authenticated;
grant all on table public.santalbino_push_subscriptions to service_role;
grant all on table public.santalbino_push_outbox to service_role;

create or replace function public.queue_santalbino_push_notifications()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_event jsonb;
  v_match_id text;
  v_match jsonb;
  v_old_publication jsonb;
  v_new_publication jsonb;
  v_old_rosters jsonb;
  v_new_rosters jsonb;
  v_convocati text;
  v_publication_version text;
  v_dispatch_needed boolean := false;
begin
  v_match_id := coalesce(nullif(new.state #>> '{match,pollId}', ''), 'live-match');
  v_match := coalesce(new.state->'match', '{}'::jsonb);

  if jsonb_typeof(coalesce(new.state->'events', '[]'::jsonb)) = 'array' then
    for v_event in select value from jsonb_array_elements(coalesce(new.state->'events', '[]'::jsonb))
    loop
      if coalesce(v_event->>'id', '') <> ''
         and not exists (
           select 1 from jsonb_array_elements(coalesce(old.state->'events', '[]'::jsonb)) as previous_event(value)
           where previous_event.value->>'id' = v_event->>'id'
         ) then
        insert into public.santalbino_push_outbox(dedupe_key,match_id,kind,payload)
        values (
          'event:' || v_match_id || ':' || (v_event->>'id'), v_match_id, 'event',
          jsonb_build_object('event',v_event,'match',v_match,'path','index.html?view=live&pushTab=cron')
        ) on conflict (dedupe_key) do nothing;
        if found then v_dispatch_needed := true; end if;
      end if;
    end loop;
  end if;

  v_old_publication := coalesce(old.state #> '{publication,published}', '{}'::jsonb);
  v_new_publication := coalesce(new.state #> '{publication,published}', '{}'::jsonb);
  v_publication_version := coalesce(nullif(new.state #>> '{publication,publishedAt}', ''), md5(v_new_publication::text));
  v_convocati := coalesce(v_new_publication->>'convocati', '');
  if length(btrim(v_convocati)) > 0
     and v_convocati is distinct from coalesce(v_old_publication->>'convocati', '') then
    insert into public.santalbino_push_outbox(dedupe_key,match_id,kind,payload)
    values (
      'convocati:' || v_match_id || ':' || v_publication_version || ':' || md5(v_convocati), v_match_id, 'convocati',
      jsonb_build_object('match',v_match,'path','index.html?view=live&pushTab=cron#convocati')
    ) on conflict (dedupe_key) do nothing;
    if found then v_dispatch_needed := true; end if;
  end if;

  v_old_rosters := coalesce(v_old_publication->'rosters', '{}'::jsonb);
  v_new_rosters := coalesce(v_new_publication->'rosters', '{}'::jsonb);
  if v_new_rosters is distinct from v_old_rosters
     and (length(btrim(coalesce(v_new_rosters->>'home',''))) > 0
       or length(btrim(coalesce(v_new_rosters->>'away',''))) > 0) then
    insert into public.santalbino_push_outbox(dedupe_key,match_id,kind,payload)
    values (
      'formazioni:' || v_match_id || ':' || v_publication_version || ':' || md5(v_new_rosters::text), v_match_id, 'formazioni',
      jsonb_build_object('match',v_match,'path','index.html?view=live&pushTab=form#formazioni')
    ) on conflict (dedupe_key) do nothing;
    if found then v_dispatch_needed := true; end if;
  end if;

  -- Invio immediato dopo il commit; il job cron resta come recupero dei tentativi pendenti.
  if v_dispatch_needed then
    perform public.dispatch_santalbino_push_outbox();
  end if;
  return new;
end;
$$;
revoke all on function public.queue_santalbino_push_notifications() from public, anon, authenticated;
drop trigger if exists santalbino_queue_push_notifications on public.live_state;
create trigger santalbino_queue_push_notifications
after update of state on public.live_state
for each row when (old.state is distinct from new.state)
execute function public.queue_santalbino_push_notifications();

create or replace function public.dispatch_santalbino_push_outbox()
returns void language plpgsql security definer
set search_path = pg_catalog, public, vault, net
as $$
declare v_dispatch_secret text;
begin
  select decrypted_secret into v_dispatch_secret
  from vault.decrypted_secrets where name='santalbino_push_dispatch_secret' limit 1;
  if coalesce(v_dispatch_secret,'')='' then return; end if;
  perform net.http_post(
    url := 'https://iedjwctzdvinapwsbwua.supabase.co/functions/v1/santalbino-push',
    headers := jsonb_build_object('Content-Type','application/json','x-santalive-dispatch-secret',v_dispatch_secret),
    body := jsonb_build_object('action','dispatch_pending','limit',30),
    timeout_milliseconds := 10000
  );
end;
$$;
revoke all on function public.dispatch_santalbino_push_outbox() from public, anon, authenticated;
do $$
begin
  if not exists (select 1 from cron.job where jobname='santalbino-push-outbox-dispatch') then
    perform cron.schedule('santalbino-push-outbox-dispatch','* * * * *',
      'select public.dispatch_santalbino_push_outbox();');
  end if;
end;
$$;
