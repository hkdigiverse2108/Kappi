// Auto-fills City, State, and Country from Indian 6-digit Pincode via postalpincode.in
export const lookupPincode = async (rawPin) => {
  const pin = String(rawPin || '').replace(/\D/g, '').slice(0, 6);
  if (pin.length !== 6) return { valid: false, pin };

  try {
    const res = await fetch(`https://api.postalpincode.in/pincode/${pin}`);
    if (!res.ok) return { valid: false, pin };
    const data = await res.json();
    const first = Array.isArray(data) ? data[0] : null;
    const po = first?.Status === 'Success' && Array.isArray(first.PostOffice) ? first.PostOffice[0] : null;
    if (!po) return { valid: false, pin };
    return {
      valid: true,
      pin,
      city: po.District || po.Block || po.Name || '',
      state: po.State || '',
      country: po.Country || 'India',
    };
  } catch {
    return { valid: false, pin };
  }
};
