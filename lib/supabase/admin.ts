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
