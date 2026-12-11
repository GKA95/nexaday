import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Link, Navigate, useNavigate, useSearchParams} from 'react-router-dom';
import {ArrowRight, Eye, EyeOff, Moon, Sun} from 'lucide-react';
import type {EntitlementSummary} from '../../../shared/types';
import {BrandLogo} from '../../components/BrandLogo';
import {PageTransition} from '../../components/MotionPrimitives';
import {apiFetch} from '../../lib/api';
import {type ClientUser, useAppStore} from '../../store/useAppStore';

const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  access_denied: 'Google sign-in was cancelled.',
  invalid_state: 'Your Google sign-in session expired. Please try again.',
  oauth_token_failed: 'Unable to complete Google sign-in. Please try again.',
  email_not_verified: 'Your Google account email must be verified to sign in.',
  oauth_unconfigured: 'Google Sign-In is currently unavailable.',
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

const CHECKOUT_INTENT_KEY = 'nexaday_post_auth_checkout';

export const AuthPage: React.FC = () => {
  const {authenticated, entitlement, setSessionFromAuth, isDark, toggleTheme} = useAppStore();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const mode = searchParams.get('mode') === 'trial' ? 'trial' : 'login';
  const rawPlan = searchParams.get('plan');
  const selectedPlan: 'plus' | 'pro' | null =
    rawPlan === 'plus' || rawPlan === 'pro' ? rawPlan : null;
  const selectedInterval = searchParams.get('interval') === 'annual' ? 'annual' : 'monthly';
  const selectedCoupon = searchParams.get('coupon') || '';
  const urlErrorCode = searchParams.get('error');
  const urlReason = searchParams.get('reason');

  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [googleConfigured, setGoogleConfigured] = useState<boolean | null>(null);
  const [googleUrl, setGoogleUrl] = useState<string | null>(null);
  const [googleRedirectUri, setGoogleRedirectUri] = useState<string | null>(null);
  const [googlePending, setGooglePending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(() =>
    urlReason
      ? urlReason
      : urlErrorCode
        ? OAUTH_ERROR_MESSAGES[urlErrorCode] || 'Sign-in failed. Please try again.'
        : null
  );

  const popupTimerRef = useRef<number | null>(null);

  const loadGoogleAuthUrl = useCallback(async () => {
    try {
      const d = await apiFetch<{configured: boolean; redirectUri?: string; url?: string}>(
        '/api/auth/google/url'
      );
      setGoogleConfigured(d.configured);
      setGoogleRedirectUri(d.redirectUri || null);
      setGoogleUrl(d.url || null);
    } catch {
      setGoogleConfigured(false);
      setGoogleRedirectUri(null);
      setGoogleUrl(null);
    }
  }, []);

  useEffect(() => {
    loadGoogleAuthUrl();
  }, [loadGoogleAuthUrl]);

  useEffect(() => {
    if (urlReason) {
      setError(urlReason);
    } else if (urlErrorCode) {
      setError(OAUTH_ERROR_MESSAGES[urlErrorCode] || 'Google sign-in failed. Please try again.');
    }
  }, [urlErrorCode, urlReason]);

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
        let storedCheckout: {plan?: string; interval?: string; coupon?: string} | null = null;
        try {
          const raw = sessionStorage.getItem(CHECKOUT_INTENT_KEY);
          if (raw) {
            storedCheckout = JSON.parse(raw);
            sessionStorage.removeItem(CHECKOUT_INTENT_KEY);
          }
        } catch {
          // ignore storage errors
        }
        const effectivePlan =
          selectedPlan ||
          (storedCheckout?.plan === 'plus' || storedCheckout?.plan === 'pro'
            ? storedCheckout.plan
            : null);
        const effectiveInterval =
          selectedPlan ? selectedInterval : storedCheckout?.interval === 'annual' ? 'annual' : 'monthly';
        const effectiveCoupon = selectedCoupon || storedCheckout?.coupon || '';

        if (effectivePlan) {
          const qp = new URLSearchParams({
            plan: effectivePlan,
            interval: effectiveInterval,
          });
          if (effectiveCoupon) qp.set('coupon', effectiveCoupon);
          navigate(`/upgrade?${qp.toString()}`);
        } else if (redirectPath) {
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
  }, [loadGoogleAuthUrl, navigate, selectedCoupon, selectedInterval, selectedPlan, setSessionFromAuth]);

  if (authenticated && entitlement) {
    let targetPath = entitlement.hasProductivityAccess ? '/app' : '/upgrade';
    let storedCheckout: {plan?: string; interval?: string; coupon?: string} | null = null;
    try {
      const raw = sessionStorage.getItem(CHECKOUT_INTENT_KEY);
      if (raw) {
        storedCheckout = JSON.parse(raw);
        sessionStorage.removeItem(CHECKOUT_INTENT_KEY);
      }
    } catch {
      // ignore storage errors
    }
    const effectivePlan =
      selectedPlan ||
      (storedCheckout?.plan === 'plus' || storedCheckout?.plan === 'pro'
        ? storedCheckout.plan
        : null);
    if (effectivePlan) {
      const effectiveInterval =
        selectedPlan ? selectedInterval : storedCheckout?.interval === 'annual' ? 'annual' : 'monthly';
      const effectiveCoupon = selectedCoupon || storedCheckout?.coupon || '';
      const qp = new URLSearchParams({plan: effectivePlan, interval: effectiveInterval});
      if (effectiveCoupon) qp.set('coupon', effectiveCoupon);
      targetPath = `/upgrade?${qp.toString()}`;
    }
    return <Navigate to={targetPath} replace />;
  }

  const switchMode = (nextMode: 'login' | 'trial') => {
    setError(null);
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
    const nextParams = new URLSearchParams();
    if (nextMode === 'trial') nextParams.set('mode', 'trial');
    if (selectedPlan) {
      nextParams.set('plan', selectedPlan);
      nextParams.set('interval', selectedInterval);
      if (selectedCoupon) nextParams.set('coupon', selectedCoupon);
    }
    setSearchParams(nextParams);
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    if (!googleConfigured || !googleUrl) {
      setError('Google Sign-In is currently unavailable. Check /diagnostics or use email and password above.');
      return;
    }

    if (selectedPlan) {
      try {
        sessionStorage.setItem(
          CHECKOUT_INTENT_KEY,
          JSON.stringify({
            plan: selectedPlan,
            interval: selectedInterval,
            coupon: selectedCoupon,
          })
        );
      } catch {
        // ignore storage errors
      }
    }

    if (window.self === window.top) {
      setGooglePending(true);
      try {
        const fresh = await apiFetch<{configured: boolean; url?: string}>('/api/auth/google/url');
        if (fresh.configured && fresh.url) {
          window.location.assign(fresh.url);
          return;
        }
      } catch {
        // Fallback to preloaded Google auth URL if transient fetch fails
      }
      window.location.assign(googleUrl);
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
      setError('Popup was blocked by your browser. Please allow popups to sign in with Google.');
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
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Please enter your email address.');
      return;
    }

    if (mode === 'trial') {
      const trimmedName = displayName.trim();
      if (trimmedName.length < 2) {
        setError('Please enter your full name (at least 2 characters).');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Password and confirmation password must match.');
        return;
      }
    } else {
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
    }

    setLoading(true);
    try {
      const endpoint = mode === 'trial' ? '/api/auth/register-trial' : '/api/auth/login';
      const payload =
        mode === 'trial'
          ? {
              email: trimmedEmail,
              displayName: displayName.trim(),
              password,
              confirmPassword,
            }
          : {
              email: trimmedEmail,
              password,
            };

      const res = await apiFetch<{
        token: string;
        isNewUser?: boolean;
        user: ClientUser;
        entitlement: EntitlementSummary;
      }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      await setSessionFromAuth(res.user, res.entitlement, res.token);
      if (selectedPlan) {
        const qp = new URLSearchParams({
          plan: selectedPlan,
          interval: selectedInterval,
        });
        if (selectedCoupon) qp.set('coupon', selectedCoupon);
        navigate(`/upgrade?${qp.toString()}`);
      } else if (!res.entitlement.hasProductivityAccess) {
        navigate('/upgrade');
      } else if (!res.user.onboardingCompleted) {
        navigate('/onboarding');
      } else {
        navigate('/app');
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : mode === 'trial'
            ? 'Unable to create your account.'
            : 'Sign-in failed.'
      );
    } finally {
      setLoading(false);
    }
  };

  const passwordsMismatch =
    mode === 'trial' && confirmPassword.length > 0 && password !== confirmPassword;

  return (
    <div className="min-h-screen flex flex-col justify-center bg-[#F8FAFC] dark:bg-[#0B1220] px-4 py-8 sm:py-10 relative">
      <div className="max-w-[420px] w-full mx-auto flex justify-end mb-2">
        <button
          type="button"
          onClick={toggleTheme}
          className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>
      <PageTransition className="max-w-[420px] w-full mx-auto space-y-6">
        <div className="text-center space-y-2">
          <Link to="/" className="inline-flex justify-center">
            <BrandLogo heightClass="h-8" />
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-[#101828] dark:text-white pt-2">
            {selectedPlan
              ? mode === 'login'
                ? `Sign in to pay for NexaDay ${selectedPlan === 'pro' ? 'Pro' : 'Plus'}`
                : `Create account for NexaDay ${selectedPlan === 'pro' ? 'Pro' : 'Plus'}`
              : mode === 'login'
                ? 'Sign in to NexaDay'
                : 'Create your NexaDay account'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {selectedPlan
              ? `Next step: review your ${selectedInterval} plan, apply any coupon code, and complete payment.`
              : mode === 'login'
                ? 'Enter your email and password below to sign in to your workspace.'
                : 'Fresh account registration requires full name, email, password (minimum 8 characters), and confirmation.'}
          </p>
          {selectedPlan && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setSearchParams({mode: 'trial'})}
                className="text-xs font-semibold text-[#2563EB] hover:underline"
              >
                Or start a 7-day free trial instead
              </button>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6 sm:p-7 shadow-xs space-y-5">
          {/* 1. Prominent Sign-In / Registration Form at the Top */}
          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'trial' && (
              <div>
                <label
                  htmlFor="auth-display-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Full name
                </label>
                <input
                  id="auth-display-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  autoComplete="name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Kwame Boateng"
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm text-[#101828] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm text-[#101828] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="auth-password"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Password
                </label>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {mode === 'trial'
                    ? `Min 8 characters (${password.length})`
                    : 'Minimum 8 characters'}
                </span>
              </div>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  maxLength={128}
                  autoComplete={mode === 'trial' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password (min 8 characters)"
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-3.5 pr-11 text-sm text-[#101828] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {mode === 'trial' && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="auth-confirm-password"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Confirm password
                  </label>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Must match password
                  </span>
                </div>
                <div className="relative">
                  <input
                    id="auth-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password (min 8 chars)"
                    className={`w-full min-h-[42px] rounded-xl border bg-white dark:bg-slate-900 pl-3.5 pr-11 text-sm text-[#101828] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB] ${
                      passwordsMismatch
                        ? 'border-red-400 dark:border-red-700'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                {passwordsMismatch && (
                  <p className="mt-1 text-xs text-[#DC2626]">Passwords do not match.</p>
                )}
              </div>
            )}

            {error && (
              <div className="text-xs font-medium text-[#DC2626] bg-red-50 dark:bg-red-950/40 px-3 py-2.5 rounded-xl space-y-1.5">
                <p>{error}</p>
                {(urlErrorCode || googleConfigured === false || /google|oauth|redirect_uri/i.test(error)) && (
                  <Link
                    to="/diagnostics"
                    className="inline-flex items-center gap-1 underline font-semibold text-[#2563EB] dark:text-blue-400"
                  >
                    Open OAuth & Environment Diagnostics
                  </Link>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={loading || googlePending}
              className="w-full min-h-[44px] rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
            >
              <span>
                {loading
                  ? mode === 'login'
                    ? 'Signing in...'
                    : 'Creating account...'
                  : selectedPlan
                    ? mode === 'login'
                      ? 'Sign in & Continue to Payment'
                      : 'Continue to Payment'
                    : mode === 'login'
                      ? 'Sign in'
                      : 'Create account & start free trial'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {/* 2. Google OAuth Divider & Button */}
          <div className="relative flex items-center">
            <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
            <span className="shrink mx-3 text-xs text-slate-400">or</span>
            <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
          </div>

          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={googlePending || googleConfigured === null}
            className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium text-[#101828] dark:text-white flex items-center justify-center gap-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors"
          >
            <GoogleGlyph />
            <span>{googlePending ? 'Redirecting to Google...' : 'Continue with Google'}</span>
          </button>

          {googleRedirectUri &&
            typeof window !== 'undefined' &&
            googleRedirectUri !== `${window.location.origin}/api/auth/google/callback` && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 p-2.5 text-[11px] text-amber-800 dark:text-amber-200">
                Server OAuth callback is <code>{googleRedirectUri}</code>, which differs from this
                page origin.{' '}
                <Link to="/diagnostics" className="underline font-semibold">
                  Check OAuth Diagnostics
                </Link>
              </div>
            )}

          {/* 3. Secondary Call-to-Action Below the Google OAuth Button */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-center space-y-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {mode === 'login'
                ? 'New to NexaDay? Create a fresh account with password confirmation (min 8 chars).'
                : 'Already registered with an email and password?'}
            </p>
            <button
              type="button"
              onClick={() => switchMode(mode === 'login' ? 'trial' : 'login')}
              className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#2563EB] hover:bg-blue-50/70 dark:hover:bg-blue-950/30 transition-colors"
            >
              {mode === 'login' ? 'Start with a free trial' : 'Sign in to your account'}
            </button>
          </div>
        </div>

        <p className="text-center text-xs text-slate-500 dark:text-slate-400">
          By continuing, you agree to our{' '}
          <Link to="/terms" className="underline hover:text-[#2563EB]">
            Terms
          </Link>
          ,{' '}
          <Link to="/privacy" className="underline hover:text-[#2563EB]">
            Privacy Policy
          </Link>
          , or view{' '}
          <Link to="/diagnostics" className="underline hover:text-[#2563EB]">
            OAuth Diagnostics
          </Link>
          .
        </p>
      </PageTransition>
    </div>
  );
};
