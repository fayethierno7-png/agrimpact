import { NextRequest, NextResponse } from 'next/server';
import { generateOtpCode, saveOtp, verifyOtp } from '../../../../lib/auth/otpStore';
import { sendOtpViaResend } from '../../../../lib/email/resend';
import { getSupabaseAdmin, findUserByEmail } from '../../../../lib/supabase/admin';
import { rateLimit, getClientIdentifier } from '../../../../lib/security/rateLimiter';

export const dynamic = 'force-dynamic';

/**
 * Mot de passe oublié, en deux étapes :
 * - { action: 'send', email } : envoie un code à 6 chiffres à l'adresse du compte.
 * - { action: 'confirm', email, code, password } : vérifie le code et enregistre le nouveau mot de passe.
 *
 * Les codes de réinitialisation sont rangés sous "reset:<email>" dans auth_otp_codes,
 * séparés des codes d'inscription et de connexion.
 */
const GENERIC_SENT_MESSAGE =
  'Si un compte AgrImpact existe avec cette adresse, un code de confirmation vient de lui être envoyé.';

function resetKey(email: string) {
  return `reset:${email}`;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const action = body?.action;
    const email = String(body?.email || '').trim().toLowerCase();

    if (!email || !email.includes('@')) {
      return NextResponse.json({ success: false, error: 'Veuillez saisir une adresse email valide.' }, { status: 400 });
    }

    const admin = getSupabaseAdmin();
    if (!admin) {
      return NextResponse.json(
        { success: false, error: 'Configuration serveur incomplète : la réinitialisation est indisponible pour le moment.' },
        { status: 500 }
      );
    }

    if (action === 'send') {
      const rl = rateLimit(getClientIdentifier(req, 'reset_send'), 5, 10 * 60_000);
      if (!rl.success) {
        return NextResponse.json(
          { success: false, error: `Trop de demandes. Veuillez patienter ${rl.reset} secondes avant de réessayer.` },
          { status: 429 }
        );
      }

      const user = await findUserByEmail(admin, email);
      // Même réponse que le compte existe ou non, pour ne pas révéler qui est inscrit.
      if (!user) {
        return NextResponse.json({ success: true, message: GENERIC_SENT_MESSAGE });
      }

      const code = generateOtpCode();
      await saveOtp(resetKey(email), code, 'login');

      const result = await sendOtpViaResend({
        to: email,
        code,
        type: 'reset',
        nom: (user.user_metadata as any)?.nom,
      });
      if (!result.success) {
        console.error('Échec envoi code réinitialisation:', result.error);
        return NextResponse.json(
          { success: false, error: "L'email n'a pas pu être envoyé. Veuillez réessayer dans quelques minutes." },
          { status: 500 }
        );
      }

      return NextResponse.json({ success: true, message: GENERIC_SENT_MESSAGE });
    }

    if (action === 'confirm') {
      const rl = rateLimit(getClientIdentifier(req, 'reset_confirm'), 20, 10 * 60_000);
      if (!rl.success) {
        return NextResponse.json(
          { success: false, error: `Trop de tentatives. Veuillez patienter ${rl.reset} secondes.` },
          { status: 429 }
        );
      }

      const code = String(body?.code || '').trim();
      const password = String(body?.password || '');
      if (!/^\d{6}$/.test(code)) {
        return NextResponse.json({ success: false, error: 'Le code doit contenir 6 chiffres.' }, { status: 400 });
      }
      if (password.length < 6) {
        return NextResponse.json(
          { success: false, error: 'Le nouveau mot de passe doit contenir au moins 6 caractères.' },
          { status: 400 }
        );
      }

      const check = await verifyOtp(resetKey(email), code);
      if (!check.valid) {
        return NextResponse.json({ success: false, error: check.error || 'Code invalide.' }, { status: 400 });
      }

      const user = await findUserByEmail(admin, email);
      if (!user) {
        return NextResponse.json({ success: false, error: 'Aucun compte trouvé pour cette adresse.' }, { status: 404 });
      }

      // Le code reçu par email prouve l'accès à la boîte : l'adresse peut être marquée confirmée.
      const { error } = await admin.auth.admin.updateUserById(user.id, { password, email_confirm: true });
      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }

      return NextResponse.json({ success: true, message: 'Mot de passe modifié. Vous pouvez vous connecter.' });
    }

    return NextResponse.json({ success: false, error: 'Action inconnue.' }, { status: 400 });
  } catch (err: any) {
    console.error('Erreur API /api/auth/reset-password:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Erreur serveur lors de la réinitialisation.' },
      { status: 500 }
    );
  }
}
