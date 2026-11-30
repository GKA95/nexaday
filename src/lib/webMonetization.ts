export interface WebMonetizationStreamState {
  active: boolean;
  paymentPointer: string | null;
  assetCode: string | null;
  assetScale: number;
  totalReceivedUnits: number;
}

interface LegacyMonetizationDetail {
  paymentPointer?: string;
  assetCode?: string;
  assetScale?: number;
  amount?: string;
}

interface WebMonetizationV2Event extends Event {
  amountSent?: {
    value?: string;
    currency?: string;
  };
  incomingPayment?: string;
  paymentPointer?: string;
}

interface LegacyDocumentMonetization extends EventTarget {
  state?: 'pending' | 'started' | 'stopped';
}

declare global {
  interface Window {
    __nexadayWebMonetization?: WebMonetizationStreamState;
  }
}

export function registerWebMonetizationListener(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const state: WebMonetizationStreamState = {
    active: false,
    paymentPointer: null,
    assetCode: null,
    assetScale: 9,
    totalReceivedUnits: 0,
  };
  window.__nexadayWebMonetization = state;

  const cleanups: Array<() => void> = [];

  // Web Monetization v2: <link rel="monetization"> monetization event
  const onV2Monetization = (rawEvent: Event) => {
    const ev = rawEvent as WebMonetizationV2Event;
    state.active = true;
    if (ev.paymentPointer) {
      state.paymentPointer = ev.paymentPointer;
    }
    if (ev.amountSent?.currency) {
      state.assetCode = ev.amountSent.currency;
    }
    const numeric = Number.parseFloat(ev.amountSent?.value || '0');
    if (Number.isFinite(numeric) && numeric > 0) {
      state.totalReceivedUnits += numeric;
    }
  };

  window.addEventListener('monetization', onV2Monetization);
  cleanups.push(() => window.removeEventListener('monetization', onV2Monetization));

  // Web Monetization v1 fallback: document.monetization EventTarget
  const legacyTarget = (document as unknown as {monetization?: LegacyDocumentMonetization})
    .monetization;

  if (legacyTarget && typeof legacyTarget.addEventListener === 'function') {
    const onStart = (rawEvent: Event) => {
      const detail = (rawEvent as CustomEvent<LegacyMonetizationDetail>).detail;
      state.active = true;
      if (detail?.paymentPointer) state.paymentPointer = detail.paymentPointer;
      if (detail?.assetCode) state.assetCode = detail.assetCode;
      if (typeof detail?.assetScale === 'number') state.assetScale = detail.assetScale;
    };
    const onProgress = (rawEvent: Event) => {
      const detail = (rawEvent as CustomEvent<LegacyMonetizationDetail>).detail;
      state.active = true;
      if (detail?.assetCode) state.assetCode = detail.assetCode;
      if (typeof detail?.assetScale === 'number') state.assetScale = detail.assetScale;
      const amountNum = Number.parseFloat(detail?.amount || '0');
      if (Number.isFinite(amountNum) && amountNum > 0) {
        state.totalReceivedUnits += amountNum / Math.pow(10, state.assetScale || 9);
      }
    };
    const onStop = () => {
      state.active = false;
    };

    legacyTarget.addEventListener('monetizationstart', onStart);
    legacyTarget.addEventListener('monetizationprogress', onProgress);
    legacyTarget.addEventListener('monetizationstop', onStop);

    cleanups.push(() => {
      legacyTarget.removeEventListener('monetizationstart', onStart);
      legacyTarget.removeEventListener('monetizationprogress', onProgress);
      legacyTarget.removeEventListener('monetizationstop', onStop);
    });
  }

  return () => {
    for (const fn of cleanups) {
      fn();
    }
  };
}
