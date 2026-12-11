import nodemailer from 'nodemailer';
import { createHash } from 'crypto';
import { getSupabaseAdmin } from '../supabase/admin';

/**
 * Stockage des codes de confirmation.
 *
 * Avant : le code était gardé dans la mémoire du serveur (Map). Sur un hébergeur
 * comme Vercel, l'envoi du code et sa vérification tombent souvent sur deux
 * serveurs différents, donc le code "n'existait plus" au moment de le vérifier.
 * La copie de secours en base ne marchait pas non plus (table absente, et la clé
 * publique n'a pas le droit d'y écrire).
 *
 * Maintenant : le code est enregistré (haché) dans la table auth_otp_codes,
 * via le client service role, et on attend vraiment la fin de l'écriture.
 * La mémoire ne sert plus que de secours en développement local sans clé.
 */

const MAX_ATTEMPTS = 5;
const OTP_VALIDITY_MS = 10 * 60 * 1000;

interface OtpEntry {
  codeHash: string;
  expiresAt: number;
  attempts: number;
  type: 'signup' | 'login';
}

const otpMemoryStore = new Map<string, OtpEntry>();

function normalize(identifier: string): string {
  return identifier.trim().toLowerCase();
}

function hashCode(identifier: string, code: string): string {
  const pepper = process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || 'agrimpact-otp';
  return createHash('sha256').update(`${normalize(identifier)}:${code.trim()}:${pepper}`).digest('hex');
}

export function generateOtpCode(): string {
  // Code numérique à 6 chiffres
  return Math.floor(100000 + Math.random() * 900000).toString();
}

export async function saveOtp(identifier: string, code: string, type: 'signup' | 'login' = 'login'): Promise<void> {
  const key = normalize(identifier);
  const expiresAt = Date.now() + OTP_VALIDITY_MS;
  const codeHash = hashCode(key, code);

  const admin = getSupabaseAdmin();
  if (admin) {
    const { error } = await admin
      .from('auth_otp_codes')
      .upsert(
        {
          identifier: key,
          code_hash: codeHash,
          type,
          attempts: 0,
          used: false,
          expires_at: new Date(expiresAt).toISOString(),
          created_at: new Date().toISOString(),
        },
        { onConflict: 'identifier' }
      );
    if (error) {
      throw new Error(`Impossible d'enregistrer le code de confirmation (${error.message}).`);
    }
    return;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('Configuration serveur incomplète : SUPABASE_SERVICE_ROLE_KEY doit être définie.');
  }
  otpMemoryStore.set(key, { codeHash, expiresAt, attempts: 0, type });
}

export async function verifyOtp(identifier: string, inputCode: string): Promise<{ valid: boolean; error?: string }> {
  const key = normalize(identifier);
  const inputHash = hashCode(key, inputCode);
  const expiredMsg = 'Le code de confirmation a expiré (durée de validité 10 minutes). Veuillez en demander un nouveau.';
  const tooManyMsg = 'Trop de tentatives erronées. Veuillez redemander un nouveau code.';

  const admin = getSupabaseAdmin();
  if (admin) {
    const { data, error } = await admin
      .from('auth_otp_codes')
      .select('id, code_hash, attempts, used, expires_at')
      .eq('identifier', key)
      .maybeSingle();

    if (error) {
      return { valid: false, error: `Vérification impossible pour le moment (${error.message}).` };
    }
    if (!data || data.used) {
      return { valid: false, error: 'Aucun code de confirmation en attente. Veuillez en demander un nouveau.' };
    }
    if (new Date(data.expires_at).getTime() < Date.now()) {
      return { valid: false, error: expiredMsg };
    }
    if (data.attempts >= MAX_ATTEMPTS) {
      return { valid: false, error: tooManyMsg };
    }
    if (data.code_hash !== inputHash) {
      const attempts = data.attempts + 1;
      await admin.from('auth_otp_codes').update({ attempts }).eq('id', data.id);
      return { valid: false, error: `Code incorrect (${Math.max(0, MAX_ATTEMPTS - attempts)} tentative(s) restante(s)).` };
    }

    await admin.from('auth_otp_codes').update({ used: true }).eq('id', data.id);
    return { valid: true };
  }

  // Secours développement local (sans clé service role)
  const entry = otpMemoryStore.get(key);
  if (!entry) {
    return { valid: false, error: 'Aucun code de confirmation en attente. Veuillez en demander un nouveau.' };
  }
  if (Date.now() > entry.expiresAt) {
    otpMemoryStore.delete(key);
    return { valid: false, error: expiredMsg };
  }
  if (entry.attempts >= MAX_ATTEMPTS) {
    otpMemoryStore.delete(key);
    return { valid: false, error: tooManyMsg };
  }
  entry.attempts += 1;
  if (entry.codeHash !== inputHash) {
    return { valid: false, error: `Code incorrect (${MAX_ATTEMPTS - entry.attempts} tentative(s) restante(s)).` };
  }
  otpMemoryStore.delete(key);
  return { valid: true };
}

