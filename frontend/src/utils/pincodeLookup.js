// Auto-fills City, State, and Country from Indian 6-digit Pincode via postalpincode.in
export const lookupPincode = async (rawPin) => {
  const pin = String(rawPin || '').replace(/\D/g, '').slice(0, 6);
  if (pin.length !== 6) return { valid: false, pin };

  try {
    const res = await fetch(`https://api.postalpincode.in/pincode/${pin}`);
    if (!res.ok) return { valid: false, pin };
    const data = await res.json();
    const first = Array.isArray(data) ? data[0] : null;
    const postOffices = first?.Status === 'Success' && Array.isArray(first.PostOffice) ? first.PostOffice : [];
    const po = postOffices[0] || null;
    if (!po) return { valid: false, pin, areas: [] };
    const areas = Array.from(
      new Set(
        postOffices
          .map((item) => String(item?.Name || '').trim())
          .filter(Boolean)
      )
    );
    return {
      valid: true,
      pin,
      city: po.District || po.Block || po.Name || '',
      state: po.State || '',
      country: po.Country || 'India',
      areas,
    };
  } catch {
    return { valid: false, pin, areas: [] };
  }
};

export const reverseGeocodeCoords = async (lat, lng) => {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&format=json&addressdetails=1`,
      { headers: { Accept: 'application/json' } }
    );
    if (!res.ok) return { ok: false };
    const data = await res.json();
    const addr = data?.address || {};
    const pin = String(addr.postcode || '').replace(/\D/g, '').slice(0, 6);
    const city =
      addr.city ||
      addr.town ||
      addr.city_district ||
      addr.state_district ||
      addr.county ||
      '';
    const state = addr.state || '';
    const country = addr.country || 'India';
    const areaParts = [
      addr.road,
      addr.neighbourhood,
      addr.suburb,
      addr.quarter,
      addr.village,
      addr.town,
    ].filter(Boolean);
    const uniqueAreas = Array.from(new Set(areaParts));
    const areaStr = uniqueAreas.slice(0, 2).join(', ');
    const excludeSet = new Set(
      [city, state, country, pin, addr.road, addr.suburb].map((v) => String(v || '').trim().toLowerCase()).filter(Boolean)
    );
    const houseParts = Array.from(
      new Set(
        [
          addr.house_number,
          addr.building,
          addr.residential,
          addr.commercial,
          addr.industrial,
          addr.complex,
          addr.amenity,
          data?.name,
        ]
          .map((v) => String(v || '').trim())
          .filter((v) => v && !excludeSet.has(v.toLowerCase()))
      )
    );
    const landmark = addr.amenity || addr.shop || addr.public_building || addr.neighbourhood || addr.suburb || '';
    return {
      ok: true,
      house: houseParts.slice(0, 2).join(', '),
      area: areaStr,
      landmark: landmark && !uniqueAreas.slice(0, 2).includes(landmark) ? landmark : '',
      pincode: pin,
      city,
      state,
      country,
      displayName: data?.display_name || '',
    };
  } catch {
    return { ok: false };
  }
};
