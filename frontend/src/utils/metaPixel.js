// Meta Pixel helper (Pixel ID: 1026739503315129)
// Guards against duplicate events from React StrictMode, initial PageView double-fire,
// /admin browsing, and OrderSuccess page refreshes.

const safeFbq = (...args) => {
  try {
    if (typeof window !== 'undefined' && typeof window.fbq === 'function') {
      window.fbq(...args);
    }
  } catch {
    // Ignore ad-blocker or script load errors
  }
};

let initialPathSkipped = false;
let lastTrackedPath = typeof window !== 'undefined' ? window.location.pathname : '';

export const trackPageView = (pathname) => {
  if (!pathname || pathname.startsWith('/admin')) return;
  // index.html already fires the initial PageView on page load
  if (!initialPathSkipped) {
    initialPathSkipped = true;
    lastTrackedPath = pathname;
    return;
  }
  if (pathname === lastTrackedPath) return;
  lastTrackedPath = pathname;
  safeFbq('track', 'PageView');
};

let lastViewKey = '';
let lastViewAt = 0;

export const trackViewContent = (product, variant) => {
  if (!product?.id) return;
  const key = String(product.id);
  const now = Date.now();
  // Dedupe StrictMode double-mount for the same product within 2 seconds
  if (lastViewKey === key && now - lastViewAt < 2000) return;
  lastViewKey = key;
  lastViewAt = now;

  safeFbq('track', 'ViewContent', {
    content_ids: [product.id],
    content_name: product.title || '',
    content_type: 'product',
    value: Number(variant?.price ?? product.basePrice ?? 0),
    currency: 'INR',
  });
};

export const trackAddToCart = (product, variant, quantity = 1) => {
  if (!product?.id) return;
  const unitPrice = Number(variant?.price ?? product.basePrice ?? 0);
  const qty = Math.max(1, Number(quantity) || 1);
  safeFbq('track', 'AddToCart', {
    content_ids: [product.id],
    content_name: product.title || '',
    content_type: 'product',
    value: unitPrice * qty,
    currency: 'INR',
    num_items: qty,
  });
};

let lastCheckoutAt = 0;

export const trackInitiateCheckout = (items = [], totalValue = 0) => {
  const validItems = (items || []).filter((i) => !i.isFreeGift);
  if (!validItems.length) return;
  const now = Date.now();
  if (now - lastCheckoutAt < 2000) return;
  lastCheckoutAt = now;

  safeFbq('track', 'InitiateCheckout', {
    content_ids: validItems.map((i) => i.productId || i.id).filter(Boolean),
    content_type: 'product',
    num_items: validItems.reduce((sum, i) => sum + (Number(i.quantity) || 1), 0),
    value: Number(totalValue) || 0,
    currency: 'INR',
  });
};

const trackedOrders = new Set();

export const trackPurchase = (order) => {
  const orderKey = order?.id || order?.orderId || order?.orderNumber;
  if (!orderKey) return;
  const storageKey = `kapee_fb_purchase_${orderKey}`;
  if (trackedOrders.has(orderKey)) return;
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(storageKey)) return;
    sessionStorage.setItem(storageKey, '1');
  } catch {
    // ignore storage restrictions
  }
  trackedOrders.add(orderKey);

  const validItems = (order.items || []).filter((i) => !i.isFreeGift);
  const value = Number(order.total ?? order.pricing?.total ?? 0);

  safeFbq(
    'track',
    'Purchase',
    {
      content_ids: validItems.map((i) => i.productId || i.title).filter(Boolean),
      content_type: 'product',
      num_items: validItems.reduce((sum, i) => sum + (Number(i.quantity) || 1), 0) || 1,
      value,
      currency: 'INR',
    },
    { eventID: String(orderKey) }
  );
};