/**
 * Envoie le code de confirmation par email à l'utilisateur
 */
export async function sendOtpEmail(
  to: string,
  code: string,
  type: 'signup' | 'login',
  nom?: string
): Promise<{ sent: boolean; error?: string }> {
  const smtpHost = process.env.SMTP_HOST;
  const smtpPort = Number(process.env.SMTP_PORT) || 587;
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  const smtpFrom = process.env.SMTP_FROM || 'AGRIMPACT Sécurité <securite@agrimpact.sn>';

  const actionText = type === 'signup' ? 'création de votre compte' : 'connexion';
  const subject = `🔐 Votre code de confirmation AGRIMPACT : ${code}`;
  
  const textContent = `Bonjour ${nom || ''},\n\nVotre code de confirmation pour votre ${actionText} sur AGRIMPACT est : ${code}\n\nCe code est valable pendant 10 minutes.\nSi vous n'êtes pas à l'origine de cette demande, ignorez cet email.\n\nL'équipe AGRIMPACT Sénégal`;

  const htmlContent = `
<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f8fafc; margin: 0; padding: 20px; color: #1e293b; }
    .card { max-width: 480px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.04); }
    .head { background: #166534; padding: 24px; text-align: center; color: white; }
    .content { padding: 28px 24px; }
    .code-box { background: #f0fdf4; border: 2px dashed #16a34a; border-radius: 12px; padding: 18px; text-align: center; font-size: 32px; font-weight: 800; letter-spacing: 6px; color: #15803d; margin: 24px 0; font-family: monospace; }
    .footer { font-size: 11px; color: #94a3b8; text-align: center; padding: 16px; border-top: 1px solid #f1f5f9; background: #fafafa; }
  </style>
</head>
<body>
  <div class="card">
    <div class="head">
      <h2 style="margin:0; font-size: 20px;">🌱 AGRIMPACT SÉNÉGAL</h2>
      <p style="margin:4px 0 0 0; font-size: 12px; color: #bbf7d0;">Sécurité & Authentification</p>
    </div>
    <div class="content">
      <p style="margin-top:0; font-size: 14px; line-height: 1.5;">Bonjour <strong>${nom || 'Exploitant'}</strong>,</p>
      <p style="font-size: 13px; color: #475569; line-height: 1.5;">
        Voici votre code de sécurité unique pour valider votre <strong>${actionText}</strong> sur la plateforme AGRIMPACT :
      </p>
      <div class="code-box">${code}</div>
      <p style="font-size: 12px; color: #64748b; line-height: 1.5; margin-bottom: 0;">
        ⏱️ Ce code expire dans <strong>10 minutes</strong>. Ne le partagez avec personne.
      </p>
    </div>
    <div class="footer">
      © ${new Date().getFullYear()} AGRIMPACT Sénégal • Assistance : 33 800 12 12
    </div>
  </div>
</body>
</html>
  `;

  if (smtpHost && smtpUser && smtpPass) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        auth: { user: smtpUser, pass: smtpPass },
      });
      await transporter.sendMail({
        from: smtpFrom,
        to,
        subject,
        text: textContent,
        html: htmlContent,
      });
      return { sent: true };
    } catch (err: any) {
      console.warn('Erreur envoi OTP SMTP:', err);
      return { sent: false, error: err?.message };
    }
  }

  // Mode Ethereal / Log développement
  console.log(`\n======================================================`);
  console.log(`[AGRIMPACT OTP] Destinataire: ${to} | Code: ${code} | Type: ${type}`);
  console.log(`======================================================\n`);
  return { sent: false, error: 'Serveur SMTP non configuré dans .env.local' };
}

