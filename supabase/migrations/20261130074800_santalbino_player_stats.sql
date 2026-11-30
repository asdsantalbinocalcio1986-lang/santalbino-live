-- Statistiche stagionali individuali e rettifiche manuali per ASD Sant'Albino Terme.
-- I valori automatici derivano da match_archive; questa tabella conserva soltanto gli scostamenti manuali.
create table if not exists public.santalbino_player_stat_adjustments (
  season_key text not null check (season_key ~ '^[0-9]{4}$'),
  player_key text not null check (length(btrim(player_key)) between 1 and 120),
  player_name text not null default '',
  starts_delta integer not null default 0,
  sub_appearances_delta integer not null default 0,
  yellow_delta integer not null default 0,
  red_delta integer not null default 0,
  team_goals_delta integer not null default 0,
  team_assists_delta integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (season_key, player_key)
);

create index if not exists santalbino_player_stat_adjustments_season_idx
  on public.santalbino_player_stat_adjustments (season_key);

alter table public.santalbino_player_stat_adjustments enable row level security;

drop policy if exists "Public can read SantAlbino season statistics adjustments"
  on public.santalbino_player_stat_adjustments;
create policy "Public can read SantAlbino season statistics adjustments"
  on public.santalbino_player_stat_adjustments
  for select to anon, authenticated
  using (true);

drop policy if exists "Only SantAlbino admin can insert season statistics adjustments"
  on public.santalbino_player_stat_adjustments;
create policy "Only SantAlbino admin can insert season statistics adjustments"
  on public.santalbino_player_stat_adjustments
  for insert to authenticated
  with check (public.is_santalbino_admin());

drop policy if exists "Only SantAlbino admin can update season statistics adjustments"
  on public.santalbino_player_stat_adjustments;
create policy "Only SantAlbino admin can update season statistics adjustments"
  on public.santalbino_player_stat_adjustments
  for update to authenticated
  using (public.is_santalbino_admin())
  with check (public.is_santalbino_admin());

grant select on table public.santalbino_player_stat_adjustments to anon, authenticated;
grant insert, update on table public.santalbino_player_stat_adjustments to authenticated;

notify pgrst, 'reload schema';
