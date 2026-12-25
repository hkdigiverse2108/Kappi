import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Truck,
  CreditCard,
  Copy,
  Sparkles,
  Eye,
  EyeOff,
  Save,
  RefreshCw,
  Zap,
  Banknote
} from 'lucide-react';
import { useAdminStore } from '../store/adminStore';
import { StatusBadge } from '../components/common/StatusBadge';
import { CustomSelect } from '../components/common/CustomSelect';
import { triggerKapeeCelebration } from '../components/common/Confetti';
import { PaymentAdjustmentRow, MiniSwitch } from '../components/common/PaymentAdjustments';
import { fetchAdminPaymentSettings, testRazorpayConnection } from '../../api/paymentSettingsApi';
import { fetchSelloshipLogs, checkShippingCharges } from '../../api/deliverySettingsApi';
import { istDateTime } from '../../utils/istTime';

// Checkout payment options; older saved settings get the COD charge / prepaid discount switched off
const DEFAULT_PAYMENT_OPTIONS = {
  codEnabled: true,
  razorpayEnabled: false,
  codCharge: { enabled: false, type: 'amount', value: 0 },
  prepaidDiscount: { enabled: false, type: 'percent', value: 0 }
};
const withPaymentDefaults = (settings) => ({
  ...DEFAULT_PAYMENT_OPTIONS,
  ...settings,
  codCharge: { ...DEFAULT_PAYMENT_OPTIONS.codCharge, ...settings?.codCharge },
  prepaidDiscount: { ...DEFAULT_PAYMENT_OPTIONS.prepaidDiscount, ...settings?.prepaidDiscount }
});

const cardClass =
  'bg-white dark:bg-stone-900 rounded-2xl border border-stone-200/80 dark:border-stone-800 p-5 sm:p-6 space-y-5 shadow-2xs';
const inputClass =
  'w-full px-3.5 py-2.5 bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-lg text-xs text-ink dark:text-stone-100 focus:outline-none focus:border-emerald-500';

const Field = ({ label, children }) => (
  <div className="space-y-1.5">
    <label className="block font-semibold text-stone-700 dark:text-stone-300">{label}</label>
    {children}
  </div>
);

