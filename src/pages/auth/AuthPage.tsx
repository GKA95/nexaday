import React, {useEffect, useState} from 'react';
import {Link, Navigate, useNavigate} from 'react-router-dom';
import {ArrowRight} from 'lucide-react';
import type {EntitlementSummary} from '../../../shared/types';
import {BrandLogo} from '../../components/BrandLogo';
import {apiFetch} from '../../lib/api';
import {type ClientUser, useAppStore} from '../../store/useAppStore';

export const AuthPage: React.FC = () => {
  const {authenticated, entitlement, setSessionFromAuth} = useAppStore();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [googleConfigured, setGoogleConfigured] = useState(false);
  const [googleUrl, setGoogleUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{configured: boolean; url?: string}>('/api/auth/google/url')
      .then((d) => {
        setGoogleConfigured(d.configured);
        if (d.url) setGoogleUrl(d.url);
      })
      .catch(() => {});
  }, []);

  if (authenticated && entitlement) {
    return <Navigate to={entitlement.hasProductivityAccess ? '/app' : '/upgrade'} replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        token: string;
        isNewUser: boolean;
        user: ClientUser;
        entitlement: EntitlementSummary;
      }>('/api/auth/register-trial', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim(),
          displayName: displayName.trim() || undefined,
          referralCode: referralCode.trim() || undefined,
        }),
      });
      await setSessionFromAuth(res.user, res.entitlement, res.token);
      if (!res.entitlement.hasProductivityAccess) {
        navigate('/upgrade');
      } else if (!res.user.onboardingCompleted) {
        navigate('/onboarding');
      } else {
        navigate('/app');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-center bg-[#F8FAFC] dark:bg-[#0B1220] px-4 py-10">
      <div className="max-w-md w-full mx-auto space-y-6">
        <div className="text-center space-y-2">
          <Link to="/" className="inline-flex justify-center">
            <BrandLogo heightClass="h-9" />
          </Link>
          <h1 className="text-2xl font-bold text-[#101828] dark:text-white pt-2">
            Start Your 7-Day Free Trial
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            No credit card required. No Mobile Money details required. Zero automatic charges.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6 shadow-xs space-y-5">
          {googleConfigured && googleUrl && (
            <>
              <a
                href={googleUrl}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-semibold text-[#101828] dark:text-white flex items-center justify-center gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <span>Continue with Google</span>
              </a>
              <div className="relative flex py-1 items-center">
                <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                <span className="shrink mx-3 text-xs text-slate-400">or continue with email</span>
                <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
              </div>
            </>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Email Address
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm text-[#101828] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Full Name / Display Name
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Kwame Boateng"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm text-[#101828] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Referral Code (Optional)
              </label>
              <input
                type="text"
                value={referralCode}
                onChange={(e) => setReferralCode(e.target.value)}
                placeholder="Optional referral code"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm text-[#101828] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              />
            </div>

            {error && (
              <p className="text-xs font-medium text-[#DC2626] bg-red-50 dark:bg-red-950/40 px-3 py-2 rounded-xl">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[46px] rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
            >
              <span>{loading ? 'Activating Trial...' : 'Activate 7-Day Free Trial'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        </div>

        <p className="text-center text-xs text-slate-500 dark:text-slate-400">
          By continuing, you agree to our{' '}
          <Link to="/terms" className="underline hover:text-[#2563EB]">
            Terms
          </Link>{' '}
          and{' '}
          <Link to="/privacy" className="underline hover:text-[#2563EB]">
            Privacy Policy
          </Link>
          .
        </p>
      </div>
    </div>
  );
};
