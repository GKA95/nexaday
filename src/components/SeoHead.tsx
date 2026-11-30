import React, {useEffect} from 'react';
import {useLocation} from 'react-router-dom';
import {resolveIlpMonetizationConfig, resolveRouteSeo} from '../lib/seoConfig';

function upsertMeta(attrName: 'name' | 'property', key: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attrName}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertLink(rel: string, href: string, extraAttrs?: Record<string, string>) {
  const typeSelector = extraAttrs?.type ? `[type="${extraAttrs.type}"]` : '';
  let el = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]${typeSelector}`);
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    if (extraAttrs) {
      for (const [k, v] of Object.entries(extraAttrs)) {
        el.setAttribute(k, v);
      }
    }
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

export const SeoHead: React.FC = () => {
  const {pathname} = useLocation();

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const origin = window.location.origin;
    const canonicalUrl = `${origin}${pathname === '/' ? '/' : pathname}`;
    const meta = resolveRouteSeo(pathname, origin);
    const ilp = resolveIlpMonetizationConfig(import.meta.env.VITE_ILP_PAYMENT_POINTER);
    const robotsValue =
      meta.robots === 'index, follow'
        ? 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1'
        : 'noindex, nofollow';

    document.title = meta.title;
    upsertMeta('name', 'description', meta.description);
    upsertMeta('name', 'keywords', meta.keywords);
    upsertMeta('name', 'robots', robotsValue);
    upsertMeta('name', 'googlebot', robotsValue);
    upsertMeta('name', 'bingbot', robotsValue);
    upsertMeta('name', 'monetization', ilp.paymentPointer);

    upsertLink('canonical', canonicalUrl);
    upsertLink('monetization', ilp.walletUrl);

    const existingMarkdownLink = document.head.querySelector<HTMLLinkElement>(
      'link[rel="alternate"][type="text/markdown"]'
    );
    if (meta.markdownAlternate) {
      upsertLink('alternate', `${origin}${meta.markdownAlternate}`, {
        type: 'text/markdown',
        title: meta.title,
      });
    } else if (existingMarkdownLink) {
      existingMarkdownLink.remove();
    }

    upsertMeta('property', 'og:type', meta.ogType || 'website');
    upsertMeta('property', 'og:title', meta.title);
    upsertMeta('property', 'og:description', meta.description);
    upsertMeta('property', 'og:url', canonicalUrl);
    upsertMeta('property', 'og:site_name', 'NexaDay');

    upsertMeta('name', 'twitter:card', 'summary_large_image');
    upsertMeta('name', 'twitter:title', meta.title);
    upsertMeta('name', 'twitter:description', meta.description);

    // Replace route-level JSON-LD structured data cleanly
    const existingDynamic = document.head.querySelector<HTMLScriptElement>(
      'script[data-nexa-seo="dynamic"]'
    );
    if (meta.jsonLd) {
      const script = existingDynamic || document.createElement('script');
      script.type = 'application/ld+json';
      script.setAttribute('data-nexa-seo', 'dynamic');
      script.textContent = JSON.stringify(meta.jsonLd);
      if (!existingDynamic) {
        document.head.appendChild(script);
      }
    } else if (existingDynamic) {
      existingDynamic.remove();
    }
  }, [pathname]);

  return null;
};
