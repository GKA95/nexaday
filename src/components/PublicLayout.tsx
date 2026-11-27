import React, {useState} from 'react';
import {Link, useLocation} from 'react-router-dom';
import {AnimatePresence, motion} from 'motion/react';
import {Menu, Moon, Sun, X} from 'lucide-react';
import {useAppStore} from '../store/useAppStore';
import {BrandLogo} from './BrandLogo';
import {NEXA_EASE, PageTransition} from './MotionPrimitives';
import {OfflineIndicator, PWAInstallButton} from './PWAInstallButton';

export const PublicLayout: React.FC<{children: React.ReactNode}> = ({children}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const {isDark, toggleTheme, authenticated} = useAppStore();
  const location = useLocation();

  const navLinks = [
    {to: '/features', label: 'Features'},
    {to: '/pricing', label: 'Pricing'},
    {to: '/blog', label: 'Guides'},
    {to: '/support', label: 'Support'},
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#101828] dark:bg-[#0B1220] dark:text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-[#F8FAFC]/90 dark:bg-[#0B1220]/90 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2 md:gap-8 min-w-0">
          {/* Zone 1: Brand Wordmark */}
          <Link to="/" className="shrink-0 flex items-center focus-visible:outline-2 focus-visible:outline-[#2563EB] rounded-lg">
            <BrandLogo heightClass="h-6 sm:h-8" />
          </Link>

          {/* Zone 2: 4 Single-line Navigation Links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300">
            {navLinks.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#101828] dark:hover:text-white ${
                  location.pathname === item.to
                    ? 'text-[#2563EB] dark:text-blue-400 font-semibold'
                    : ''
                }`}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          {/* Zone 3: Theme, Install App, Sign In & Primary Action */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              className="flex min-w-[40px] min-h-[40px] items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              title={isDark ? 'Light theme' : 'Dark theme'}
            >
              {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>

            <PWAInstallButton
              variant="compact"
              className="min-h-[40px] !px-2 sm:!px-3.5 !py-2 text-xs sm:text-sm"
            />

            {!authenticated && (
              <Link
                to="/auth"
                className="inline-flex items-center justify-center px-2.5 sm:px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold text-[#101828] dark:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
              >
                Sign In
              </Link>
            )}

            <Link
              to={authenticated ? '/app' : '/auth?mode=trial'}
              className={`${
                authenticated ? 'inline-flex' : 'hidden sm:inline-flex'
              } items-center justify-center px-3 sm:px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 min-h-[40px]`}
            >
              {authenticated ? 'Workspace' : 'Start Free Trial'}
            </Link>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="md:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800"
              aria-label="Toggle menu"
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              initial={{opacity: 0, y: -8}}
              animate={{opacity: 1, y: 0}}
              exit={{opacity: 0, y: -8}}
              transition={{duration: 0.2, ease: NEXA_EASE}}
              className="md:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] px-4 py-4 space-y-2 shadow-lg"
            >
              {navLinks.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileMenuOpen(false)}
                  className="block px-3 py-3 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[44px]"
                >
                  {item.label}
                </Link>
              ))}
              <div className="grid grid-cols-2 gap-2 pt-1">
                {[
                  {to: '/about', label: 'About NexaDay'},
                  {to: '/contact', label: 'Contact Us'},
                  {to: '/privacy', label: 'Privacy Policy'},
                  {to: '/terms', label: 'Terms of Service'},
                ].map((item) => (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileMenuOpen(false)}
                    className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
              <div className="pt-2 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="min-w-[44px] min-h-[44px] px-3 flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                  aria-label="Toggle theme"
                >
                  {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
                  <span>{isDark ? 'Light' : 'Dark'}</span>
                </button>
                {!authenticated && (
                  <Link
                    to="/auth"
                    onClick={() => setMobileMenuOpen(false)}
                    className="px-4 flex items-center justify-center min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-[#101828] dark:text-white"
                  >
                    Sign In
                  </Link>
                )}
                <Link
                  to={authenticated ? '/app' : '/auth?mode=trial'}
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex-1 flex items-center justify-center min-h-[44px] rounded-xl bg-[#2563EB] text-white text-sm font-medium whitespace-nowrap px-4"
                >
                  {authenticated ? 'Open Workspace' : 'Start 7-Day Free Trial'}
                </Link>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      <main className="flex-1 min-w-0">
        <PageTransition key={location.pathname}>{children}</PageTransition>
      </main>

      {/* Quiet Footer (zero admin links, zero fake telemetry) */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1220] py-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
            <div className="md:col-span-1 space-y-3">
              <BrandLogo heightClass="h-7" />
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Plan your day. Capture your ideas. Make things happen. Built by NexaFlow
                Technologies.
              </p>
            </div>

            <div>
              <h4 className="text-sm font-semibold text-[#101828] dark:text-white mb-3">
                Product
              </h4>
              <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-400">
                <li><Link to="/features" className="hover:text-[#2563EB]">Features & Idea Vault</Link></li>
                <li><Link to="/pricing" className="hover:text-[#2563EB]">Pricing & 7-Day Trial</Link></li>
                <li><Link to="/auth" className="hover:text-[#2563EB]">Sign In / Register</Link></li>
              </ul>
            </div>

            <div>
              <h4 className="text-sm font-semibold text-[#101828] dark:text-white mb-3">
                Company
              </h4>
              <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-400">
                <li><Link to="/about" className="hover:text-[#2563EB]">About NexaDay</Link></li>
                <li><Link to="/blog" className="hover:text-[#2563EB]">Product Guides</Link></li>
                <li><Link to="/support" className="hover:text-[#2563EB]">Support Center</Link></li>
                <li><Link to="/contact" className="hover:text-[#2563EB]">Contact Us</Link></li>
              </ul>
            </div>

            <div>
              <h4 className="text-sm font-semibold text-[#101828] dark:text-white mb-3">
                Legal & Billing
              </h4>
              <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-400">
                <li><Link to="/privacy" className="hover:text-[#2563EB]">Privacy Policy</Link></li>
                <li><Link to="/terms" className="hover:text-[#2563EB]">Terms of Service</Link></li>
                <li><Link to="/cancellation-policy" className="hover:text-[#2563EB]">Subscription & Refund Policy</Link></li>
              </ul>
            </div>
          </div>

          <div className="mt-10 pt-6 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
            <p>© {new Date().getFullYear()} NexaFlow Technologies. All rights reserved.</p>
            <p>USD base pricing with automatic GHS conversion at checkout.</p>
          </div>
        </div>
      </footer>
      <OfflineIndicator />
    </div>
  );
};
