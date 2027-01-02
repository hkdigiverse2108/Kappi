import React, { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  ShieldCheck,
  Lock,
  Truck,
  Banknote,
  CreditCard,
  CheckCircle2,
  ChevronRight,
  ArrowLeft,
  ChevronDown,
  ShoppingBag,
  MapPin,
  LocateFixed,
  Loader2
} from 'lucide-react';
import { Helmet } from 'react-helmet-async';
import { Logo } from '../components/common/Logo';
import { useCartStore } from '../store/useCartStore';
import { useUserStore } from '../store/useUserStore';
import { trackInitiateCheckout } from '../utils/metaPixel';
import { lookupPincode, reverseGeocodeCoords } from '../utils/pincodeLookup';
import { CouponField } from '../components/cart/CouponField';
import { placeOrder, createRazorpayOrder, verifyRazorpayOrder } from '../api/orderApi';
import { useAdminStore } from '../admin/store/adminStore';

const loadRazorpayScript = () =>
  new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });

export const Checkout = () => {
  const navigate = useNavigate();
  const {
    items,
    getSubtotal,
    getSavings,
    getShippingFee,
    getCouponDiscount,
    getExtraTierDiscount,
    getFinalTotal,
    getPaymentAdjustments,
    coupon,
    orderNote,
    clearCart
  } = useCartStore();

  const { user, isLoggedIn, loadSession, loadMyOrders, addAddress, updateAddress, setDefaultAddress } = useUserStore();

  useEffect(() => {
    const subtotal = items.filter((i) => !i.isFreeGift).reduce((s, i) => s + i.price * i.quantity, 0);
    trackInitiateCheckout(items, subtotal);
    // Auto-prompt for current location on Checkout open when no saved address is prefilled
    if (items.length > 0 && !savedAddress?.addressLine1) {
      handleUseCurrentLocation();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Steps: 1: Shipping Address, 2: Payment
  const [currentStep, setCurrentStep] = useState(1);
  const [isProcessing, setIsProcessing] = useState(false);
  const [stepError, setStepErrorMessage] = useState('');
  const [orderError, setOrderError] = useState('');
  const [showMobileSummary, setShowMobileSummary] = useState(false);

  // Form Fields
  const [email, setEmail] = useState(user?.email || '');
  // Prefilled from the logged-in customer's default address (empty for guests)
  const savedAddresses = (isLoggedIn && user?.addresses) || [];
  const savedAddress = savedAddresses.find((a) => a.isDefault) || savedAddresses[0];
  const fullName = savedAddress?.name || user?.name || '';
  const [phone, setPhone] = useState(savedAddress?.phone || user?.phone || '');
  const [alternatePhone, setAlternatePhone] = useState('');
  const [firstName, setFirstName] = useState(fullName.split(' ')[0] || '');
  const [lastName, setLastName] = useState(fullName.split(' ').slice(1).join(' ') || '');
  const [houseNo, setHouseNo] = useState(savedAddress?.addressLine1 || '');
  const [areaStreet, setAreaStreet] = useState('');
  const [landmark, setLandmark] = useState(savedAddress?.addressLine2 || '');
  const [pincode, setPincode] = useState(savedAddress?.pincode || '');
  const [city, setCity] = useState(savedAddress?.city || '');
  const [state, setState] = useState(savedAddress?.state || '');
  const [country, setCountry] = useState(savedAddress?.country || 'India');
  const [pincodeHint, setPincodeHint] = useState('');
  const [pincodeAreas, setPincodeAreas] = useState([]);
  const [geoCoords, setGeoCoords] = useState({ lat: null, lng: null });
  const [geoLoading, setGeoLoading] = useState(false);
  const [geoStatus, setGeoStatus] = useState('');
  // Saved address the order ships to (null while typing a new one); clicking one copies
  // its fields into the address form, where they can be edited
  const [selectedAddressId, setSelectedAddressId] = useState(savedAddress?.id || null);
  // Signed-in customers can keep this address in their profile as the default (ticked when they have none yet)
  const [saveAddress, setSaveAddress] = useState(!savedAddresses.length);

  const fillAddressForm = (a) => {
    const name = a?.name || user?.name || '';
    setFirstName(name.split(' ')[0] || '');
    setLastName(name.split(' ').slice(1).join(' ') || '');
    if (a?.phone) setPhone(a.phone);
    setHouseNo(a?.addressLine1 || '');
    setAreaStreet('');
    setLandmark(a?.addressLine2 || '');
    setPincode(a?.pincode || '');
    setCity(a?.city || '');
    setState(a?.state || '');
    if (a?.pincode && /^\d{6}$/.test(a.pincode)) {
      handlePincodeChange(a.pincode);
    }
  };

  const handleSelectAddress = (a) => {
    setSelectedAddressId(a.id);
    fillAddressForm(a);
    setSaveAddress(false);
    setStepErrorMessage('');
  };

  const handleNewAddress = () => {
    setSelectedAddressId(null);
    setHouseNo('');
    setAreaStreet('');
    setLandmark('');
    setPincode('');
    setCity('');
    setState('');
    setPincodeAreas([]);
    setGeoCoords({ lat: null, lng: null });
    setGeoStatus('');
    setSaveAddress(true);
    setStepErrorMessage('');
  };

  // Payment Option - only the ones switched on in Admin > Delivery & Payments > Payment Gateway
  const paymentSettings = useAdminStore((s) => s.paymentSettings);
  const loadPaymentSettings = useAdminStore((s) => s.loadPaymentSettings);
  useEffect(() => {
    loadPaymentSettings();
  }, [loadPaymentSettings]);
  const paymentOptions = [
    paymentSettings?.codEnabled && {
      id: 'cod',
      icon: Banknote,
      title: 'Cash On Delivery (COD)',
      hint: 'Pay at doorstep with cash or delivery QR'
    },
    paymentSettings?.razorpayEnabled && {
      id: 'razorpay',
      icon: CreditCard,
      title: 'Pay Online (Razorpay)',
      hint: 'UPI, Debit/Credit Cards & Net Banking'
    }
  ].filter(Boolean);
  const [paymentMethod, setPaymentMethod] = useState('cod');
  // Falls back to the first available option when the chosen one is not offered
  const selectedPayment = paymentOptions.some((o) => o.id === paymentMethod) ? paymentMethod : paymentOptions[0]?.id;

  // Auto-fill city, state, country, and locality suggestions from postalpincode.in
  const handlePincodeChange = async (val) => {
    const clean = String(val || '').replace(/\D/g, '').slice(0, 6);
    setPincode(clean);
    setPincodeHint('');
    if (clean.length < 6) {
      setPincodeAreas([]);
      return;
    }
    const info = await lookupPincode(clean);
    if (info.valid) {
      if (info.city) setCity(info.city);
      if (info.state) setState(info.state);
      if (info.country) setCountry(info.country);
      setPincodeAreas(info.areas || []);
      setPincodeHint('');
    } else {
      setPincodeAreas([]);
      setPincodeHint('Could not verify pincode automatically — please check or enter city/state manually.');
    }
  };

  // Capture device GPS coordinates and reverse-geocode into structured address fields
  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      setGeoStatus('Location is not supported by your browser. Please enter your address manually.');
      return;
    }
    setGeoLoading(true);
    setGeoStatus('Fetching your GPS location...');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setGeoCoords({ lat, lng });
        const rev = await reverseGeocodeCoords(lat, lng);
        setGeoLoading(false);
        if (rev.ok) {
          if (rev.house && !houseNo.trim()) setHouseNo(rev.house);
          if (rev.area) setAreaStreet(rev.area);
          if (rev.landmark && !landmark.trim()) setLandmark(rev.landmark);
          if (rev.city) setCity(rev.city);
          if (rev.state) setState(rev.state);
          if (rev.country) setCountry(rev.country);
          if (rev.pincode && /^\d{6}$/.test(rev.pincode)) {
            await handlePincodeChange(rev.pincode);
          }
          setGeoStatus('Location detected! Please verify your Flat / House No. & Landmark.');
        } else {
          setGeoStatus('GPS coordinates captured. Please fill in your address fields below.');
        }
      },
      (err) => {
        setGeoLoading(false);
        if (err?.code === 1) {
          setGeoStatus('Location permission denied. Please allow location access or type your address manually.');
        } else {
          setGeoStatus('Could not detect location. Please enter your address manually.');
        }
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    );
  };

  const subtotal = getSubtotal();
  const savings = getSavings();
  const shippingFee = getShippingFee();
  const couponDiscount = getCouponDiscount();
  const extraTierDiscount = getExtraTierDiscount();
  // COD charge / prepaid discount set in Admin > Delivery & Payments, for the payment option chosen
  const { codCharge, prepaidDiscount } = getPaymentAdjustments(paymentSettings, selectedPayment);
  const finalTotal = Math.max(0, getFinalTotal() - prepaidDiscount + codCharge);
  // What each payment option adds or saves, shown on its card
  // Badge and strip shown on a payment option for its COD charge / prepaid discount
  const paymentNote = (id) => {
    const { codCharge: charge, prepaidDiscount: discount } = getPaymentAdjustments(paymentSettings, id);
    const rule = paymentSettings?.[id === 'cod' ? 'codCharge' : 'prepaidDiscount'];
    const percent = rule?.type === 'percent' ? ` (${rule.value}%)` : '';
    if (charge) {
      return {
        tone: 'cod',
        badge: `+₹${charge} Extra`,
        text: `An extra ₹${charge}${percent} COD handling charge is added to this order.`
      };
    }
    if (discount) {
      return {
        tone: 'prepaid',
        badge: `Save ₹${discount}`,
        text: `Pay online and get ₹${discount}${percent} off instantly on this order.`
      };
    }
    return null;
  };

  if (items.length === 0) {
    return (
      <div className="max-w-md mx-auto text-center py-20 px-4 space-y-4">
        <h2 className="font-serif text-2xl font-bold">No items in your cart</h2>
        <Link to="/shop" className="btn-primary inline-flex text-xs">
          Return to Shop
        </Link>
      </div>
    );
  }

  const combinedLine1 = [houseNo.trim(), areaStreet.trim()].filter(Boolean).join(', ');
  const combinedLine2 = landmark.trim()
    ? landmark.trim().toLowerCase().startsWith('near ')
      ? landmark.trim()
      : `Near ${landmark.trim()}`
    : '';

  // Step 1 is not a <form>, so its required fields are checked here before moving to payment
  const handleContinueToPayment = () => {
    const failStep = (message) => setStepErrorMessage(message);
    const missing = [email, phone, firstName, lastName, houseNo, areaStreet, landmark, pincode, city, state].some(
      (v) => !String(v).trim()
    );
    if (missing) return failStep('Please fill in all the required (*) fields.');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return failStep('Please enter a valid email address.');

    const cleanPhone = phone.replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(cleanPhone) || /^(\d)\1{9}$/.test(cleanPhone)) {
      return failStep('Please enter a valid 10-digit Indian mobile number.');
    }
    const cleanAlt = alternatePhone.replace(/\D/g, '');
    if (cleanAlt && (!/^[6-9]\d{9}$/.test(cleanAlt) || /^(\d)\1{9}$/.test(cleanAlt))) {
      return failStep('Please enter a valid 10-digit alternate mobile number (or leave it blank).');
    }
    if (!/^\d{6}$/.test(pincode.trim())) return failStep('Please enter a valid 6-digit pincode.');

    const dummyWords = new Set([
      'na', 'n/a', 'nil', 'none', 'null', 'test', 'testing', 'asdf', 'qwer', 'xyz', 'abc', 'aaa',
      '123', '1234', '12345', '0000', 'home', 'house', 'address', 'street', 'road', 'city', 'india', '.', '-', '--'
    ]);
    const isGarbage = (val) => {
      const normalized = String(val || '').trim().toLowerCase();
      return dummyWords.has(normalized) || /^(\w)\1{2,}$/.test(normalized);
    };

    if (houseNo.trim().length < 4 || isGarbage(houseNo)) {
      return failStep('Please enter a complete Flat / House No., Building or Society name.');
    }
    if (areaStreet.trim().length < 3 || isGarbage(areaStreet)) {
      return failStep('Please enter a valid Road / Area / Locality name.');
    }
    if (landmark.trim().length < 3 || isGarbage(landmark)) {
      return failStep('Please enter a valid Nearby Landmark so the delivery partner can locate you.');
    }
    if (sameText(houseNo, city) || sameText(areaStreet, city) || sameText(combinedLine1, city)) {
      return failStep('Please enter your full street/building address, not just the city name.');
    }

    setStepErrorMessage('');
    setCurrentStep(2);
  };

  // Address as it would be saved to the customer's profile
  const addressData = {
    name: `${firstName} ${lastName}`.trim(),
    phone: phone.trim(),
    addressLine1: combinedLine1,
    addressLine2: combinedLine2,
    city: city.trim(),
    state: state.trim(),
    pincode: pincode.trim()
  };
  const sameText = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const selectedAddress = savedAddresses.find((a) => a.id === selectedAddressId);
  // Has the customer edited the selected saved address in the form?
  const selectedAddressEdited =
    !!selectedAddress && Object.keys(addressData).some((key) => !sameText(selectedAddress[key], addressData[key]));
  // A new address typed here that matches one already saved is not saved twice
  const matchingAddress =
    selectedAddress ||
    savedAddresses.find(
      (a) => sameText(a.addressLine1, combinedLine1) && sameText(a.pincode, pincode) && sameText(a.city, city)
    );
  // Nothing to save when the order ships to the unchanged default address
  const canSaveAddress = isLoggedIn && !(matchingAddress?.isDefault && !selectedAddressEdited);

  const handlePlaceOrder = async (e) => {
    e.preventDefault();
    setIsProcessing(true);
    setOrderError('');

    const orderPayload = {
      customer: { name: `${firstName} ${lastName}`.trim(), phone: phone.trim(), email: email.trim() },
      shippingAddress: {
        line1: combinedLine1,
        line2: combinedLine2,
        city: city.trim(),
        state: state.trim(),
        pincode: pincode.trim(),
        country: country.trim() || 'India',
        alternatePhone: alternatePhone.replace(/\D/g, '').slice(0, 10),
        lat: geoCoords.lat,
        lng: geoCoords.lng
      },
      items: items.map((i) => ({
        productId: i.productId,
        variantId: i.variantId || null,
        quantity: i.quantity,
        isFreeGift: !!i.isFreeGift
      })),
      paymentMethod: selectedPayment,
      couponCode: coupon?.code || null,
      notes: orderNote || ''
    };

    const finishOrder = async (order) => {
      if (canSaveAddress && saveAddress) {
        try {
          if (!matchingAddress) {
            await addAddress({ ...addressData, type: 'Home', isDefault: true });
          } else {
            if (selectedAddressEdited) {
              await updateAddress(matchingAddress.id, { ...addressData, type: matchingAddress.type || 'Home' });
            }
            if (!matchingAddress.isDefault) await setDefaultAddress(matchingAddress.id);
          }
        } catch (err) {
          console.error('Could not save the address:', err);
        }
      }
      clearCart();
      await loadSession();
      loadMyOrders();
      navigate(`/order-success?orderId=${order.orderNumber}`);
    };

    try {
      if (selectedPayment === 'razorpay') {
        const loaded = await loadRazorpayScript();
        if (!loaded || !window.Razorpay) {
          throw new Error('Could not load Razorpay checkout. Please check your internet connection and try again.');
        }
        const rzpOrder = await createRazorpayOrder(orderPayload);
        const options = {
          key: rzpOrder.keyId,
          amount: rzpOrder.amount,
          currency: rzpOrder.currency || 'INR',
          name: 'KAPEE Enterprise',
          description: 'Order Payment',
          order_id: rzpOrder.razorpayOrderId,
          prefill: {
            name: rzpOrder.customer?.name || orderPayload.customer.name,
            email: rzpOrder.customer?.email || orderPayload.customer.email,
            contact: rzpOrder.customer?.phone || orderPayload.customer.phone
          },
          theme: { color: '#0A5C55' },
          handler: async (response) => {
            try {
              const verifiedOrder = await verifyRazorpayOrder({
                ...orderPayload,
                razorpayOrderId: response.razorpay_order_id,
                razorpayPaymentId: response.razorpay_payment_id,
                razorpaySignature: response.razorpay_signature
              });
              await finishOrder(verifiedOrder);
            } catch (err) {
              setOrderError(err.message || 'Payment verification failed.');
              setIsProcessing(false);
            }
          },
          modal: {
            ondismiss: () => {
              setIsProcessing(false);
            }
          }
        };
        const rzp = new window.Razorpay(options);
        rzp.on('payment.failed', (resp) => {
          setOrderError(resp?.error?.description || 'Payment failed. Please try again.');
          setIsProcessing(false);
        });
        rzp.open();
        return;
      }

      // Cash on Delivery (COD): backend works out prices and total
      const order = await placeOrder(orderPayload);
      await finishOrder(order);
    } catch (err) {
      setOrderError(err.message);
      setIsProcessing(false);
    }
  };

  return (
    <div className="min-h-screen bg-ivory">
      <Helmet>
        <title>Secure Checkout | KAPEE Enterprise</title>
      </Helmet>

      {/* Checkout Minimal Header */}
      <header className="bg-white border-b border-emerald-soft py-4 px-4 sm:px-8">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <Logo className="h-9 w-auto" />
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-deep">
            <Lock className="w-4 h-4 text-success" />
            <span>256-bit Bank Grade Encryption</span>
          </div>
        </div>
      </header>

      {/* Mobile Collapsible Order Summary Bar */}
      <div className="lg:hidden bg-white border-b border-emerald-soft px-4 py-3">
        <button
          onClick={() => setShowMobileSummary(!showMobileSummary)}
          className="w-full flex items-center justify-between text-xs font-bold text-ink"
        >
          <span className="flex items-center gap-1.5 text-emerald">
            <ShoppingBag className="w-4 h-4" />
            {showMobileSummary ? 'Hide order summary' : 'Show order summary'}
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showMobileSummary ? 'rotate-180' : ''}`} />
          </span>
          <span className="text-sm font-extrabold text-emerald-deep">₹{finalTotal}</span>
        </button>

        {showMobileSummary && (
          <div className="pt-4 space-y-3 text-xs border-t border-emerald-soft mt-3">
            {items.map((i) => (
              <div key={i.id} className="flex justify-between items-center gap-2">
                <span className="text-ink line-clamp-1">{i.title} (x{i.quantity})</span>
                <span className="font-bold text-emerald-deep">₹{i.price * i.quantity}</span>
              </div>
            ))}
            {coupon && (
              <div className="flex justify-between text-success font-semibold">
                <span>Coupon ({coupon.code})</span>
                <span>-₹{couponDiscount}</span>
              </div>
            )}
            {prepaidDiscount > 0 && (
              <div className="flex justify-between text-success font-semibold">
                <span>Prepaid Discount</span>
                <span>-₹{prepaidDiscount}</span>
              </div>
            )}
            {codCharge > 0 && (
              <div className="flex justify-between text-ink font-semibold">
                <span>COD Charge</span>
                <span>+₹{codCharge}</span>
              </div>
            )}
          </div>
        )}

        {/* Coupon stays visible on mobile, e.g. right after Buy Now */}
        <div className="pt-3">
          <CouponField />
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          {/* ========================================================
              LEFT COLUMN: STEP-BY-STEP CHECKOUT FORM
             ======================================================== */}
          <div className="lg:col-span-7 space-y-8">
            {/* Steps Indicator */}
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider">
              <span className={`px-2.5 py-1 rounded-lg ${currentStep >= 1 ? 'bg-emerald text-white' : 'bg-muted/20 text-muted'}`}>
                1. Shipping Address
              </span>
              <ChevronRight className="w-4 h-4 text-muted" />
              <span className={`px-2.5 py-1 rounded-lg ${currentStep >= 2 ? 'bg-emerald text-white' : 'bg-muted/20 text-muted'}`}>
                2. Payment Method
              </span>
            </div>

            {/* Step 1: Contact & Shipping Address */}
            {currentStep === 1 && (
              <div className="bg-white rounded-3xl p-6 sm:p-8 border border-emerald-soft shadow-soft space-y-6">
                <div>
                  <h2 className="font-serif text-xl font-bold text-ink">Contact Information</h2>
                  <p className="text-xs text-muted">We will send tracking updates to your phone and email.</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block font-bold text-ink mb-1">Email Address *</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-soft focus:border-emerald outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-ink mb-1">Mobile Number (for delivery OTP) *</label>
                    <input
                      type="tel"
                      inputMode="numeric"
                      pattern="[0-9]{10}"
                      maxLength={10}
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                      placeholder="10-digit mobile number"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-soft focus:border-emerald outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-ink mb-1">Alternate Mobile Number (Optional)</label>
                    <input
                      type="tel"
                      inputMode="numeric"
                      pattern="[0-9]{10}"
                      maxLength={10}
                      value={alternatePhone}
                      onChange={(e) => setAlternatePhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                      placeholder="Optional backup 10-digit number"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-soft focus:border-emerald outline-none"
                    />
                  </div>
                </div>

                <div className="pt-4 border-t border-emerald-soft">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h2 className="font-serif text-xl font-bold text-ink">Shipping Address</h2>
                    <button
                      type="button"
                      onClick={handleUseCurrentLocation}
                      disabled={geoLoading}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald/10 text-emerald hover:bg-emerald/20 transition-colors disabled:opacity-60"
                    >
                      {geoLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <LocateFixed className="w-3.5 h-3.5" />
                      )}
                      {geoLoading ? 'Detecting...' : 'Use My Current Location'}
                    </button>
                  </div>

                  {geoStatus && (
                    <div className="mb-3 px-3 py-2 rounded-xl bg-emerald/5 border border-emerald/20 text-[11px] text-emerald-900 flex items-center gap-2">
                      <MapPin className="w-3.5 h-3.5 text-emerald shrink-0" />
                      <span>{geoStatus}</span>
                    </div>
                  )}

                  <div className="space-y-4 text-xs">
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block font-bold text-ink mb-1">First Name *</label>
                        <input
                          type="text"
                          required
                          value={firstName}
                          onChange={(e) => setFirstName(e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-soft focus:border-emerald outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-ink mb-1">Last Name *</label>
                        <input
                          type="text"
                          required
                          value={lastName}
                          onChange={(e) => setLastName(e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-soft focus:border-emerald outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block font-bold text-ink mb-1">Flat / House No., Building / Society *</label>
                      <input
                        type="text"
                        required
                        value={houseNo}
                        onChange={(e) => setHouseNo(e.target.value)}
                        placeholder="e.g. A-402, Shantiniketan Residency"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-soft focus:border-emerald outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block font-bold text-ink mb-1">Road / Area / Locality *</label>
                        <input
                          type="text"
                          required
                          value={areaStreet}
                          onChange={(e) => setAreaStreet(e.target.value)}
                          placeholder="e.g. Katargam Main Road"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-soft focus:border-emerald outline-none"
                        />
                        {pincodeAreas.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {pincodeAreas.slice(0, 6).map((area) => (
                              <button
                                key={area}
                                type="button"
                                onClick={() => setAreaStreet(area)}
                                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors ${
                                  areaStreet.trim().toLowerCase() === area.toLowerCase()
                                    ? 'bg-emerald text-white border-emerald'
                                    : 'bg-cream border-emerald-soft text-ink/80 hover:border-emerald'
                                }`}
                              >
                                {area}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <div>
                        <label className="block font-bold text-ink mb-1">Nearby Landmark *</label>
                        <input
                          type="text"
                          required
                          value={landmark}
                          onChange={(e) => setLandmark(e.target.value)}
                          placeholder="e.g. Near Gajera School / HP Petrol Pump"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-soft focus:border-emerald outline-none"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="col-span-2 sm:col-span-1">
                        <label className="block font-bold text-ink mb-1">Pincode *</label>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          required
                          value={pincode}
                          onChange={(e) => handlePincodeChange(e.target.value)}
                          placeholder="6-digit PIN"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-soft focus:border-emerald outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-ink mb-1">City *</label>
                        <input
                          type="text"
                          required
                          value={city}
                          onChange={(e) => setCity(e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-soft focus:border-emerald outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-ink mb-1">State *</label>
                        <input
                          type="text"
                          required
                          value={state}
                          onChange={(e) => setState(e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-soft focus:border-emerald outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-ink mb-1">Country *</label>
                        <input
                          type="text"
                          required
                          value={country}
                          onChange={(e) => setCountry(e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-soft focus:border-emerald outline-none"
                        />
                      </div>
                    </div>
                    {pincodeHint && (
                      <p className="text-[11px] text-amber-700 font-medium">{pincodeHint}</p>
                    )}
                  </div>

                  {/* Addresses saved in the customer's profile, below the form: clicking one fills the fields above */}
                  {savedAddresses.length > 0 && (
                    <div className="mt-6">
                      <h3 className="text-xs font-bold text-ink mb-2">Saved Addresses</h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                        {savedAddresses.map((a) => {
                          const isSelected = a.id === selectedAddressId;
                          return (
                            <button
                              key={a.id}
                              type="button"
                              onClick={() => handleSelectAddress(a)}
                              aria-pressed={isSelected}
                              className={`relative min-w-0 h-full text-left p-3.5 rounded-xl border transition-colors ${
                                isSelected ? 'border-emerald bg-emerald/5 ring-1 ring-emerald' : 'border-emerald-soft hover:border-emerald/60'
                              }`}
                            >
                              {isSelected && <CheckCircle2 className="absolute top-3 right-3 w-4 h-4 text-emerald" />}
                              <div className="flex items-center gap-1.5 flex-wrap pr-5">
                                {a.type && (
                                  <span className="px-1.5 py-0.5 rounded bg-ivory border border-emerald-soft text-[10px] font-bold uppercase text-muted">
                                    {a.type}
                                  </span>
                                )}
                                {a.isDefault && (
                                  <span className="px-1.5 py-0.5 rounded bg-emerald text-white text-[10px] font-bold uppercase">
                                    Default
                                  </span>
                                )}
                              </div>
                              <p className="font-bold text-ink mt-2 truncate">{a.name}</p>
                              <p className="text-muted mt-0.5 line-clamp-2">
                                {a.addressLine1}, {a.city}, {a.state} - {a.pincode}
                              </p>
                              {a.phone && <p className="text-muted mt-0.5">Mobile: {a.phone}</p>}
                            </button>
                          );
                        })}

                        <button
                          type="button"
                          onClick={handleNewAddress}
                          aria-pressed={!selectedAddressId}
                          className={`min-h-[110px] h-full flex flex-col items-center justify-center gap-1 p-3.5 rounded-xl border border-dashed text-xs font-bold text-emerald transition-colors ${
                            !selectedAddressId ? 'border-emerald bg-emerald/5' : 'border-emerald-soft hover:border-emerald'
                          }`}
                        >
                          <span className="text-lg leading-none">+</span>
                          New Address
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Save to profile as the default address (signed-in customers only) */}
                {canSaveAddress && (
                  <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-ivory border border-emerald-soft cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={saveAddress}
                      onChange={(e) => setSaveAddress(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded text-emerald focus:ring-emerald"
                    />
                    <span>
                      <span className="block text-xs font-bold text-ink">
                        {selectedAddressEdited ? 'Save these changes to my profile' : 'Save this address to my profile'} as my default address
                      </span>
                      <span className="block text-[11px] text-muted">It will be picked first next time and shown in My Account &gt; Addresses.</span>
                    </span>
                  </label>
                )}

                {stepError && <p className="text-xs font-semibold text-error">{stepError}</p>}

                <button
                  type="button"
                  onClick={handleContinueToPayment}
                  className="btn-primary w-full text-xs sm:text-sm font-bold py-3.5"
                >
                  Continue to Payment Options →
                </button>
              </div>
            )}

            {/* Step 2: Payment Method */}
            {currentStep === 2 && (
              <form onSubmit={handlePlaceOrder} className="bg-white rounded-3xl p-6 sm:p-8 border border-emerald-soft shadow-soft space-y-6">
                <div className="flex items-center justify-between pb-3 border-b border-emerald-soft">
                  <div>
                    <h2 className="font-serif text-xl font-bold text-ink">Payment Method</h2>
                    <p className="text-xs text-muted">All transactions are secure and encrypted.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCurrentStep(1)}
                    className="text-xs font-semibold text-emerald hover:underline flex items-center gap-1"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" /> Edit Address
                  </button>
                </div>

                {/* Delivery Address Snapshot */}
                <div className="p-3.5 rounded-2xl bg-ivory border border-emerald-soft text-xs flex justify-between items-center">
                  <div>
                    <p className="font-bold text-ink">Delivering to: {firstName} {lastName}</p>
                    <p className="text-muted">{addressLine}, {city}, {state} - {pincode}</p>
                  </div>
                  <span className="text-success font-bold">Standard Delivery</span>
                </div>

                {/* Payment Options Selection */}
                <div className="space-y-3">
                  {paymentOptions.length === 0 && (
                    <p className="text-xs text-muted">Loading payment options...</p>
                  )}
                  {paymentOptions.map(({ id, icon: Icon, title, hint }) => {
                    const note = paymentNote(id);
                    const isSelected = selectedPayment === id;
                    const isPrepaid = note?.tone === 'prepaid';
                    return (
                      <div
                        key={id}
                        onClick={() => setPaymentMethod(id)}
                        className={`relative rounded-2xl border-2 cursor-pointer transition-all overflow-hidden ${
                          isSelected ? 'border-emerald bg-emerald-soft/30 shadow-soft' : 'border-emerald-soft hover:border-emerald/50'
                        }`}
                      >
                        <div className="p-4 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <span
                              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                                isSelected ? 'bg-emerald text-white' : 'bg-ivory text-emerald border border-emerald-soft'
                              }`}
                            >
                              <Icon className="w-5 h-5" />
                            </span>
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-ink flex items-center gap-2 flex-wrap">
                                {title}
                                {isPrepaid && (
                                  <span className="px-1.5 py-0.5 rounded bg-success text-white text-[9px] font-extrabold uppercase tracking-wider">
                                    Best Value
                                  </span>
                                )}
                              </p>
                              <p className="text-[11px] text-muted">{hint}</p>
                            </div>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            {note && (
                              <span
                                className={`px-2.5 py-1 rounded-lg text-xs font-extrabold whitespace-nowrap ${
                                  isPrepaid ? 'bg-success text-white' : 'bg-amber-100 text-amber-800 border border-amber-300'
                                }`}
                              >
                                {note.badge}
                              </span>
                            )}
                            <input
                              type="radio"
                              checked={isSelected}
                              onChange={() => setPaymentMethod(id)}
                              className="w-4 h-4 text-emerald"
                            />
                          </div>
                        </div>
                        {note && (
                          <div
                            className={`px-4 py-2 text-[11px] font-semibold border-t ${
                              isPrepaid ? 'bg-success/10 text-success border-success/20' : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {note.text}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {orderError && (
                  <p className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-error">{orderError}</p>
                )}

                {/* Complete Order Button */}
                <button
                  type="submit"
                  disabled={isProcessing || !selectedPayment}
                  className="btn-gold w-full text-sm font-bold py-4 tracking-wider uppercase shadow-gold flex items-center justify-center gap-2"
                >
                  {isProcessing ? (
                    <span className="flex items-center gap-2">
                      <span className="w-4 h-4 border-2 border-emerald-950 border-t-transparent rounded-full animate-spin" />
                      Securing Your Order...
                    </span>
                  ) : (
                    `Place Order • ₹${finalTotal}`
                  )}
                </button>
              </form>
            )}
          </div>

          {/* ========================================================
              RIGHT COLUMN: ORDER SUMMARY SIDEBAR
             ======================================================== */}
          <div className="hidden lg:block lg:col-span-5 space-y-6 lg:sticky lg:top-24">
            <div className="bg-white rounded-3xl p-6 border border-emerald-soft shadow-soft space-y-4">
              <h3 className="font-serif font-bold text-base text-ink pb-3 border-b border-emerald-soft">
                Order Items ({items.length})
              </h3>

              <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
                {items.map((it) => (
                  <div key={it.id} className="flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img src={it.image} alt="" className="w-12 h-12 object-contain rounded-xl border border-emerald-soft shrink-0" />
                      <div className="min-w-0">
                        <p className="font-bold text-ink truncate">{it.title}</p>
                        <p className="text-[11px] text-muted">{it.variantName} (Qty: {it.quantity})</p>
                      </div>
                    </div>
                    <span className="font-bold text-emerald-deep shrink-0">₹{it.price * it.quantity}</span>
                  </div>
                ))}
              </div>

              <div className="pt-3 border-t border-emerald-soft">
                <CouponField />
              </div>

              {/* Breakdown */}
              <div className="space-y-2 text-xs text-muted pt-3 border-t border-emerald-soft">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="font-bold text-ink">₹{subtotal}</span>
                </div>
                {savings > 0 && (
                  <div className="flex justify-between text-success font-semibold">
                    <span>Savings & Discounts</span>
                    <span>-₹{savings}</span>
                  </div>
                )}
                {coupon && (
                  <div className="flex justify-between text-success font-semibold">
                    <span>Coupon ({coupon.code})</span>
                    <span>-₹{couponDiscount}</span>
                  </div>
                )}
                {prepaidDiscount > 0 && (
                  <div className="flex justify-between text-success font-semibold">
                    <span>Prepaid Discount</span>
                    <span>-₹{prepaidDiscount}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Shipping</span>
                  <span>{shippingFee === 0 ? <strong className="text-success">FREE</strong> : `₹${shippingFee}`}</span>
                </div>
                {codCharge > 0 && (
                  <div className="flex justify-between">
                    <span>COD Charge</span>
                    <span className="font-semibold text-ink">+₹{codCharge}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-bold text-ink pt-2 border-t border-emerald-soft">
                  <span>Total Amount</span>
                  <span className="text-xl font-extrabold text-emerald-deep">₹{finalTotal}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Checkout;