/**
 * Notifie l'administrateur en temps réel (email + log) lors d'une tentative de connexion ou inscription
 */
export async function notifyAdminAuthAttempt(params: {
  type: 'nouvelle_inscription' | 'connexion';
  userNom?: string;
  userEmail?: string;
  userPhone?: string;
  ip?: string;
  userAgent?: string;
}): Promise<void> {
  const { type, userNom, userEmail, userPhone, ip, userAgent } = params;
  const adminEmail = process.env.ADMIN_ALERT_EMAIL || 'fayethierno7@gmail.com';
  const now = new Date().toLocaleString('fr-FR', { timeZone: 'Africa/Dakar' });

  const labelType = type === 'nouvelle_inscription' ? 'NOUVELLE INSCRIPTION' : 'CONNEXION COMPTE';
  const subject = `🔔 [Alerte Admin] ${labelType} : ${userNom || userEmail || 'Utilisateur'}`;

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: sans-serif; background: #0f172a; color: #e2e8f0; padding: 20px; }
    .box { max-width: 500px; margin: 0 auto; background: #1e293b; border-radius: 12px; border: 1px solid #334155; padding: 20px; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: bold; background: #0284c7; color: white; }
    .row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #334155; font-size: 13px; }
    .row:last-child { border-bottom: none; }
    .val { font-weight: bold; color: #f8fafc; }
  </style>
</head>
<body>
  <div class="box">
    <div style="margin-bottom: 15px;">
      <span class="badge" style="background: ${type === 'nouvelle_inscription' ? '#16a34a' : '#6366f1'};">${labelType}</span>
    </div>
    <h3 style="margin-top:0; color: white;">Alerte d'accès plateforme AgrImpact</h3>
    <div class="row"><span>Date & Heure (Dakar) :</span><span class="val">${now}</span></div>
    <div class="row"><span>Nom :</span><span class="val">${userNom || 'Non renseigné'}</span></div>
    <div class="row"><span>Email :</span><span class="val">${userEmail || 'Non renseigné'}</span></div>
    <div class="row"><span>Téléphone :</span><span class="val">${userPhone || 'Non renseigné'}</span></div>
    <div class="row"><span>Adresse IP :</span><span class="val">${ip || 'Inconnue'}</span></div>
    <div class="row"><span>Navigateur :</span><span class="val" style="font-size:11px;">${userAgent ? userAgent.substring(0, 50) + '...' : 'Inconnu'}</span></div>
  </div>
</body>
</html>
  `;

  const smtpHost = process.env.SMTP_HOST;
  const smtpPort = Number(process.env.SMTP_PORT) || 587;
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  const smtpFrom = process.env.SMTP_FROM || 'AGRIMPACT Alertes <alertes@agrimpact.sn>';

  if (smtpHost && smtpUser && smtpPass) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        auth: { user: smtpUser, pass: smtpPass },
      });
      await transporter.sendMail({
        from: smtpFrom,
        to: adminEmail,
        subject,
        html,
      });
    } catch (err) {
      console.warn('Erreur notification email admin:', err);
    }
  }

  console.log(`\n🔔 [ADMIN NOTIFIED] ${labelType} -> ${userNom || userEmail} (${now})`);
}
