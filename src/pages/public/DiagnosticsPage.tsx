import React, {useCallback, useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {BrandLogo} from '../../components/BrandLogo';
import {apiFetch} from '../../lib/api';

interface DiagnosticCheck {
  id: string;
  level: 'pass' | 'warn' | 'fail';
  title: string;
  detail: string;
}

interface DiagnosticsPayload {
  runtime: string;
  timestamp: string;
  requestOrigin: string;
  appUrlConfigured: boolean;
  appUrlValue: string | null;
  computedBaseUrl: string;
  computedRedirectUri: string;
  googleClientIdConfigured: boolean;
  googleClientIdMasked: string | null;
  googleClientIdFormatValid: boolean;
  googleClientIdHasWhitespace: boolean;
  googleClientSecretConfigured: boolean;
  adminPasscodeConfigured?: boolean;
  sessionSecretConfigured: boolean;
  geminiApiKeyConfigured: boolean;
  groqApiKeyConfigured?: boolean;
  openrouterApiKeyConfigured?: boolean;
  cloudflareAiAvailable?: boolean;
  aiFreeOnly?: boolean;
  paystackConfigured: boolean;
  presentEnvKeys?: string[];
  checks: DiagnosticCheck[];
}

interface GoogleUrlTestResult {
  configured: boolean;
  redirectUri: string;
  url?: string;
  parsedClientIdMasked?: string;
  parsedRedirectUri?: string;
  originMatchesBrowser: boolean;
}

export const DiagnosticsPanel: React.FC = () => {
  const [data, setData] = useState<DiagnosticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);
  const [urlTest, setUrlTest] = useState<GoogleUrlTestResult | null>(null);
  const [consoleUrisInput, setConsoleUrisInput] = useState('');
  const [matchResult, setMatchResult] = useState<{
    matched: boolean;
    lines: Array<{uri: string; matches: boolean; reason: string}>;
  } | null>(null);

  const browserOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const expectedBrowserCallback = browserOrigin ? `${browserOrigin}/api/auth/google/callback` : '';

  const runDiagnostics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const diag = await apiFetch<DiagnosticsPayload>('/api/diagnostics/oauth');
      setData(diag);

      const urlRes = await apiFetch<{configured: boolean; redirectUri: string; url?: string}>(
        '/api/auth/google/url'
      );
      let parsedRedirectUri = urlRes.redirectUri;
      let parsedClientIdMasked: string | undefined;
      if (urlRes.url) {
        try {
          const parsed = new URL(urlRes.url);
          parsedRedirectUri = parsed.searchParams.get('redirect_uri') || urlRes.redirectUri;
          const cid = parsed.searchParams.get('client_id') || '';
          if (cid) {
            parsedClientIdMasked =
              cid.length <= 24
                ? `${cid.slice(0, 4)}...${cid.slice(-4)}`
                : `${cid.slice(0, 12)}...${cid.slice(-28)}`;
          }
        } catch {
          // ignore malformed URL
        }
      }
      setUrlTest({
        configured: urlRes.configured,
        redirectUri: urlRes.redirectUri,
        url: urlRes.url,
        parsedClientIdMasked,
        parsedRedirectUri,
        originMatchesBrowser: parsedRedirectUri === expectedBrowserCallback,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run OAuth diagnostics.');
    } finally {
      setLoading(false);
    }
  }, [expectedBrowserCallback]);

  useEffect(() => {
    runDiagnostics();
  }, [runDiagnostics]);

  const copyCallbackUri = async (uri: string) => {
    try {
      await navigator.clipboard.writeText(uri);
      setCopiedUri(true);
      setTimeout(() => setCopiedUri(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const verifyConsoleUris = (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    const target = urlTest?.parsedRedirectUri || data.computedRedirectUri;
    const lines = consoleUrisInput
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((uri) => {
        if (uri === target) {
          return {uri, matches: true, reason: 'Exact match with computed OAuth redirect_uri.'};
        }
        if (uri.replace(/\/+$/, '') === target) {
          return {uri, matches: false, reason: 'Mismatch: remove the trailing slash (/).'};
        }
        if (uri.replace(/^http:\/\//, 'https://') === target) {
          return {uri, matches: false, reason: 'Mismatch: protocol must be https:// instead of http://.'};
        }
        try {
          const enteredUrl = new URL(uri);
          const targetUrl = new URL(target);
          if (enteredUrl.host !== targetUrl.host) {
            return {
              uri,
              matches: false,
              reason: `Host mismatch: Google Console has "${enteredUrl.host}" but active request uses "${targetUrl.host}".`,
            };
          }
          if (enteredUrl.pathname !== targetUrl.pathname) {
            return {
              uri,
              matches: false,
              reason: `Path mismatch: expected "${targetUrl.pathname}" instead of "${enteredUrl.pathname}".`,
            };
          }
        } catch {
          return {uri, matches: false, reason: 'Invalid URL format. Must start with https://'};
        }
        return {uri, matches: false, reason: `Does not match "${target}".`};
      });

    setMatchResult({
      matched: lines.some((l) => l.matches),
      lines,
    });
  };

  const statusIcon = (level: 'pass' | 'warn' | 'fail') => {
    if (level === 'pass') return <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />;
    if (level === 'warn') return <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />;
    return <XCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#101828] dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#2563EB]" />
            <span>Environment & Google OAuth Diagnostic Log</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Verifies runtime configuration and exact redirect URIs without exposing any secret keys.
          </p>
        </div>

        <button
          type="button"
          onClick={runDiagnostics}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#101828] text-xs font-semibold text-[#101828] dark:text-white hover:bg-slate-50 dark:hover:bg-slate-900 min-h-[40px]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Re-run Diagnostics</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-4 text-xs text-[#DC2626]">
          {error}
        </div>
      )}

      {data && (
        <>
          {/* Key Environment Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 space-y-1">
              <div className="text-xs text-slate-500 dark:text-slate-400">Runtime & Timestamp</div>
              <div className="text-sm font-bold text-[#101828] dark:text-white">{data.runtime}</div>
              <div className="text-[11px] text-slate-400 tabular-nums">{data.timestamp}</div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 space-y-1">
              <div className="text-xs text-slate-500 dark:text-slate-400">GOOGLE_CLIENT_ID</div>
              <div className="text-sm font-bold text-[#101828] dark:text-white font-mono truncate">
                {data.googleClientIdMasked || 'Not Configured'}
              </div>
              <div className="text-[11px] text-slate-500">
                Format: {data.googleClientIdFormatValid ? 'Valid Web Client ID' : 'Check format'}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 space-y-1">
              <div className="text-xs text-slate-500 dark:text-slate-400">Secret Readiness (Boolean Only)</div>
              <div className="text-xs space-y-0.5 text-slate-700 dark:text-slate-200">
                <div>GOOGLE_CLIENT_SECRET: {data.googleClientSecretConfigured ? 'Set' : 'Missing'}</div>
                <div>ADMIN_PASSCODE: {data.adminPasscodeConfigured ? 'Synced' : 'Not set'}</div>
                <div>SESSION_SECRET: {data.sessionSecretConfigured ? 'Set' : 'Fallback active'}</div>
                <div>GROQ_API_KEY: {data.groqApiKeyConfigured ? 'Set' : 'Not set'}</div>
                <div>GEMINI_API_KEY: {data.geminiApiKeyConfigured ? 'Set' : 'Not set'}</div>
                <div>
                  CLOUDFLARE_AI: {data.cloudflareAiAvailable ? 'Available' : 'Not configured'}
                </div>
                <div>OPENROUTER_API_KEY: {data.openrouterApiKeyConfigured ? 'Set' : 'Not set'}</div>
                <div>AI_FREE_ONLY: {data.aiFreeOnly !== false ? 'Enforced' : 'Disabled'}</div>
                <div>PAYSTACK keys: {data.paystackConfigured ? 'Set' : 'Not set'}</div>
              </div>
            </div>
          </div>

          {(!data.googleClientIdConfigured || !data.googleClientSecretConfigured) && (
            <div className="rounded-2xl border border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 p-5 space-y-2 text-xs text-red-900 dark:text-red-200">
              <div className="font-bold text-sm">
                Why Cloudflare reports Google OAuth or Admin Secrets as missing
              </div>
              <ul className="list-disc list-inside space-y-1">
                <li>
                  In Cloudflare Dashboard, go to <strong>Workers &amp; Pages → nexaday → Settings → Variables and Secrets</strong> (under Runtime, <strong>NOT</strong> Build → Build variables and secrets).
                </li>
                <li>
                  Set Type to <strong>Secret</strong> (not Text) for <code>GOOGLE_CLIENT_ID</code>, <code>GOOGLE_CLIENT_SECRET</code>, and <code>ADMIN_PASSCODE</code>. (Our updated <code>wrangler.toml</code> also sets <code>keep_vars = true</code> so redeploys no longer erase Text variables.)
                </li>
                <li>
                  Currently visible runtime variable names on this server:{' '}
                  <code>{data.presentEnvKeys?.join(', ') || 'none'}</code>
                </li>
              </ul>
            </div>
          )}

          {/* Exact Redirect URI Copy Card */}
          <div className="rounded-2xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-[#101828] dark:text-white">
                Exact Authorized Redirect URI Expected by Google OAuth
              </div>
              {urlTest && (
                <span
                  className={`text-xs font-semibold ${
                    urlTest.originMatchesBrowser ? 'text-[#16A34A]' : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {urlTest.originMatchesBrowser
                    ? 'Matches active browser origin'
                    : 'Differs from active browser origin'}
                </span>
              )}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <code className="flex-1 rounded-xl border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-xs font-mono text-[#101828] dark:text-slate-100 break-all">
                {urlTest?.parsedRedirectUri || data.computedRedirectUri}
              </code>
              <button
                type="button"
                onClick={() => copyCallbackUri(urlTest?.parsedRedirectUri || data.computedRedirectUri)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 min-h-[40px]"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiedUri ? 'Copied URI' : 'Copy URI'}</span>
              </button>
            </div>

            {expectedBrowserCallback &&
              expectedBrowserCallback !== (urlTest?.parsedRedirectUri || data.computedRedirectUri) && (
                <div className="text-xs text-amber-800 dark:text-amber-200">
                  Note: Your browser is currently visiting <code>{browserOrigin}</code> (expected
                  callback: <code>{expectedBrowserCallback}</code>), whereas the server computed{' '}
                  <code>{urlTest?.parsedRedirectUri || data.computedRedirectUri}</code>. Check{' '}
                  <code>APP_URL</code> in your environment variables if those differ.
                </div>
              )}

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              In{' '}
              <a
                href="https://console.cloud.google.com/apis/credentials"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#2563EB] font-semibold inline-flex items-center gap-1 hover:underline"
              >
                <span>Google Cloud Console → Credentials</span>
                <ExternalLink className="w-3 h-3" />
              </a>
              , open the OAuth 2.0 Web Client matching{' '}
              <code>{data.googleClientIdMasked || 'your GOOGLE_CLIENT_ID'}</code> and add the exact
              URI above under <strong>Authorized redirect URIs</strong> (no trailing slash). Also
              add <code>{data.computedBaseUrl}</code> under{' '}
              <strong>Authorized JavaScript origins</strong>.
            </p>
          </div>

          {/* Compare Against Google Cloud Console Entries */}
          <form
            onSubmit={verifyConsoleUris}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-3"
          >
            <div>
              <h3 className="text-sm font-bold text-[#101828] dark:text-white">
                Check Your Google Cloud Console Authorized Redirect URIs
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Paste the Authorized redirect URI(s) currently saved in Google Cloud Console (one
                per line) to detect exact character mismatches causing <code>redirect_uri_mismatch</code>.
              </p>
            </div>
            <textarea
              rows={3}
              value={consoleUrisInput}
              onChange={(e) => setConsoleUrisInput(e.target.value)}
              placeholder={`https://nexaday.gideonkwesiansah.workers.dev/api/auth/google/callback\n${expectedBrowserCallback}`}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 text-xs font-mono text-[#101828] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
            />
            <button
              type="submit"
              disabled={!consoleUrisInput.trim()}
              className="px-4 py-2 rounded-xl bg-[#101828] dark:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold min-h-[38px]"
            >
              Verify Redirect URI Match
            </button>

            {matchResult && (
              <div className="pt-2 space-y-2">
                {matchResult.lines.map((line, i) => (
                  <div
                    key={`${line.uri}-${i}`}
                    className={`rounded-xl p-3 text-xs flex items-start gap-2.5 border ${
                      line.matches
                        ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                        : 'border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 text-red-900 dark:text-red-200'
                    }`}
                  >
                    {line.matches ? (
                      <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <div className="font-mono break-all font-semibold">{line.uri}</div>
                      <div className="mt-0.5">{line.reason}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </form>

          {/* Structured Diagnostic Event Log */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#101828] dark:text-white">Diagnostic Log</h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.checks.map((item) => (
                <div key={item.id} className="py-3 flex items-start gap-3 text-xs">
                  {statusIcon(item.level)}
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-[#101828] dark:text-white">{item.title}</div>
                    <div className="text-slate-600 dark:text-slate-300 mt-0.5 break-all">
                      {item.detail}
                    </div>
                  </div>
                  <span className="uppercase font-mono text-[11px] text-slate-400 shrink-0">
                    {item.level}
                  </span>
                </div>
              ))}
              {urlTest && (
                <div className="py-3 flex items-start gap-3 text-xs">
                  {statusIcon(urlTest.configured ? 'pass' : 'fail')}
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-[#101828] dark:text-white">
                      Live /api/auth/google/url probe
                    </div>
                    <div className="text-slate-600 dark:text-slate-300 mt-0.5 break-all">
                      {urlTest.configured
                        ? `Generated Google authorization URL for client ${urlTest.parsedClientIdMasked || data.googleClientIdMasked} with redirect_uri=${urlTest.parsedRedirectUri}`
                        : 'OAuth URL generation returned configured=false.'}
                    </div>
                  </div>
                  <span className="uppercase font-mono text-[11px] text-slate-400 shrink-0">
                    {urlTest.configured ? 'pass' : 'fail'}
                  </span>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export const DiagnosticsPage: React.FC = () => (
  <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1220] px-4 py-10">
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-4">
        <Link to="/" className="inline-flex items-center">
          <BrandLogo heightClass="h-8" />
        </Link>
        <div className="flex items-center gap-3 text-xs font-semibold">
          <Link to="/auth" className="text-[#2563EB] hover:underline">
            Back to Sign In
          </Link>
          <Link to="/management" className="text-slate-600 dark:text-slate-300 hover:underline">
            Admin Console
          </Link>
        </div>
      </div>
      <DiagnosticsPanel />
    </div>
  </div>
);
