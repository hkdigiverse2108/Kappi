const URL = '/api/delivery-settings';

const handleResponse = async (res) => {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const detail = Array.isArray(body.detail) ? body.detail[0]?.msg || 'Please check your delivery settings.' : body.detail;
    throw new Error(detail || `Request failed (${res.status})`);
  }
  return res.json();
};

export const fetchDeliverySettings = () => fetch(URL).then(handleResponse);

export const saveDeliverySettings = (settings) =>
  fetch(URL, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings)
  }).then(handleResponse);

export const testDeliveryConnection = () =>
  fetch(`${URL}/test`, { method: 'POST' }).then(handleResponse);

export const fetchSelloshipLogs = (params = {}) => {
  const qs = new URLSearchParams();
  if (params.status) qs.set('status', params.status);
  if (params.action) qs.set('action', params.action);
  if (params.orderNumber) qs.set('orderNumber', params.orderNumber);
  if (params.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  return fetch(`${URL}/logs${query ? `?${query}` : ''}`).then(handleResponse);
};

export const checkShippingCharges = (payload) =>
  fetch(`${URL}/shipping-charges`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).then(handleResponse);
