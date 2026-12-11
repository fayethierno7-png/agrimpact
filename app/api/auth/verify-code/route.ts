import { NextRequest, NextResponse } from 'next/server';
import { verifyOtp } from '../../../../lib/auth/otpStore';
import { getSupabaseAdmin } from '../../../../lib/supabase/admin';
import { rateLimit, getClientIdentifier } from '../../../../lib/security/rateLimiter';

export const dynamic = 'force-dynamic';

/**
 * POST /api/auth/verify-code
 *
 * Vérifie le code reçu par email. Pour une inscription (type 'signup'),
 * crée ensuite le compte Supabase déjà CONFIRMÉ : le code AgrImpact a prouvé
 * que l'email appartient bien à la personne.
 *
 * Avant, l'appli appelait supabase.auth.signUp() après le code. Comme
 * "Confirm email" est activé dans Supabase, le compte restait "non confirmé",
 * sans session : la personne ne pouvait ni entrer ni se connecter.
 */
export async function POST(req: NextRequest) {
  try {
    const rl = rateLimit(getClientIdentifier(req, 'verify_otp'), 20, 10 * 60_000);
    if (!rl.success) {
      return NextResponse.json(
        { success: false, error: `Trop de tentatives. Veuillez patienter ${rl.reset} secondes.` },
        { status: 429 }
      );
    }

    const body = await req.json();
    const { identifier, email, code, type, password, nom, telephone, region, culture, surfaceHa } = body;

    const targetEmail = String(email || (identifier && identifier.includes('@') ? identifier : '')).trim().toLowerCase();

    if (!targetEmail || !code) {
      return NextResponse.json(
        { success: false, error: 'Email et code de confirmation requis.' },
        { status: 400 }
      );
    }

    const verification = await verifyOtp(targetEmail, String(code));

    if (!verification.valid) {
      return NextResponse.json(
        { success: false, error: verification.error || 'Code invalide.' },
        { status: 400 }
      );
    }

    if (type !== 'signup') {
      return NextResponse.json({ success: true, message: 'Code vérifié avec succès.' });
    }

    // ---- Inscription : création du compte confirmé ----
    if (!password || String(password).length < 6) {
      return NextResponse.json(
        { success: false, error: 'Le mot de passe doit comporter au moins 6 caractères.' },
        { status: 400 }
      );
    }

    const admin = getSupabaseAdmin();
    if (!admin) {
      return NextResponse.json(
        { success: false, error: 'Configuration serveur incomplète : SUPABASE_SERVICE_ROLE_KEY doit être définie.' },
        { status: 500 }
      );
    }

    const userMetadata = {
      nom: nom || targetEmail.split('@')[0],
      telephone: telephone || '',
      region: region || undefined,
      culture: culture || undefined,
      surfaceHa: surfaceHa || undefined,
    };

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: targetEmail,
      password: String(password),
      email_confirm: true,
      user_metadata: userMetadata,
    });

    if (created?.user) {
      return NextResponse.json({ success: true, userId: created.user.id, message: 'Compte créé et confirmé.' });
    }

    // L'email existe déjà : on ne débloque que les comptes jamais confirmés
    // (personnes coincées par l'ancien bug). Un compte confirmé doit se connecter.
    const alreadyExists =
      createError &&
      (createError.code === 'email_exists' ||
        createError.status === 422 ||
        /already (been )?registered|already exists/i.test(createError.message || ''));

    if (!alreadyExists) {
      return NextResponse.json(
        { success: false, error: createError?.message || 'Création du compte impossible.' },
        { status: 500 }
      );
    }

    const existing = await findUserByEmail(admin, targetEmail);
    if (!existing) {
      return NextResponse.json(
        { success: false, error: 'Un compte existe déjà avec cet email. Veuillez vous connecter.' },
        { status: 409 }
      );
    }

    if (existing.email_confirmed_at) {
      return NextResponse.json(
        { success: false, error: 'Un compte existe déjà avec cet email. Veuillez vous connecter.' },
        { status: 409 }
      );
    }

    const { error: updateError } = await admin.auth.admin.updateUserById(existing.id, {
      password: String(password),
      email_confirm: true,
      user_metadata: userMetadata,
    });
    if (updateError) {
      return NextResponse.json({ success: false, error: updateError.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, userId: existing.id, message: 'Compte confirmé.' });
  } catch (err: any) {
    console.error('Erreur verify-code:', err);
    return NextResponse.json(
      { success: false, error: 'Erreur lors de la vérification du code.' },
      { status: 500 }
    );
  }
}

async function findUserByEmail(admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>, email: string) {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error || !data?.users?.length) return null;
    const found = data.users.find((u) => (u.email || '').toLowerCase() === email);
    if (found) return found;
    if (data.users.length < 200) return null;
  }
  return null;
}
