-- AgrImpact : stockage fiable des codes de confirmation (inscription / connexion)
-- Utilisée par lib/auth/otpStore.ts via la clé service role uniquement.
-- RLS activée SANS politique : personne ne peut lire les codes avec la clé publique.

create table if not exists public.auth_otp_codes (
  id uuid primary key default gen_random_uuid(),
  identifier text not null unique,
  code_hash text not null,
  type text not null default 'login' check (type in ('signup', 'login')),
  attempts integer not null default 0,
  used boolean not null default false,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.auth_otp_codes enable row level security;

create index if not exists auth_otp_codes_expires_at_idx on public.auth_otp_codes (expires_at);
