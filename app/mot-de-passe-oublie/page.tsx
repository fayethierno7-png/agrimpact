'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Sprout, ArrowLeft, Loader2, Eye, EyeOff, CheckCircle2 } from 'lucide-react';

type Step = 'email' | 'code' | 'done';

const inputClass =
  'w-full px-3.5 py-2.5 bg-stone-50 dark:bg-stone-800/80 border border-stone-200 dark:border-stone-700 rounded-xl text-xs text-stone-900 dark:text-stone-100 placeholder-stone-400 focus:bg-white dark:focus:bg-stone-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 transition-all';
const buttonClass =
  'w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-bold transition-colors disabled:opacity-60';

async function callResetApi(payload: Record<string, string>) {
  const res = await fetch('/api/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || 'Une erreur est survenue. Veuillez réessayer.');
  }
  return data as { success: true; message?: string };
}

export default function MotDePasseOubliePage() {
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const sendCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setInfo(null);
    const clean = email.trim().toLowerCase();
    if (!clean.includes('@')) {
      setError('Veuillez saisir une adresse email valide.');
      return;
    }
    setBusy(true);
    try {
      const data = await callResetApi({ action: 'send', email: clean });
      setInfo(data.message || 'Code envoyé.');
      setStep('code');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const confirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(code.trim())) {
      setError('Le code doit contenir 6 chiffres.');
      return;
    }
    if (password.length < 6) {
      setError('Le nouveau mot de passe doit contenir au moins 6 caractères.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Les deux mots de passe ne sont pas identiques.');
      return;
    }
    setBusy(true);
    try {
      await callResetApi({ action: 'confirm', email: email.trim().toLowerCase(), code: code.trim(), password });
      setStep('done');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col bg-stone-50 dark:bg-stone-950 min-h-screen text-stone-900 dark:text-stone-100">
      <div className="w-full bg-white dark:bg-stone-900 border-b border-stone-200/80 dark:border-stone-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex items-center text-xs text-stone-600 dark:text-stone-400">
          <Link href="/login" className="flex items-center gap-2 hover:text-[#0C2B1E] transition-colors">
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Retour à la connexion</span>
          </Link>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-md bg-white dark:bg-stone-900 p-6 sm:p-8 rounded-3xl border border-stone-200 dark:border-stone-800 shadow-sm">
          <div className="flex flex-col items-center gap-2 mb-6">
            <div className="w-11 h-11 rounded-2xl bg-emerald-800 flex items-center justify-center text-white shadow-md shadow-emerald-900/10">
              <Sprout className="w-6 h-6 text-emerald-300" />
            </div>
            <h1 className="text-lg font-black text-emerald-950 dark:text-emerald-200">Mot de passe oublié</h1>
            <p className="text-xs text-stone-500 dark:text-stone-400 text-center">
              {step === 'email' && 'Saisissez l’email de votre compte pour recevoir un code de confirmation.'}
              {step === 'code' && 'Saisissez le code reçu par email et choisissez un nouveau mot de passe.'}
              {step === 'done' && 'Votre mot de passe a bien été modifié.'}
            </p>
          </div>

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
          {info && step === 'code' && (
            <div className="mb-4 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300">
              {info}
            </div>
          )}

          {step === 'email' && (
            <form onSubmit={sendCode} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1.5">Adresse email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="votre@email.com"
                  className={inputClass}
                  required
                  autoFocus
                />
              </div>
              <button type="submit" disabled={busy} className={buttonClass}>
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                Recevoir le code
              </button>
            </form>
          )}

          {step === 'code' && (
            <form onSubmit={confirmReset} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1.5">Code à 6 chiffres</label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="123456"
                  className={`${inputClass} tracking-[0.4em] text-center font-bold`}
                  required
                  autoFocus
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1.5">Nouveau mot de passe</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    placeholder="Au moins 6 caractères"
                    className={`${inputClass} pr-10`}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400"
                    aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1.5">Confirmer le mot de passe</label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  className={inputClass}
                  required
                />
              </div>
              <button type="submit" disabled={busy} className={buttonClass}>
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                Enregistrer le nouveau mot de passe
              </button>
              <button
                type="button"
                onClick={() => sendCode()}
                disabled={busy}
                className="w-full text-[11px] text-emerald-800 dark:text-emerald-400 font-medium hover:underline"
              >
                Renvoyer un code
              </button>
            </form>
          )}

          {step === 'done' && (
            <div className="space-y-4 text-center">
              <CheckCircle2 className="w-10 h-10 mx-auto text-emerald-600" />
              <Link href="/login" className={buttonClass}>
                Se connecter
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
