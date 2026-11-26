import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Link, Navigate, useNavigate, useSearchParams} from 'react-router-dom';
import {ArrowRight} from 'lucide-react';
import type {EntitlementSummary} from '../../../shared/types';
import {BrandLogo} from '../../components/BrandLogo';
import {apiFetch} from '../../lib/api';
import {type ClientUser, useAppStore} from '../../store/useAppStore';

const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  access_denied: 'Google sign-in was cancelled.',
  invalid_state: 'Your Google sign-in session expired. Please try again.',
  oauth_token_failed: 'Unable to complete Google sign-in. Please try again.',
  email_not_verified: 'Your Google account email must be verified to sign in.',
  oauth_unconfigured: 'Google OAuth credentials are not configured yet.',
  oauth_failed: 'Google sign-in failed. Please try again.',
};

const GoogleGlyph: React.FC = () => (
  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3.01h3.88c2.27-2.09 3.54-5.17 3.54-8.88Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.88-3.01c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.96H1.27v3.11A11.99 11.99 0 0 0 12 24Z"
    />
    <path
      fill="#FBBC05"
      d="M5.28 14.27A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.27V6.62H1.27A11.99 11.99 0 0 0 0 12c0 1.94.46 3.77 1.27 5.38l4.01-3.11Z"
    />
    <path
      fill="#EA4335"
      d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.43-3.43C17.95 1.19 15.24 0 12 0A11.99 11.99 0 0 0 1.27 6.62l4.01 3.11C6.23 6.88 8.88 4.77 12 4.77Z"
    />
  </svg>
);

export const AuthPage: React.FC = () => {
  const {authenticated, entitlement, setSessionFromAuth} = useAppStore();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const mode = searchParams.get('mode') === 'login' ? 'login' : 'trial';
  const urlErrorCode = searchParams.get('error');

  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [googleConfigured, setGoogleConfigured] = useState<boolean | null>(null);
  const [googleUrl, setGoogleUrl] = useState<string | null>(null);
  const [googlePending, setGooglePending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(() =>
    urlErrorCode ? OAUTH_ERROR_MESSAGES[urlErrorCode] || 'Sign-in failed. Please try again.' : null
  );

  const popupTimerRef = useRef<number | null>(null);

  const loadGoogleAuthUrl = useCallback(async () => {
    try {
      const d = await apiFetch<{configured: boolean; url?: string}>('/api/auth/google/url');
      setGoogleConfigured(d.configured);
      setGoogleUrl(d.url || null);
    } catch {
      setGoogleConfigured(false);
      setGoogleUrl(null);
    }
  }, []);

  useEffect(() => {
    loadGoogleAuthUrl();
  }, [loadGoogleAuthUrl]);

  useEffect(() => {
    if (urlErrorCode) {
      setError(OAUTH_ERROR_MESSAGES[urlErrorCode] || 'Google sign-in failed. Please try again.');
    }
  }, [urlErrorCode]);

  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as
        | {
            type?: string;
            payload?: {
              token: string;
              user: ClientUser;
              entitlement: EntitlementSummary;
              redirectPath?: string;
            };
            error?: string;
            message?: string;
          }
        | undefined;

      if (!data?.type) return;

      if (popupTimerRef.current !== null) {
        window.clearInterval(popupTimerRef.current);
        popupTimerRef.current = null;
      }

      if (data.type === 'NEXADAY_OAUTH_SUCCESS' && data.payload) {
        setGooglePending(false);
        setError(null);
        const {token, user, entitlement: ent, redirectPath} = data.payload;
        await setSessionFromAuth(user, ent, token);
        if (redirectPath) {
          navigate(redirectPath);
        } else if (!ent.hasProductivityAccess) {
          navigate('/upgrade');
        } else if (!user.onboardingCompleted) {
          navigate('/onboarding');
        } else {
          navigate('/app');
        }
      } else if (data.type === 'NEXADAY_OAUTH_ERROR') {
        setGooglePending(false);
        setError(data.message || 'Google sign-in failed. Please try again.');
        loadGoogleAuthUrl();
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      if (popupTimerRef.current !== null) {
        window.clearInterval(popupTimerRef.current);
        popupTimerRef.current = null;
      }
    };
  }, [loadGoogleAuthUrl, navigate, setSessionFromAuth]);

  if (authenticated && entitlement) {
    return <Navigate to={entitlement.hasProductivityAccess ? '/app' : '/upgrade'} replace />;
  }

  const handleGoogleSignIn = () => {
    setError(null);
    if (!googleConfigured || !googleUrl) {
      setError(
        'Google Sign-In is not enabled yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in your environment secrets, or continue with your email below.'
      );
      return;
    }

    const width = 520;
    const height = 640;
    const left = window.screenX + Math.max(0, (window.outerWidth - width) / 2);
    const top = window.screenY + Math.max(0, (window.outerHeight - height) / 2);
    const popup = window.open(
      googleUrl,
      'nexaday_google_oauth',
      `width=${width},height=${height},left=${left},top=${top},popup=yes`
    );

    if (!popup) {
      // Fallback to direct redirect when running top-level outside an iframe
      if (window.self === window.top) {
        window.location.assign(googleUrl);
        return;
      }
      setError('Popup was blocked by your browser. Please allow popups for this site to sign in with Google.');
      return;
    }

    setGooglePending(true);
    if (popupTimerRef.current !== null) {
      window.clearInterval(popupTimerRef.current);
    }
    popupTimerRef.current = window.setInterval(() => {
      if (popup.closed) {
        if (popupTimerRef.current !== null) {
          window.clearInterval(popupTimerRef.current);
          popupTimerRef.current = null;
        }
        setGooglePending(false);
        loadGoogleAuthUrl();
      }
    }, 500);
  };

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
            {mode === 'login' ? 'Sign In to NexaDay' : 'Start Your 7-Day Free Trial'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {mode === 'login'
              ? 'Sign in with Google or your email address to access your workspace.'
              : 'No credit card required. No Mobile Money details required. Zero automatic charges.'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6 shadow-xs space-y-5">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setSearchParams({mode: 'login'});
              }}
              className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                mode === 'login'
                  ? 'bg-white dark:bg-[#101828] text-[#101828] dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-[#101828] dark:hover:text-white'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setSearchParams({});
              }}
              className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                mode === 'trial'
                  ? 'bg-white dark:bg-[#101828] text-[#101828] dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-[#101828] dark:hover:text-white'
              }`}
            >
              Start Free Trial
            </button>
          </div>

          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={googlePending || googleConfigured === null}
            className="w-full min-h-[46px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-semibold text-[#101828] dark:text-white flex items-center justify-center gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors"
          >
            <GoogleGlyph />
            <span>
              {googlePending ? 'Waiting for Google sign-in...' : 'Continue with Google'}
            </span>
          </button>

          <div className="relative flex py-1 items-center">
            <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
            <span className="shrink mx-3 text-xs text-slate-400">or continue with email</span>
            <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
          </div>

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

            {mode === 'trial' && (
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
            )}

            {error && (
              <p className="text-xs font-medium text-[#DC2626] bg-red-50 dark:bg-red-950/40 px-3 py-2 rounded-xl">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading || googlePending}
              className="w-full min-h-[46px] rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
            >
              <span>
                {loading
                  ? mode === 'login'
                    ? 'Signing In...'
                    : 'Activating Trial...'
                  : mode === 'login'
                    ? 'Sign In'
                    : 'Activate 7-Day Free Trial'}
              </span>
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
