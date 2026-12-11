-- AgrImpact : correction de l'inscription + base de la console admin
-- Projet Supabase : xtizlewxnrttymtydqka
-- Sections 1 à 6 APPLIQUÉES le 2026-12-11 (migration inscription_profil_et_console_admin), sur l'accord de Mame.
-- (Déjà appliquée sur Supabase le 2026-12-11 : fichier gardé pour l'historique, ne pas relancer.)

-------------------------------------------------------------------
-- 1. Fonction utilitaire : l'utilisateur connecté est-il admin ?
-------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where user_id = auth.uid() and role in ('admin', 'superadmin')
  );
$$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-------------------------------------------------------------------
-- 2. Créer le profil automatiquement à chaque inscription
--    + enregistrer l'événement "inscription" (sert aux notifications)
-------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  insert into public.profiles (user_id, nom, telephone_contact)
  values (
    new.id,
    coalesce(
      nullif(trim(new.raw_user_meta_data->>'nom'), ''),
      nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
      split_part(new.email, '@', 1)
    ),
    nullif(trim(new.raw_user_meta_data->>'telephone'), '')
  )
  on conflict (user_id) do nothing;

  insert into public.events (user_id, type_event, metadata)
  values (new.id, 'inscription', jsonb_build_object('source', 'signup'));

  return new;
end;
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Rattrapage : créer le profil manquant des comptes déjà inscrits (1 compte aujourd'hui)
insert into public.profiles (user_id, nom)
select u.id, split_part(u.email, '@', 1)
from auth.users u
where not exists (select 1 from public.profiles p where p.user_id = u.id);

-------------------------------------------------------------------
-- 3. Laisser les admins gérer les comptes
--    admin : plan, statut (suspendre/réactiver), dates d'essai/abonnement
--    superadmin : tout, y compris le rôle
-------------------------------------------------------------------
create or replace function public.protect_privileged_profile_columns()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_role text;
begin
  if auth.role() = 'service_role' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.plan := 'free';
    new.role := 'producteur';
    new.statut_compte := 'actif';
    new.essai_expire_le := coalesce(new.essai_expire_le, now() + interval '7 days');
    new.abonnement_expire_le := null;
    return new;
  end if;

  select role into v_role from public.profiles where user_id = auth.uid();

  if v_role = 'superadmin' then
    return new;
  elsif v_role = 'admin' then
    new.role := old.role;
    return new;
  end if;

  new.plan := old.plan;
  new.role := old.role;
  new.statut_compte := old.statut_compte;
  new.essai_expire_le := old.essai_expire_le;
  new.abonnement_expire_le := old.abonnement_expire_le;
  return new;
end;
$$;
revoke execute on function public.protect_privileged_profile_columns() from public, anon, authenticated;

-------------------------------------------------------------------
-- 4. Droits de lecture/gestion pour la console admin
-------------------------------------------------------------------
create policy "Admins read all profiles" on public.profiles
  for select to authenticated using (public.is_admin());
create policy "Admins update profiles" on public.profiles
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "Admins read all farms" on public.farms
  for select to authenticated using (public.is_admin());
create policy "Admins read all plots" on public.plots
  for select to authenticated using (public.is_admin());
create policy "Admins read all alerts" on public.alerts
  for select to authenticated using (public.is_admin());

-- L'ancienne règle ne laissait lire les événements qu'au rôle 'admin', pas 'superadmin'
drop policy if exists "Events Admin Read" on public.events;
create policy "Events Admin Read" on public.events
  for select to authenticated using (auth.uid() = user_id or public.is_admin());

-------------------------------------------------------------------
-- 5. Liste des utilisateurs pour la console (avec email, réservé aux admins)
-------------------------------------------------------------------
create or replace function public.admin_list_users()
returns table (
  user_id uuid, email text, inscrit_le timestamptz, email_confirme boolean,
  derniere_connexion timestamptz, nom text, telephone text, plan text, role text,
  statut_compte text, essai_expire_le timestamptz, abonnement_expire_le timestamptz,
  nb_exploitations bigint
)
language plpgsql stable security definer
set search_path = public, auth
as $$
begin
  if not public.is_admin() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  return query
    select u.id, u.email::text, u.created_at, u.email_confirmed_at is not null,
           u.last_sign_in_at, p.nom, p.telephone_contact, p.plan, p.role,
           p.statut_compte, p.essai_expire_le, p.abonnement_expire_le,
           (select count(*) from public.farms f where f.user_id = u.id)
    from auth.users u
    left join public.profiles p on p.user_id = u.id
    order by u.created_at desc;
end;
$$;
revoke execute on function public.admin_list_users() from public, anon;
grant execute on function public.admin_list_users() to authenticated;

-------------------------------------------------------------------
-- 6. Notifications en direct dans la console (Realtime sur les événements)
-------------------------------------------------------------------
alter publication supabase_realtime add table public.events;
