import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAuthenticatedUser } from '../../../../lib/auth/serverAuth';
import { supabase as defaultClient, isSupabaseConfigured } from '../../../../lib/supabase/client';
import { isSuperadminEmail } from '../../../../lib/auth/superadmins';

export const dynamic = 'force-dynamic';

function getAdminClient(authHeader?: string | null) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (url && serviceKey) {
    return createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  // Sans clé service_role, il faut au moins transmettre le JWT de l'admin
  // pour que les policies RLS (is_admin()) puissent l'identifier — sans quoi
  // l'écriture est systématiquement bloquée par RLS sans jamais d'erreur claire.
  if (url && anonKey && authHeader) {
    return createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authHeader.trim() } },
    });
  }
  return defaultClient;
}

export interface ContactSettings {
  support_phone: string;
  support_phone_visible: boolean;
  contact_email: string;
  contact_email_visible: boolean;
  whatsapp_link: string;
  whatsapp_visible: boolean;
  social_link: string;
  social_visible: boolean;
  global_visible: boolean;
  updated_at?: string;
}

const DEFAULT_SETTINGS: ContactSettings = {
  support_phone: '+221 33 800 12 12',
  support_phone_visible: true,
  contact_email: 'contact@agrimpact.sn',
  contact_email_visible: true,
  whatsapp_link: 'https://wa.me/221771234567',
  whatsapp_visible: true,
  social_link: 'https://facebook.com/agrimpact',
  social_visible: true,
  global_visible: true,
};

let cachedContactSettings: ContactSettings | null = null;
let contactCacheExpiresAt = 0;

// GET : Public (utilisé par le footer et les pages de contact)
export async function GET() {
  try {
    const now = Date.now();
    if (cachedContactSettings && now < contactCacheExpiresAt) {
      return NextResponse.json(
        { success: true, settings: cachedContactSettings, fromCache: true },
        {
          headers: {
            'Cache-Control': 'public, s-maxage=1800, stale-while-revalidate=86400',
          },
        }
      );
    }

    const supabase = getAdminClient();
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('app_settings')
        .select('*')
        .eq('id', 'contact_settings')
        .maybeSingle();

      if (!error && data) {
        const settings: ContactSettings = {
          support_phone: data.support_phone,
          support_phone_visible: data.support_phone_visible ?? true,
          contact_email: data.contact_email,
          contact_email_visible: data.contact_email_visible ?? true,
          whatsapp_link: data.whatsapp_link,
          whatsapp_visible: data.whatsapp_visible ?? true,
          social_link: data.social_link,
          social_visible: data.social_visible ?? true,
          global_visible: data.global_visible ?? true,
          updated_at: data.updated_at,
        };

        cachedContactSettings = settings;
        contactCacheExpiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes

        return NextResponse.json(
          { success: true, settings },
          {
            headers: {
              'Cache-Control': 'public, s-maxage=1800, stale-while-revalidate=86400',
            },
          }
        );
      }
    }

    return NextResponse.json(
      { success: true, settings: cachedContactSettings || DEFAULT_SETTINGS },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=1800, stale-while-revalidate=86400',
        },
      }
    );
  } catch (err: any) {
    return NextResponse.json({
      success: true,
      settings: cachedContactSettings || DEFAULT_SETTINGS,
    });
  }
}

// PUT : Admin uniquement
export async function PUT(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    const roleCookie = req.cookies.get('agri_user_role')?.value;

    const isAdmin =
      user?.role === 'superadmin' ||
      user?.role === 'admin' ||
      isSuperadminEmail(user?.email) ||
      roleCookie === 'superadmin' ||
      roleCookie === 'admin';

    if (!isAdmin) {
      return NextResponse.json(
        { success: false, error: 'Accès réservé aux administrateurs.' },
        { status: 403 }
      );
    }

    const body: Partial<ContactSettings> = await req.json();

    const payload: ContactSettings = {
      support_phone: body.support_phone?.trim() || DEFAULT_SETTINGS.support_phone,
      support_phone_visible: Boolean(body.support_phone_visible),
      contact_email: body.contact_email?.trim() || DEFAULT_SETTINGS.contact_email,
      contact_email_visible: Boolean(body.contact_email_visible),
      whatsapp_link: body.whatsapp_link?.trim() || DEFAULT_SETTINGS.whatsapp_link,
      whatsapp_visible: Boolean(body.whatsapp_visible),
      social_link: body.social_link?.trim() || DEFAULT_SETTINGS.social_link,
      social_visible: Boolean(body.social_visible),
      global_visible: Boolean(body.global_visible ?? true),
      updated_at: new Date().toISOString(),
    };

    // Persistance dans Supabase — condition du succès annoncé à l'admin
    if (!isSupabaseConfigured) {
      return NextResponse.json(
        { success: false, error: 'Base de données non configurée : les coordonnées ne peuvent pas être enregistrées.' },
        { status: 500 }
      );
    }

    const authHeader = req.headers.get('authorization');
    const supabase = getAdminClient(authHeader);
    if (!supabase) {
      return NextResponse.json(
        { success: false, error: 'Base de données non configurée : les coordonnées ne peuvent pas être enregistrées.' },
        { status: 500 }
      );
    }

    const { data, error: upsertError } = await supabase
      .from('app_settings')
      .upsert({ id: 'contact_settings', ...payload, updated_by: user?.id }, { onConflict: 'id' })
      .select('id, support_phone');

    if (upsertError) {
      console.error('Erreur upsert app_settings:', upsertError);
      return NextResponse.json(
        { success: false, error: upsertError.message || 'Erreur base de données lors de l\'enregistrement.' },
        { status: 500 }
      );
    }

    if (!data || data.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Enregistrement non confirmé en base (permissions insuffisantes).' },
        { status: 500 }
      );
    }

    // Ne mettre à jour le cache mémoire qu'une fois la persistance réellement confirmée
    cachedContactSettings = payload;
    contactCacheExpiresAt = Date.now() + 60 * 60 * 1000;

    return NextResponse.json({
      success: true,
      message: 'Coordonnées de contact mises à jour avec succès.',
      settings: payload,
    });
  } catch (err: any) {
    console.error('Erreur mise à jour settings:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Erreur serveur.' },
      { status: 500 }
    );
  }
}
