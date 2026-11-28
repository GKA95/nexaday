import React, {useEffect, useRef, useState} from 'react';
import {useLocation} from 'react-router-dom';
import {useAppStore} from '../store/useAppStore';

// Lightweight event bus so route links or Suspense fallbacks can kick off progress immediately
const PROGRESS_EVENT = 'nexaday-global-progress';

export function triggerNavigationProgress() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PROGRESS_EVENT, {detail: {action: 'start'}}));
  }
}

export const GlobalProgressBar: React.FC = () => {
  const location = useLocation();
  const syncing = useAppStore((s) => s.syncing);

  const [navigating, setNavigating] = useState(false);
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);

  const prevPathRef = useRef(`${location.pathname}${location.search}`);
  const navTimerRef = useRef<number | null>(null);
  const trickleRef = useRef<number | null>(null);
  const hideRef = useRef<number | null>(null);

  // Trigger brief perceived-performance progress sweep whenever route changes
  useEffect(() => {
    const nextPath = `${location.pathname}${location.search}`;
    if (prevPathRef.current !== nextPath) {
      prevPathRef.current = nextPath;
      setNavigating(true);
      if (navTimerRef.current !== null) window.clearTimeout(navTimerRef.current);
      navTimerRef.current = window.setTimeout(() => {
        setNavigating(false);
      }, 280);
    }
    return () => {
      if (navTimerRef.current !== null) {
        window.clearTimeout(navTimerRef.current);
      }
    };
  }, [location.pathname, location.search]);

  // Also respond immediately when a nav link is tapped before route commits
  useEffect(() => {
    const onProgress = () => {
      setNavigating(true);
      if (navTimerRef.current !== null) window.clearTimeout(navTimerRef.current);
      navTimerRef.current = window.setTimeout(() => {
        setNavigating(false);
      }, 450);
    };
    window.addEventListener(PROGRESS_EVENT, onProgress);
    return () => window.removeEventListener(PROGRESS_EVENT, onProgress);
  }, []);

  const isActive = syncing || navigating;

  useEffect(() => {
    if (trickleRef.current !== null) {
      window.clearInterval(trickleRef.current);
      trickleRef.current = null;
    }
    if (hideRef.current !== null) {
      window.clearTimeout(hideRef.current);
      hideRef.current = null;
    }

    if (isActive) {
      setVisible(true);
      setProgress((prev) => (prev > 0.18 && prev < 0.9 ? prev : 0.22));
      trickleRef.current = window.setInterval(() => {
        setProgress((prev) => {
          if (prev >= 0.88) return prev;
          const step = prev < 0.5 ? 0.14 : prev < 0.75 ? 0.06 : 0.025;
          return Math.min(0.88, Number((prev + step).toFixed(3)));
        });
      }, 140);
    } else if (visible) {
      setProgress(1);
      hideRef.current = window.setTimeout(() => {
        setVisible(false);
        setProgress(0);
      }, 240);
    }

    return () => {
      if (trickleRef.current !== null) window.clearInterval(trickleRef.current);
      if (hideRef.current !== null) window.clearTimeout(hideRef.current);
    };
  }, [isActive, visible]);

  return (
    <div
      role="progressbar"
      aria-label="Page and sync progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      aria-hidden={!visible}
      className={`fixed top-0 left-0 right-0 z-[120] h-[2.5px] pointer-events-none transition-opacity duration-200 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <div
        style={{transform: `scaleX(${progress})`}}
        className="h-full w-full origin-left bg-gradient-to-r from-[#2563EB] via-[#38BDF8] to-[#7C3AED] shadow-[0_0_8px_rgba(37,99,235,0.5)] transition-transform duration-150 ease-out will-change-transform"
      />
    </div>
  );
};
