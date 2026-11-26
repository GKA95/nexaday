import React from 'react';

interface BrandLogoProps {
  className?: string;
  heightClass?: string;
}

/**
 * Official NexaDay horizontal wordmark (/logo-horizontal.png).
 * Provides an appropriate contrasting light pill surface in dark mode
 * without altering, stretching, or recoloring the supplied logo asset.
 */
export const BrandLogo: React.FC<BrandLogoProps> = ({
  className = '',
  heightClass = 'h-8 sm:h-9',
}) => {
  return (
    <span
      className={`inline-flex items-center rounded-xl transition-colors dark:bg-white/95 dark:px-2.5 dark:py-1 ${className}`}
    >
      <img
        src="/logo-horizontal.png"
        alt="NexaDay"
        className={`${heightClass} w-auto object-contain select-none`}
        referrerPolicy="no-referrer"
      />
    </span>
  );
};

export const BrandIcon: React.FC<{className?: string}> = ({className = 'w-9 h-9'}) => {
  return (
    <img
      src="/pwa-192x192.png"
      alt="NexaDay Icon"
      className={`${className} rounded-xl object-contain select-none`}
      referrerPolicy="no-referrer"
    />
  );
};