// Live / test mode picker shown in the provider header
const ModeSwitch = ({ value, options, onChange }) => (
  <div className="inline-flex p-0.5 rounded-lg bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-xs">
    {options.map((o, i) => (
      <button
        key={o.value}
        type="button"
        onClick={() => onChange(o.value)}
        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md font-bold transition-colors ${
          value === o.value
            ? `bg-white dark:bg-stone-900 shadow-sm ${i === 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`
            : 'text-stone-500 hover:text-stone-700 dark:hover:text-stone-300'
        }`}
      >
        <span className={`w-1.5 h-1.5 rounded-full ${value === o.value ? (i === 0 ? 'bg-emerald-500' : 'bg-amber-500') : 'bg-stone-300 dark:bg-stone-600'}`} />
        {o.label}
      </button>
    ))}
  </div>
);

// API key / token input with copy (and show/hide for secrets)
const KeyField = ({ value, onChange, placeholder, secret, shown, onToggleShown, onCopy }) => (
  <div className="relative">
    <input
      type={secret && !shown ? 'password' : 'text'}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={`${inputClass} font-mono ${secret ? 'pr-16' : 'pr-9'}`}
    />
    <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center">
      {secret && (
        <button
          type="button"
          onClick={onToggleShown}
          className="p-1 text-stone-400 hover:text-stone-600 dark:hover:text-stone-200 rounded-md"
          title={shown ? 'Hide' : 'Show'}
        >
          {shown ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
        </button>
      )}
      <button type="button" onClick={onCopy} className="p-1 text-stone-400 hover:text-emerald-deep rounded-md" title="Copy">
        <Copy className="w-3.5 h-3.5" />
      </button>
    </div>
  </div>
);

// Provider name, connection status and Test Connection button
const ProviderHeader = ({ icon: Icon, tone, title, hint, status, testing, onTest, testIcon: TestIcon, mode }) => (
  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
    <div className="flex items-center gap-3">
      <div
        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
          tone === 'blue'
            ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
            : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
        }`}
      >
        <Icon className="w-5 h-5" />
      </div>
      <div>
        <div className="flex items-center gap-2">
          <h3 className="font-bold text-sm text-stone-900 dark:text-stone-100">{title}</h3>
          <StatusBadge status={status} />
        </div>
        <p className="text-[11px] text-stone-400 mt-0.5">{hint}</p>
      </div>
    </div>
    <div className="flex items-center gap-2 flex-wrap">
      {mode}
      <button
        type="button"
        onClick={onTest}
        disabled={testing}
        className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-200 hover:border-emerald-500 hover:text-emerald-deep text-xs font-semibold transition-colors"
      >
        {testing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <TestIcon className="w-3.5 h-3.5" />}
        <span>Test Connection</span>
      </button>
    </div>
  </div>
);

export const DeliveryPaymentsPage = () => {
  const {
    deliverySettings,
    loadDeliverySettings,
    saveDeliverySettings,
    testDeliveryConnection,
    razorpayConfig,
    updateRazorpayConfig,
    paymentSettings,
    loadPaymentSettings,
    savePaymentSettings,
    addToast
  } = useAdminStore();

  const [activeTab, setActiveTab] = useState('selloship'); // 'selloship' | 'razorpay'

  const [selloshipForm, setSelloshipForm] = useState({
    enabled: false,
    mode: 'Sandbox',
    status: 'Not Connected',
    baseUrl: 'https://selloship.in/api/lock_actvs/channels',
    username: '',
    password: '',
    serviceType: 'Air',
    isLabelPdf: true,
    autoCreateWaybill: false,
    defaultCourierId: '',
    defaultCourierName: '',
    defaultWeightGrams: 500,
    defaultLengthCm: 15,
    defaultBreadthCm: 15,
    defaultHeightCm: 10,
    pickupAddressId: '',
    pickupAddress: { name: 'Kapee Enterprise', email: '', phone: '', address1: '', address2: '', city: '', state: '', pincode: '', country: 'India' },
    returnAddressId: '',
    returnSameAsPickup: true,
    returnAddress: { name: 'Kapee Enterprise', email: '', phone: '', address1: '', address2: '', city: '', state: '', pincode: '', country: 'India' }
  });

  useEffect(() => {
    loadDeliverySettings();
  }, [loadDeliverySettings]);

  useEffect(() => {
    if (deliverySettings) {
      setSelloshipForm((prev) => ({
        ...prev,
        ...deliverySettings,
        pickupAddress: { ...prev.pickupAddress, ...(deliverySettings.pickupAddress || {}) },
        returnAddress: { ...prev.returnAddress, ...(deliverySettings.returnAddress || {}) }
      }));
    }
  }, [deliverySettings]);

  // Razorpay local form state (loaded from backend /api/payment-settings/admin)
  const [razorpayForm, setRazorpayForm] = useState({
    status: razorpayConfig?.status || 'Not Connected',
    mode: razorpayConfig?.mode || 'Test',
    keyId: '',
    keySecret: ''
  });

  // Which payment options the checkout shows (saved in the backend)
  const [paymentOptions, setPaymentOptions] = useState(withPaymentDefaults(paymentSettings));
  useEffect(() => {
    loadPaymentSettings();
    fetchAdminPaymentSettings()
      .then((data) => {
        setPaymentOptions(withPaymentDefaults(data));
        setRazorpayForm({
          status: data.razorpayStatus || 'Not Connected',
          mode: data.razorpayMode || 'Test',
          keyId: data.razorpayKeyId || '',
          keySecret: data.razorpayKeySecret || ''
        });
      })
      .catch(() => {});
  }, [loadPaymentSettings]);
  useEffect(() => {
    if (paymentSettings) setPaymentOptions(withPaymentDefaults(paymentSettings));
  }, [paymentSettings]);

  // Password / Secret visibility toggles
  const [showSelloshipPassword, setShowSelloshipPassword] = useState(false);
  const [showRazorpaySecret, setShowRazorpaySecret] = useState(false);

  // Testing connection & saving spinners
  const [testingSelloship, setTestingSelloship] = useState(false);
  const [savingSelloship, setSavingSelloship] = useState(false);
  const [testingRazorpay, setTestingRazorpay] = useState(false);

  // Selloship API Logs (last 15 days)
  const [selloshipLogs, setSelloshipLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logStatusFilter, setLogStatusFilter] = useState('');
  const [logOrderSearch, setLogOrderSearch] = useState('');
  const [expandedLogId, setExpandedLogId] = useState(null);

  // Shipping Rate Checker state
  const [rateForm, setRateForm] = useState({
    fromZipcode: '395004',
    toZipcode: '',
    shipmentWeightKg: '0.5',
    paymentType: '0',
    codValue: '500'
  });
  const [checkingRate, setCheckingRate] = useState(false);
  const [rateResult, setRateResult] = useState(null);
  const [rateError, setRateError] = useState('');

  useEffect(() => {
    const pin = selloshipForm.pickupAddress?.pincode;
    if (pin && /^\d{6}$/.test(pin)) {
      setRateForm((prev) => ({ ...prev, fromZipcode: pin }));
    }
  }, [selloshipForm.pickupAddress?.pincode]);

  const handleCheckShippingRate = async (e) => {
    if (e?.preventDefault) e.preventDefault();
    if (!/^\d{6}$/.test(rateForm.fromZipcode.trim()) || !/^\d{6}$/.test(rateForm.toZipcode.trim())) {
      setRateError('Please enter valid 6-digit From and To pincodes.');
      return;
    }
    setCheckingRate(true);
    setRateError('');
    setRateResult(null);
    try {
      const res = await checkShippingCharges({
        fromZipcode: rateForm.fromZipcode.trim(),
        toZipcode: rateForm.toZipcode.trim(),
        shipmentWeightKg: Number(rateForm.shipmentWeightKg) || 0.5,
        paymentType: rateForm.paymentType,
        codValue: Number(rateForm.codValue) || 0
      });
      setRateResult(res);
      loadSelloshipLogs();
    } catch (err) {
      setRateError(err.message || 'Could not fetch shipping charges from Selloship.');
      loadSelloshipLogs();
    } finally {
      setCheckingRate(false);
    }
  };

  const loadSelloshipLogs = async (statusVal = logStatusFilter, orderVal = logOrderSearch) => {
    setLogsLoading(true);
    try {
      const rows = await fetchSelloshipLogs({
        status: statusVal || undefined,
        orderNumber: orderVal.trim() || undefined,
        limit: 200
      });
      setSelloshipLogs(rows || []);
    } catch {
      // ignore initial load error
    } finally {
      setLogsLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'selloship') {
      loadSelloshipLogs();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const webhookEndpoint =
    typeof window !== 'undefined' && !['localhost', '127.0.0.1'].includes(window.location.hostname)
      ? `${window.location.origin}/api/webhooks/selloship/order-status`
      : 'https://kapeeenterprise.com/api/webhooks/selloship/order-status';

  // Copy helper
  const handleCopy = (text, label) => {
    navigator.clipboard.writeText(text || '');
    addToast({
      type: 'info',
      title: 'Copied',
      message: `${label} copied to clipboard.`
    });
  };

  // Save Selloship Settings
  const handleSaveSelloship = async (e) => {
    if (e) e.preventDefault();
    setSavingSelloship(true);
    try {
      const payload = {
        ...selloshipForm,
        defaultWeightGrams: Number(selloshipForm.defaultWeightGrams) || 500,
        defaultLengthCm: Number(selloshipForm.defaultLengthCm) || 15,
        defaultBreadthCm: Number(selloshipForm.defaultBreadthCm) || 15,
        defaultHeightCm: Number(selloshipForm.defaultHeightCm) || 10
      };
      const saved = await saveDeliverySettings(payload);
      setSelloshipForm((prev) => ({ ...prev, ...saved }));
      triggerKapeeCelebration();
      addToast({
        type: 'success',
        title: 'Selloship Settings Saved',
        message: 'Delivery partner credentials and warehouse address saved.'
      });
    } catch {
      // store shows toast
    } finally {
      setSavingSelloship(false);
    }
  };

  // Test Selloship API (/authToken)
  const handleTestSelloship = async () => {
    setTestingSelloship(true);
    try {
      await saveDeliverySettings({
        ...selloshipForm,
        defaultWeightGrams: Number(selloshipForm.defaultWeightGrams) || 500,
        defaultLengthCm: Number(selloshipForm.defaultLengthCm) || 15,
        defaultBreadthCm: Number(selloshipForm.defaultBreadthCm) || 15,
        defaultHeightCm: Number(selloshipForm.defaultHeightCm) || 10
      });
      const res = await testDeliveryConnection();
      triggerKapeeCelebration();
      addToast({
        type: 'success',
        title: 'Selloship Connected',
        message: res.message || 'Successfully authenticated with Selloship 2.0.'
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Connection Failed',
        message: err.message
      });
    } finally {
      setTestingSelloship(false);
    }
  };

  // Test Razorpay API
  const handleTestRazorpay = async () => {
    setTestingRazorpay(true);
    try {
      const rules = Object.fromEntries(
        ['codCharge', 'prepaidDiscount'].map((key) => [key, { ...paymentOptions[key], value: Number(paymentOptions[key].value) || 0 }])
      );
      await savePaymentSettings({
        ...paymentOptions,
        ...rules,
        razorpayMode: razorpayForm.mode,
        razorpayKeyId: razorpayForm.keyId,
        razorpayKeySecret: razorpayForm.keySecret
      });
      const res = await testRazorpayConnection();
      setRazorpayForm((prev) => ({ ...prev, status: res.status || 'Active' }));
      triggerKapeeCelebration();
      addToast({
        type: 'success',
        title: 'Razorpay Verified',
        message: res.message || 'Key ID and Key Secret successfully authenticated.'
      });
    } catch (err) {
      setRazorpayForm((prev) => ({ ...prev, status: 'Error' }));
      addToast({
        type: 'error',
        title: 'Razorpay Verification Failed',
        message: err.message
      });
    } finally {
      setTestingRazorpay(false);
    }
  };

  // Save Razorpay Form
  const handleSaveRazorpay = async (e) => {
    e.preventDefault();
    if (!paymentOptions.codEnabled && !paymentOptions.razorpayEnabled) {
      addToast({
        type: 'error',
        title: 'Select a Payment Option',
        message: 'Keep at least one payment option on for checkout.'
      });
      return;
    }
    const rules = Object.fromEntries(
      ['codCharge', 'prepaidDiscount'].map((key) => [key, { ...paymentOptions[key], value: Number(paymentOptions[key].value) || 0 }])
    );
    if (Object.values(rules).some((r) => r.type === 'percent' && r.value > 100)) {
      addToast({ type: 'error', title: 'Check the Percentage', message: 'A percentage cannot be more than 100.' });
      return;
    }
    if (Object.values(rules).some((r) => r.enabled && !r.value)) {
      addToast({ type: 'error', title: 'Value missing', message: 'Enter the percentage or amount for the COD charge / prepaid discount that is on.' });
      return;
    }
    updateRazorpayConfig(razorpayForm);
    try {
      await savePaymentSettings({
        ...paymentOptions,
        ...rules,
        razorpayMode: razorpayForm.mode,
        razorpayKeyId: razorpayForm.keyId,
        razorpayKeySecret: razorpayForm.keySecret
      });
    } catch {
      return; // the store already showed the error
    }
    triggerKapeeCelebration();
    addToast({
      type: 'success',
      title: 'Payment Settings Saved',
      message: 'Checkout payment options and Razorpay credentials saved successfully.'
    });
  };

  return (
    <div className="space-y-6 w-full">
      {/* Header with Top-Right Save Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-serif font-bold text-ink dark:text-stone-100">
            Delivery & Payments
          </h1>
          <p className="text-xs sm:text-sm text-muted dark:text-stone-400 mt-1">
            Selloship 2.0 shipping integration and Razorpay checkout configuration.
          </p>
        </div>

        <button
          type="button"
          disabled={activeTab === 'selloship' && savingSelloship}
          onClick={activeTab === 'selloship' ? handleSaveSelloship : handleSaveRazorpay}
          className="flex items-center gap-1.5 px-6 py-2.5 rounded-xl bg-emerald-deep hover:bg-emerald-800 text-white text-xs font-bold shadow-md transition-all active:scale-95 shrink-0 disabled:opacity-60"
        >
          <Save className="w-4 h-4" />
          <span>{activeTab === 'selloship' ? (savingSelloship ? 'Saving...' : 'Save Selloship Settings') : 'Save Razorpay Settings'}</span>
        </button>
      </div>

      {/* Provider Selector Tabs */}
      <div className="flex border-b border-stone-200 dark:border-stone-800 gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('selloship')}
          className={`pb-3 px-5 text-sm font-semibold flex items-center gap-2 relative transition-colors ${
            activeTab === 'selloship'
              ? 'text-emerald-deep dark:text-emerald-400 font-bold'
              : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-300'
          }`}
        >
          <Truck className="w-4 h-4" />
          <span>Delivery Partner (Selloship)</span>
          {activeTab === 'selloship' && (
            <motion.div
              layoutId="providerTabPill"
              className="absolute bottom-0 left-0 right-0 h-0.5 bg-emerald-deep dark:bg-emerald-400"
            />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('razorpay')}
          className={`pb-3 px-5 text-sm font-semibold flex items-center gap-2 relative transition-colors ${
            activeTab === 'razorpay'
              ? 'text-emerald-deep dark:text-emerald-400 font-bold'
              : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-300'
          }`}
        >
          <CreditCard className="w-4 h-4" />
          <span>Payment Gateway</span>
          {activeTab === 'razorpay' && (
            <motion.div
              layoutId="providerTabPill"
              className="absolute bottom-0 left-0 right-0 h-0.5 bg-emerald-deep dark:bg-emerald-400"
            />
          )}
        </button>
      </div>

      {/* TAB 1: SELLOSHIP 2.0 LOGISTICS */}
      {activeTab === 'selloship' && (
        <form onSubmit={handleSaveSelloship} className="space-y-5 w-full">
          <div className={cardClass}>
            <ProviderHeader
              icon={Truck}
              tone="emerald"
              title="Selloship 2.0"
              hint="Waybill generation, live tracking sync, manifest & reverse pickup"
              status={selloshipForm.status || 'Not Connected'}
              testing={testingSelloship}
              onTest={handleTestSelloship}
              mode={
                <ModeSwitch
                  value={selloshipForm.mode}
                  options={[{ value: 'Live', label: 'Live' }, { value: 'Sandbox', label: 'Sandbox' }]}
                  onChange={(mode) => setSelloshipForm({ ...selloshipForm, mode })}
                />
              }
              testIcon={Sparkles}
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="flex items-center justify-between p-3.5 rounded-xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200/80 dark:border-stone-700 text-xs">
                <div>
                  <p className="font-bold text-stone-800 dark:text-stone-200">Enable Selloship Shipping</p>
                  <p className="text-[11px] text-stone-400 mt-0.5">
                    Allow booking AWBs, syncing status, and generating manifests from Orders.
                  </p>
                </div>
                <MiniSwitch
                  checked={!!selloshipForm.enabled}
                  onChange={(enabled) => setSelloshipForm({ ...selloshipForm, enabled })}
                  label="Enable Selloship Shipping"
                />
              </div>

              <div className="flex items-center justify-between p-3.5 rounded-xl bg-stone-50 dark:bg-stone-800/60 border border-stone-200/80 dark:border-stone-700 text-xs">
                <div>
                  <p className="font-bold text-stone-800 dark:text-stone-200">Auto-Book Waybill on New Orders</p>
                  <p className="text-[11px] text-stone-400 mt-0.5">
                    Automatically send new orders to Selloship (requires Pickup Address below).
                  </p>
                </div>
                <MiniSwitch
                  checked={!!selloshipForm.autoCreateWaybill}
                  onChange={(autoCreateWaybill) => setSelloshipForm({ ...selloshipForm, autoCreateWaybill })}
                  label="Auto-Book Waybill on New Orders"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-2 border-t border-stone-100 dark:border-stone-800">
              <Field label="API Base URL *">
                <input
                  type="text"
                  value={selloshipForm.baseUrl}
                  onChange={(e) => setSelloshipForm({ ...selloshipForm, baseUrl: e.target.value })}
                  placeholder="https://selloship.in/api/lock_actvs/channels"
                  className={`${inputClass} font-mono`}
                />
              </Field>
              <Field label="Default Service Type">
                <div className="flex gap-2">
                  {['Air', 'Surface'].map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setSelloshipForm({ ...selloshipForm, serviceType: st })}
                      className={`flex-1 py-2.5 rounded-lg border text-xs font-semibold transition-colors ${
                        selloshipForm.serviceType === st
                          ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-deep dark:text-emerald-300'
                          : 'border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-stone-600 dark:text-stone-300'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </Field>
              <Field label="Selloship Username *">
                <input
                  type="text"
                  value={selloshipForm.username}
                  onChange={(e) => setSelloshipForm({ ...selloshipForm, username: e.target.value })}
                  placeholder="Enter Selloship API username"
                  className={inputClass}
                />
              </Field>
              <Field label="Selloship Password *">
                <KeyField
                  value={selloshipForm.password}
                  onChange={(password) => setSelloshipForm({ ...selloshipForm, password })}
                  placeholder="Enter Selloship API password"
                  secret
                  shown={showSelloshipPassword}
                  onToggleShown={() => setShowSelloshipPassword(!showSelloshipPassword)}
                  onCopy={() => handleCopy(selloshipForm.password, 'Selloship Password')}
                />
              </Field>
            </div>

            {selloshipForm.lastError && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                Last connection error: {selloshipForm.lastError}
              </p>
            )}
          </div>

          {/* Default Package Dimensions & Courier Preference */}
          <div className={cardClass}>
            <div>
              <h3 className="font-bold text-sm text-stone-900 dark:text-stone-100">Default Shipment Package</h3>
              <p className="text-[11px] text-stone-400 mt-0.5">
                Used automatically when booking a waybill from Orders (can be overridden per order).
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
              <Field label="Weight (grams)">
                <input
                  type="number"
                  min={1}
                  value={selloshipForm.defaultWeightGrams}
                  onChange={(e) => setSelloshipForm({ ...selloshipForm, defaultWeightGrams: e.target.value })}
                  className={inputClass}
                />
              </Field>
              <Field label="Length (cm)">
                <input
                  type="number"
                  min={1}
                  value={selloshipForm.defaultLengthCm}
                  onChange={(e) => setSelloshipForm({ ...selloshipForm, defaultLengthCm: e.target.value })}
                  className={inputClass}
                />
              </Field>
              <Field label="Breadth (cm)">
                <input
                  type="number"
                  min={1}
                  value={selloshipForm.defaultBreadthCm}
                  onChange={(e) => setSelloshipForm({ ...selloshipForm, defaultBreadthCm: e.target.value })}
                  className={inputClass}
                />
              </Field>
              <Field label="Height (cm)">
                <input
                  type="number"
                  min={1}
                  value={selloshipForm.defaultHeightCm}
                  onChange={(e) => setSelloshipForm({ ...selloshipForm, defaultHeightCm: e.target.value })}
                  className={inputClass}
                />
              </Field>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <Field label="Preferred Courier Name (optional)">
                <input
                  type="text"
                  value={selloshipForm.defaultCourierName}
                  onChange={(e) => setSelloshipForm({ ...selloshipForm, defaultCourierName: e.target.value })}
                  placeholder="Leave blank for auto-allocation"
                  className={inputClass}
                />
              </Field>
              <Field label="Preferred Courier ID (optional)">
                <input
                  type="text"
                  value={selloshipForm.defaultCourierId}
                  onChange={(e) => setSelloshipForm({ ...selloshipForm, defaultCourierId: e.target.value })}
                  placeholder="Leave blank for auto-allocation"
                  className={inputClass}
                />
              </Field>
            </div>
          </div>

          {/* Pickup & Return Warehouse Address */}
          <div className={cardClass}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-sm text-stone-900 dark:text-stone-100">Warehouse Pickup & Return Address</h3>
                <p className="text-[11px] text-stone-400 mt-0.5">
                  Required by Selloship when generating waybills and reverse pickups.
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-stone-600 dark:text-stone-300 cursor-pointer">
                <MiniSwitch
                  checked={!!selloshipForm.returnSameAsPickup}
                  onChange={(v) => setSelloshipForm({ ...selloshipForm, returnSameAsPickup: v })}
                  label="Return address same as pickup"
                />
                <span>Return same as pickup</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <Field label="Contact / Warehouse Name *">
                <input
                  type="text"
                  value={selloshipForm.pickupAddress.name}
                  onChange={(e) =>
                    setSelloshipForm({
                      ...selloshipForm,
                      pickupAddress: { ...selloshipForm.pickupAddress, name: e.target.value }
                    })
                  }
                  placeholder="Kapee Enterprise"
                  className={inputClass}
                />
              </Field>
              <Field label="Phone *">
                <input
                  type="text"
                  value={selloshipForm.pickupAddress.phone}
                  onChange={(e) =>
                    setSelloshipForm({
                      ...selloshipForm,
                      pickupAddress: { ...selloshipForm.pickupAddress, phone: e.target.value }
                    })
                  }
                  placeholder="9876543210"
                  className={inputClass}
                />
              </Field>
              <Field label="Email">
                <input
                  type="email"
                  value={selloshipForm.pickupAddress.email}
                  onChange={(e) =>
                    setSelloshipForm({
                      ...selloshipForm,
                      pickupAddress: { ...selloshipForm.pickupAddress, email: e.target.value }
                    })
                  }
                  placeholder="dispatch@kapee.in"
                  className={inputClass}
                />
              </Field>
              <Field label="Address Line 1 *">
                <input
                  type="text"
                  value={selloshipForm.pickupAddress.address1}
                  onChange={(e) =>
                    setSelloshipForm({
                      ...selloshipForm,
                      pickupAddress: { ...selloshipForm.pickupAddress, address1: e.target.value }
                    })
                  }
                  placeholder="Plot No, Industrial Estate / Street"
                  className={inputClass}
                />
              </Field>
              <Field label="Address Line 2">
                <input
                  type="text"
                  value={selloshipForm.pickupAddress.address2}
                  onChange={(e) =>
                    setSelloshipForm({
                      ...selloshipForm,
                      pickupAddress: { ...selloshipForm.pickupAddress, address2: e.target.value }
                    })
                  }
                  placeholder="Landmark / Area"
                  className={inputClass}
                />
              </Field>
              <Field label="Pincode *">
                <input
                  type="text"
                  value={selloshipForm.pickupAddress.pincode}
                  onChange={(e) =>
                    setSelloshipForm({
                      ...selloshipForm,
                      pickupAddress: { ...selloshipForm.pickupAddress, pincode: e.target.value }
                    })
                  }
                  placeholder="395009"
                  className={inputClass}
                />
              </Field>
              <Field label="City *">
                <input
                  type="text"
                  value={selloshipForm.pickupAddress.city}
                  onChange={(e) =>
                    setSelloshipForm({
                      ...selloshipForm,
                      pickupAddress: { ...selloshipForm.pickupAddress, city: e.target.value }
                    })
                  }
                  placeholder="Surat"
                  className={inputClass}
                />
              </Field>
              <Field label="State *">
                <input
                  type="text"
                  value={selloshipForm.pickupAddress.state}
                  onChange={(e) =>
                    setSelloshipForm({
                      ...selloshipForm,
                      pickupAddress: { ...selloshipForm.pickupAddress, state: e.target.value }
                    })
                  }
                  placeholder="Gujarat"
                  className={inputClass}
                />
              </Field>
              <Field label="Pickup Address ID (optional)">
                <input
                  type="text"
                  value={selloshipForm.pickupAddressId}
                  onChange={(e) => setSelloshipForm({ ...selloshipForm, pickupAddressId: e.target.value })}
                  placeholder="Optional Selloship ID"
                  className={inputClass}
                />
              </Field>
            </div>
          </div>

          {/* Shipping Rate Checker (Selloship /shipping_charges) */}
          <div className={cardClass}>
            <div>
              <h3 className="font-bold text-sm text-stone-900 dark:text-stone-100">
                Shipping Rate Checker (Pincode to Pincode)
              </h3>
              <p className="text-[11px] text-stone-400 mt-0.5">
                Check exact Selloship delivery charges for any destination pincode before shipping.
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 items-end">
              <Field label="From Pincode *">
                <input
                  type="text"
                  maxLength={6}
                  value={rateForm.fromZipcode}
                  onChange={(e) => setRateForm({ ...rateForm, fromZipcode: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                  placeholder="395004"
                  className={inputClass}
                />
              </Field>
              <Field label="To Pincode *">
                <input
                  type="text"
                  maxLength={6}
                  value={rateForm.toZipcode}
                  onChange={(e) => setRateForm({ ...rateForm, toZipcode: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                  placeholder="141001"
                  className={inputClass}
                />
              </Field>
              <Field label="Weight (kg)">
                <input
                  type="number"
                  step="0.05"
                  min="0.05"
                  value={rateForm.shipmentWeightKg}
                  onChange={(e) => setRateForm({ ...rateForm, shipmentWeightKg: e.target.value })}
                  className={inputClass}
                />
              </Field>
              <Field label="Payment Type">
                <CustomSelect
                  value={rateForm.paymentType}
                  onChange={(e) => setRateForm({ ...rateForm, paymentType: e.target.value })}
                  options={[
                    { value: '0', label: 'COD (0)' },
                    { value: '1', label: 'Prepaid (1)' }
                  ]}
                />
              </Field>
              <Field label="COD / Order Value (₹)">
                <input
                  type="number"
                  min="0"
                  value={rateForm.codValue}
                  onChange={(e) => setRateForm({ ...rateForm, codValue: e.target.value })}
                  className={inputClass}
                />
              </Field>
              <button
                type="button"
                onClick={handleCheckShippingRate}
                disabled={checkingRate}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-deep hover:bg-emerald-800 text-white shadow-sm disabled:opacity-60 h-[38px]"
              >
                {checkingRate ? 'Checking...' : 'Check Charges'}
              </button>
            </div>

            {rateError && (
              <p className="text-xs text-rose-600 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-xl px-3 py-2">
                {rateError}
              </p>
            )}

            {rateResult && (
              <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs space-y-2">
                {(() => {
                  const rawList = Array.isArray(rateResult)
                    ? rateResult
                    : Array.isArray(rateResult.data)
                      ? rateResult.data
                      : Array.isArray(rateResult.rates)
                        ? rateResult.rates
                        : Array.isArray(rateResult.couriers)
                          ? rateResult.couriers
                          : null;
                  const rateAmount = (c) => Number(c.total_charges ?? c.shipping_charges ?? c.rate ?? c.charge ?? c.freight_charge ?? Infinity);
                  const list = rawList ? [...rawList].sort((a, b) => rateAmount(a) - rateAmount(b)) : null;
                  if (list && list.length > 0) {
                    return (
                      <div className="space-y-2">
                        {rateResult.zone_id && (
                          <p className="text-[11px] font-bold text-emerald-deep dark:text-emerald-400">
                            Zone {rateResult.zone_id} • {list.length} Courier Option(s)
                          </p>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                          {list.map((c, idx) => (
                            <div key={idx} className="p-3 rounded-xl bg-white dark:bg-stone-900 border border-emerald-200/80 dark:border-emerald-800 flex items-center justify-between gap-2">
                              <div>
                                <p className="font-bold text-stone-900 dark:text-stone-100">
                                  {c.courierName || c.courier_name || c.name || `Courier #${idx + 1}`}
                                </p>
                                {(c.cod_charge > 0 || c.etd || c.estimated_delivery_days) && (
                                  <p className="text-[11px] text-stone-400">
                                    {c.cod_charge > 0 ? `+ ₹${c.cod_charge} COD charge` : ''}
                                    {c.etd || c.estimated_delivery_days ? ` • ETA ${c.etd || c.estimated_delivery_days}` : ''}
                                  </p>
                                )}
                              </div>
                              <span className="font-extrabold text-sm text-emerald-deep dark:text-emerald-400 whitespace-nowrap">
                                ₹{c.total_charges ?? c.shipping_charges ?? c.rate ?? c.charge ?? c.freight_charge ?? JSON.stringify(c)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div className="space-y-1.5">
                      <p className="font-bold text-emerald-deep dark:text-emerald-400">Selloship Rate Response:</p>
                      <pre className="text-[11px] font-mono bg-white dark:bg-stone-900 p-2.5 rounded-lg border overflow-x-auto">
                        {JSON.stringify(rateResult, null, 2)}
                      </pre>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>

          {/* Outgoing Webhook URL */}
          <div className={cardClass}>
            <div>
              <h3 className="font-bold text-sm text-stone-900 dark:text-stone-100">Order Status Webhook</h3>
              <p className="text-[11px] text-stone-400 mt-0.5">
                Share this public HTTPS endpoint with Selloship so order statuses (In Transit, Delivered, RTO) update automatically.
              </p>
            </div>
            <div className="text-xs">
              <KeyField
                value={webhookEndpoint}
                onChange={() => {}}
                placeholder=""
                onCopy={() => handleCopy(webhookEndpoint, 'Selloship Webhook URL')}
              />
            </div>
          </div>

          {/* Selloship API Logs (Last 15 Days) */}
          <div className={cardClass}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-sm text-stone-900 dark:text-stone-100">Selloship API Logs (Last 15 Days)</h3>
                <p className="text-[11px] text-stone-400 mt-0.5">
                  Every waybill booking, tracking sync, manifest, cancel, test connection and webhook response is kept for 15 days.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <input
                  type="text"
                  value={logOrderSearch}
                  onChange={(e) => setLogOrderSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      loadSelloshipLogs(logStatusFilter, e.target.value);
                    }
                  }}
                  placeholder="Order # (e.g. KAP-274678)"
                  className="px-3 py-1.5 bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-lg text-xs w-44 focus:outline-none focus:border-emerald-500"
                />
                <select
                  value={logStatusFilter}
                  onChange={(e) => {
                    const val = e.target.value;
                    setLogStatusFilter(val);
                    loadSelloshipLogs(val, logOrderSearch);
                  }}
                  className="px-2.5 py-1.5 bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-lg text-xs focus:outline-none focus:border-emerald-500"
                >
                  <option value="">All Statuses</option>
                  <option value="SUCCESS">SUCCESS</option>
                  <option value="FAILED">FAILED</option>
                  <option value="ERROR">ERROR</option>
                </select>
                <button
                  type="button"
                  onClick={() => loadSelloshipLogs(logStatusFilter, logOrderSearch)}
                  disabled={logsLoading}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-200 hover:border-emerald-500 text-xs font-semibold"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${logsLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {selloshipLogs.length === 0 ? (
              <p className="text-xs text-stone-400 py-4 text-center">
                {logsLoading ? 'Loading Selloship logs...' : 'No Selloship API logs recorded in the last 15 days yet.'}
              </p>
            ) : (
              <div className="overflow-x-auto border border-stone-200 dark:border-stone-800 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-stone-50 dark:bg-stone-800/70 text-[10px] uppercase text-stone-500 font-bold border-b border-stone-200 dark:border-stone-800">
                    <tr>
                      <th className="px-3 py-2.5">Time (IST)</th>
                      <th className="px-3 py-2.5">Order / AWB</th>
                      <th className="px-3 py-2.5">Action</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5">Error / Message</th>
                      <th className="px-3 py-2.5 text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                    {selloshipLogs.map((log) => {
                      const isExpanded = expandedLogId === log.id;
                      const badgeClass =
                        log.status === 'SUCCESS'
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300';
                      return (
                        <React.Fragment key={log.id}>
                          <tr className="hover:bg-stone-50/60 dark:hover:bg-stone-800/40">
                            <td className="px-3 py-2.5 whitespace-nowrap text-stone-500">
                              {istDateTime(log.createdAt)}
                              {log.durationMs ? <span className="block text-[10px] text-stone-400">{log.durationMs} ms</span> : null}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap font-mono">
                              <span className="font-semibold text-stone-800 dark:text-stone-200">{log.orderNumber || '—'}</span>
                              {log.awb && <span className="block text-[10px] text-stone-400">{log.awb}</span>}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <span className="font-semibold text-stone-700 dark:text-stone-200">{log.action}</span>
                              <span className="block text-[10px] font-mono text-stone-400">
                                {log.method} {log.endpoint}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${badgeClass}`}>
                                {log.status}{log.httpStatus ? ` (${log.httpStatus})` : ''}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 max-w-xs truncate text-stone-600 dark:text-stone-300" title={log.errorMessage || ''}>
                              {log.errorMessage || 'OK'}
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                                className="text-[11px] font-semibold text-emerald-deep dark:text-emerald-400 hover:underline"
                              >
                                {isExpanded ? 'Hide' : 'View'}
                              </button>
                            </td>
                          </tr>
                          {isExpanded && (() => {
                            const baseClean = (selloshipForm.baseUrl || 'https://selloship.in/api/lock_actvs/channels').replace(/\/$/, '');
                            const resolvedUrl =
                              log.fullUrl && String(log.fullUrl).startsWith('http')
                                ? log.fullUrl
                                : `${baseClean}${log.endpoint || ''}`;
                            const fallbackCurl = [
                              `curl --location --request ${log.method || 'POST'} '${resolvedUrl}'`,
                              ...Object.entries(log.requestHeaders || { 'Content-Type': 'application/json' }).map(
                                ([k, v]) => `--header '${k}: ${v}'`
                              ),
                              ...(log.requestPayload != null
                                ? [`--data-raw '${JSON.stringify(log.requestPayload, null, 2).replace(/'/g, "'\"'\"'")}'`]
                                : [])
                            ].join(' \\\n');
                            const resolvedCurl = log.curlCommand || fallbackCurl;
                            return (
                            <tr className="bg-stone-50/80 dark:bg-stone-900/80">
                              <td colSpan={6} className="p-3.5 space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                  <div className="min-w-0">
                                    <span className="font-bold text-stone-500 uppercase text-[10px] mr-2">API URL:</span>
                                    <span className="font-mono text-stone-800 dark:text-stone-200 break-all">
                                      {log.method} {resolvedUrl}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(resolvedCurl, 'cURL command')}
                                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-stone-700 dark:text-stone-200 hover:border-emerald-500 font-semibold text-[11px] shrink-0"
                                  >
                                    <Copy className="w-3 h-3" />
                                    <span>Copy cURL</span>
                                  </button>
                                </div>

                                <div>
                                  <p className="font-bold text-stone-500 uppercase text-[10px] mb-1">cURL Command</p>
                                  <pre className="p-2.5 rounded-lg bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-800 overflow-x-auto max-h-44 font-mono text-[10px] whitespace-pre-wrap break-all">
                                    {resolvedCurl}
                                  </pre>
                                </div>

                                {(Object.keys(log.requestHeaders || {}).length > 0 || Object.keys(log.queryParams || {}).length > 0) && (
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                                    <div>
                                      <p className="font-bold text-stone-500 uppercase text-[10px] mb-1">Headers</p>
                                      <pre className="p-2.5 rounded-lg bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-800 overflow-x-auto max-h-32 font-mono text-[10px]">
                                        {JSON.stringify(log.requestHeaders || {}, null, 2)}
                                      </pre>
                                    </div>
                                    <div>
                                      <p className="font-bold text-stone-500 uppercase text-[10px] mb-1">Query Params</p>
                                      <pre className="p-2.5 rounded-lg bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-800 overflow-x-auto max-h-32 font-mono text-[10px]">
                                        {JSON.stringify(log.queryParams || {}, null, 2)}
                                      </pre>
                                    </div>
                                  </div>
                                )}

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                                  <div>
                                    <p className="font-bold text-stone-500 uppercase text-[10px] mb-1">Request Body</p>
                                    <pre className="p-2.5 rounded-lg bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-800 overflow-x-auto max-h-48 font-mono text-[10px]">
                                      {JSON.stringify(log.requestPayload ?? null, null, 2)}
                                    </pre>
                                  </div>
                                  <div>
                                    <p className="font-bold text-stone-500 uppercase text-[10px] mb-1">Selloship Response</p>
                                    <pre className="p-2.5 rounded-lg bg-white dark:bg-stone-950 border border-stone-200 dark:border-stone-800 overflow-x-auto max-h-48 font-mono text-[10px]">
                                      {typeof log.responseBody === 'string'
                                        ? log.responseBody
                                        : JSON.stringify(log.responseBody ?? (log.errorMessage || null), null, 2)}
                                    </pre>
                                  </div>
                                </div>
                              </td>
                            </tr>
                            );
                          })()}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </form>
      )}

      {/* TAB 2: RAZORPAY PAYMENTS */}
      {activeTab === 'razorpay' && (
        <form onSubmit={handleSaveRazorpay} className="space-y-5 w-full">
          {/* Checkout Payment Options: what customers can choose at checkout, each with its COD charge / prepaid discount */}
          <div className={cardClass}>
            <div>
              <h3 className="font-bold text-sm text-stone-900 dark:text-stone-100">Checkout Payment Options</h3>
              <p className="text-[11px] text-stone-400 mt-0.5">
                Only the options switched on are shown at checkout. COD charge and prepaid discount appear as their own lines in the order total.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              {[
                {
                  key: 'codEnabled',
                  icon: Banknote,
                  title: 'Cash on Delivery (COD)',
                  hint: 'Customer pays cash/UPI to the courier',
                  rule: 'codCharge',
                  ruleTitle: 'COD Extra Charge'
                },
                {
                  key: 'razorpayEnabled',
                  icon: CreditCard,
                  title: 'Razorpay (Online Payment)',
                  hint: 'UPI, Cards & Net Banking',
                  rule: 'prepaidDiscount',
                  ruleTitle: 'Prepaid Discount'
                }
              ].map(({ key, icon: Icon, title, hint, rule, ruleTitle }) => {
                const on = !!paymentOptions[key];
                return (
                  <div
                    key={key}
                    className={`rounded-xl border transition-colors ${
                      on
                        ? 'border-emerald-600 bg-emerald-50/60 dark:bg-emerald-950/30'
                        : 'border-stone-200/70 dark:border-stone-800 bg-stone-50 dark:bg-stone-800/40'
                    }`}
                  >
                    <div className="p-4 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                            on ? 'bg-emerald-deep text-white' : 'bg-white dark:bg-stone-900 text-stone-400 border border-stone-200 dark:border-stone-700'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="font-bold text-stone-800 dark:text-stone-200">{title}</p>
                          <p className="text-[11px] text-stone-400 truncate">{hint}</p>
                        </div>
                      </div>
                      <MiniSwitch checked={on} onChange={(v) => setPaymentOptions({ ...paymentOptions, [key]: v })} label={title} />
                    </div>
                    <div className="px-4 pb-4 pt-3 border-t border-stone-200/70 dark:border-stone-800">
                      <PaymentAdjustmentRow
                        title={ruleTitle}
                        rule={paymentOptions[rule]}
                        disabled={!on}
                        onChange={(next) => setPaymentOptions({ ...paymentOptions, [rule]: next })}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {!paymentOptions.codEnabled && !paymentOptions.razorpayEnabled && (
              <p className="text-[11px] font-semibold text-red-600">
                Keep at least one payment option on, otherwise customers cannot place orders.
              </p>
            )}
          </div>

          {/* Razorpay API credentials */}
          <div className={cardClass}>
            <ProviderHeader
              icon={CreditCard}
              tone="blue"
              title="Razorpay API Credentials"
              hint="UPI (Google Pay, PhonePe, Paytm), Cards & Net Banking"
              status={razorpayForm.status}
              testing={testingRazorpay}
              onTest={handleTestRazorpay}
              mode={
                <ModeSwitch
                  value={razorpayForm.mode}
                  options={[{ value: 'Live', label: 'Live' }, { value: 'Test', label: 'Test' }]}
                  onChange={(mode) => setRazorpayForm({ ...razorpayForm, mode })}
                />
              }
              testIcon={Zap}
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-5 border-t border-stone-100 dark:border-stone-800">
              <Field label="Key ID *">
                <KeyField
                  value={razorpayForm.keyId}
                  onChange={(keyId) => setRazorpayForm({ ...razorpayForm, keyId })}
                  placeholder="e.g. rzp_live_8F9a21Bbc42"
                  onCopy={() => handleCopy(razorpayForm.keyId, 'Key ID')}
                />
              </Field>
              <Field label="Key Secret *">
                <KeyField
                  value={razorpayForm.keySecret}
                  onChange={(keySecret) => setRazorpayForm({ ...razorpayForm, keySecret })}
                  placeholder="e.g. sec_live_9941a87b003c21"
                  secret
                  shown={showRazorpaySecret}
                  onToggleShown={() => setShowRazorpaySecret(!showRazorpaySecret)}
                  onCopy={() => handleCopy(razorpayForm.keySecret, 'Key Secret')}
                />
              </Field>
            </div>
          </div>
        </form>
      )}
    </div>
  );
};
