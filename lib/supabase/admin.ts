import { createClient, SupabaseClient } from '@supabase/supabase-js';

/**
 * Client Supabase "service role", réservé au code serveur (routes /api).
 * Ne JAMAIS l'importer dans un composant client : la clé donne tous les droits.
 * Nécessite SUPABASE_SERVICE_ROLE_KEY dans .env.local (et sur l'hébergeur).
 */
export function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Cherche un compte Supabase Auth par email (pages de 200 comptes).
 */
export async function findUserByEmail(admin: SupabaseClient, email: string) {
  const target = email.trim().toLowerCase();
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error || !data?.users?.length) return null;
    const found = data.users.find((u) => (u.email || '').toLowerCase() === target);
    if (found) return found;
    if (data.users.length < 200) return null;
  }
  return null;
}
