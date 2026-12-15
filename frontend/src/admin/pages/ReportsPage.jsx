import React, { useEffect, useMemo } from 'react';
import { Download, TrendingUp, IndianRupee, Truck, Percent, RefreshCw } from 'lucide-react';
import { useAdminStore } from '../store/adminStore';
import { downloadCSV, csvDate } from '../lib/csv';

const DAY_MS = 86400000;

const parseDateMs = (val) => {
  if (!val) return null;
  const ms = new Date(val).getTime();
  return Number.isFinite(ms) ? ms : null;
};

export const ReportsPage = () => {
  const { addToast, orders, ordersLoaded, loadOrders, products, loadProducts } = useAdminStore();

  useEffect(() => {
    if (!ordersLoaded) loadOrders();
    if (!products.length) loadProducts();
  }, [ordersLoaded, loadOrders, products.length, loadProducts]);

  const analytics = useMemo(() => {
    const activeOrders = orders.filter((o) => o.status !== 'Cancelled' && o.status !== 'RTO/Returned');
    const gmv = activeOrders.reduce((sum, o) => sum + Number(o.pricing?.total || 0), 0);
    const totalGst = activeOrders.reduce((sum, o) => {
      const total = Number(o.pricing?.total || 0);
      const tax = o.pricing?.tax != null ? Number(o.pricing.tax) : Math.round((total * 18) / 118);
      return sum + tax;
    }, 0);
    const taxableTurnover = Math.max(0, Math.round(gmv - totalGst));

    const now = Date.now();
    const last30Gmv = activeOrders
      .filter((o) => {
        const ms = parseDateMs(o.createdAt);
        return ms && now - ms <= 30 * DAY_MS;
      })
      .reduce((sum, o) => sum + Number(o.pricing?.total || 0), 0);
    const prev30Gmv = activeOrders
      .filter((o) => {
        const ms = parseDateMs(o.createdAt);
        return ms && now - ms > 30 * DAY_MS && now - ms <= 60 * DAY_MS;
      })
      .reduce((sum, o) => sum + Number(o.pricing?.total || 0), 0);

    let gmvSub = `${activeOrders.length} active order(s)`;
    if (prev30Gmv > 0) {
      const pct = ((last30Gmv - prev30Gmv) / prev30Gmv) * 100;
      gmvSub = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}% vs prev 30 days`;
    }

    // Fulfillment time from createdAt -> deliveredAt (only orders with valid timestamps)
    const deliveredWithDates = orders
      .map((o) => {
        const start = parseDateMs(o.createdAt);
        const end = parseDateMs(o.fulfillment?.deliveredAt);
        if (o.status !== 'Delivered' || !start || !end || end < start) return null;
        return (end - start) / DAY_MS;
      })
      .filter((d) => d !== null);

    const avgDays = deliveredWithDates.length
      ? deliveredWithDates.reduce((s, d) => s + d, 0) / deliveredWithDates.length
      : null;
    const onTimeCount = deliveredWithDates.filter((d) => d <= 4).length;
    const onTimePct = deliveredWithDates.length
      ? Math.round((onTimeCount / deliveredWithDates.length) * 100)
      : null;

    // Courier dispatch & RTO stats
    const dispatchedOrders = orders.filter(
      (o) =>
        Boolean(o.fulfillment?.awb) ||
        Boolean(o.fulfillment?.courier) ||
        ['Shipped', 'Out for delivery', 'Delivered', 'RTO/Returned'].includes(o.status)
    );
    const rtoCount = orders.filter((o) => o.status === 'RTO/Returned').length;
    const rtoRate = dispatchedOrders.length ? (rtoCount / dispatchedOrders.length) * 100 : 0;

    // Group by courier partner
    const courierMap = new Map();
    dispatchedOrders.forEach((o) => {
      const partner = (o.fulfillment?.courier || (o.fulfillment?.awb ? 'Selloship' : 'Manual / Other')).trim();
      if (!courierMap.has(partner)) {
        courierMap.set(partner, { partner, orders: 0, rto: 0, deliveryDays: [] });
      }
      const entry = courierMap.get(partner);
      entry.orders += 1;
      if (o.status === 'RTO/Returned') entry.rto += 1;
      const start = parseDateMs(o.createdAt);
      const end = parseDateMs(o.fulfillment?.deliveredAt);
      if (o.status === 'Delivered' && start && end && end >= start) {
        entry.deliveryDays.push((end - start) / DAY_MS);
      }
    });

    const couriers = Array.from(courierMap.values())
      .map((c) => {
        const avg = c.deliveryDays.length
          ? c.deliveryDays.reduce((s, d) => s + d, 0) / c.deliveryDays.length
          : null;
        const rtoPct = c.orders ? ((c.rto / c.orders) * 100).toFixed(1) : '0.0';
        return {
          partner: c.partner,
          orders: c.orders,
          avgDays: avg,
          rto: `${rtoPct}%`,
          rtoNum: c.orders ? c.rto / c.orders : 0
        };
      })
      .sort((a, b) => b.orders - a.orders);

    const fastestCourier = couriers
      .filter((c) => c.avgDays !== null)
      .sort((a, b) => a.avgDays - b.avgDays)[0]?.partner;

    const couriersWithStatus = couriers.map((c) => ({
      ...c,
      status:
        c.partner === fastestCourier
          ? 'Fastest'
          : c.rtoNum === 0
            ? 'Reliable'
            : c.rtoNum <= 0.05
              ? 'Within SLA'
              : 'High RTO'
    }));

    // Product / HSN GST breakdown from live order items
    const productById = new Map(products.map((p) => [p.id, p]));
    const productByTitle = new Map(products.map((p) => [(p.title || '').toLowerCase(), p]));
    const hsnMap = new Map();

    activeOrders.forEach((o) => {
      (o.items || []).forEach((item) => {
        if (item.isFreeGift) return;
        const gross = Number(item.price || 0) * Number(item.quantity || 1);
        if (gross <= 0) return;
        const prod =
          (item.productId && productById.get(item.productId)) ||
          productByTitle.get((item.title || '').toLowerCase());
        const hsn = prod?.hsn || prod?.hsnCode;
        const label = hsn ? `HSN ${hsn} (${item.title})` : item.title || 'Product Sale';
        if (!hsnMap.has(label)) {
          hsnMap.set(label, { label, gross: 0, units: 0 });
        }
        const entry = hsnMap.get(label);
        entry.gross += gross;
        entry.units += Number(item.quantity || 1);
      });
    });

    const hsnBreakdown = Array.from(hsnMap.values())
      .map((row) => {
        const taxable = Math.round((row.gross * 100) / 118);
        const gst = Math.round(row.gross - taxable);
        return { ...row, taxable, gst };
      })
      .sort((a, b) => b.gross - a.gross);

    return {
      gmv: Math.round(gmv),
      gmvSub,
      totalGst: Math.round(totalGst),
      taxableTurnover,
      avgDays,
      deliveredCount: deliveredWithDates.length,
      onTimePct,
      rtoRate,
      rtoCount,
      dispatchedCount: dispatchedOrders.length,
      couriers: couriersWithStatus,
      hsnBreakdown
    };
  }, [orders, products]);

  // Sales ledger: one row per order with its full price breakdown
  const handleDownloadReport = () => {
    if (!orders.length) {
      addToast({ type: 'info', title: 'Nothing to Export', message: 'There are no orders yet.' });
      return;
    }
    downloadCSV(
      'kapee-sales-ledger',
      [
        { header: 'Order Number', value: (o) => o.orderNumber },
        { header: 'Order Date', value: (o) => csvDate(o.createdAt) },
        { header: 'Status', value: (o) => o.status },
        { header: 'Customer', value: (o) => o.customer?.name },
        { header: 'City', value: (o) => o.shippingAddress?.city },
        { header: 'State', value: (o) => o.shippingAddress?.state },
        { header: 'Payment Method', value: (o) => o.payment?.method },
        { header: 'Subtotal', value: (o) => o.pricing?.subtotal },
        { header: 'Coupon Discount', value: (o) => o.pricing?.couponDiscount },
        { header: 'Tier Discount', value: (o) => o.pricing?.tierDiscount },
        { header: 'Prepaid Discount', value: (o) => o.pricing?.prepaidDiscount },
        { header: 'Shipping Fee', value: (o) => o.pricing?.shippingFee },
        { header: 'COD Charge', value: (o) => o.pricing?.codCharge },
        { header: 'Tax', value: (o) => o.pricing?.tax },
        { header: 'Total', value: (o) => o.pricing?.total }
      ],
      orders
    );
    addToast({ type: 'success', title: 'Report Downloaded', message: `Exported ${orders.length} order(s) to CSV.` });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-serif font-bold text-ink dark:text-stone-100">
            Analytics & Executive Reports
          </h1>
          <p className="text-xs sm:text-sm text-muted dark:text-stone-400 mt-1">
            Live sales trends, courier dispatch performance, RTO rates, and GST tax liability from {orders.length} order(s).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => loadOrders()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border bg-white dark:bg-stone-900 text-ink dark:text-stone-200 hover:bg-stone-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          <button
            onClick={handleDownloadReport}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-deep text-white hover:bg-emerald-800 shadow-sm"
          >
            <Download className="w-4 h-4" />
            <span>Download Sales Ledger (CSV)</span>
          </button>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            title: 'Gross Merchandise Value (GMV)',
            val: `₹${analytics.gmv.toLocaleString('en-IN')}`,
            sub: analytics.gmvSub,
            icon: IndianRupee
          },
          {
            title: 'Total GST Collected (18%)',
            val: `₹${analytics.totalGst.toLocaleString('en-IN')}`,
            sub: `Taxable turnover: ₹${analytics.taxableTurnover.toLocaleString('en-IN')}`,
            icon: Percent
          },
          {
            title: 'Average Fulfillment Time',
            val: analytics.avgDays !== null ? `${analytics.avgDays.toFixed(1)} Days` : '—',
            sub:
              analytics.deliveredCount > 0
                ? `${analytics.deliveredCount} delivered • ${analytics.onTimePct}% within 4 days`
                : 'No delivered orders yet',
            icon: Truck
          },
          {
            title: 'Courier RTO Return Rate',
            val: `${analytics.rtoRate.toFixed(1)}%`,
            sub:
              analytics.dispatchedCount > 0
                ? `${analytics.rtoCount} RTO out of ${analytics.dispatchedCount} dispatched`
                : 'No dispatched orders yet',
            icon: TrendingUp
          }
        ].map((item, idx) => {
          const Icon = item.icon;
          return (
            <div key={idx} className="bg-white dark:bg-stone-900 rounded-2xl p-5 border shadow-2xs space-y-2">
              <div className="flex items-center justify-between text-xs text-stone-400">
                <span>{item.title}</span>
                <Icon className="w-4 h-4 text-emerald-deep dark:text-emerald-400" />
              </div>
              <h3 className="text-2xl font-serif font-bold text-ink dark:text-stone-100">{item.val}</h3>
              <p className="text-[11px] text-emerald-600 font-semibold">{item.sub}</p>
            </div>
          );
        })}
      </div>

      {/* Courier Performance & RTO Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-stone-900 rounded-2xl border p-6 space-y-4">
          <h3 className="font-serif font-bold text-base text-ink dark:text-stone-100">
            Courier Partner SLA & Delivery Speeds
          </h3>
          <div className="space-y-3 text-xs">
            {analytics.couriers.length === 0 ? (
              <p className="text-stone-400 py-4 text-center">
                No courier dispatches yet. Book a shipment from Orders to see live SLA metrics.
              </p>
            ) : (
              analytics.couriers.map((c, i) => (
                <div key={i} className="p-3.5 bg-stone-50 dark:bg-stone-800/40 rounded-xl border flex items-center justify-between">
                  <div>
                    <p className="font-bold text-stone-800 dark:text-stone-200">{c.partner}</p>
                    <p className="text-[11px] text-stone-400">
                      {c.orders} dispatch{c.orders === 1 ? '' : 'es'} •{' '}
                      {c.avgDays !== null ? `Avg ${c.avgDays.toFixed(1)} days` : 'Pending delivery'}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="font-bold text-emerald-deep dark:text-emerald-400">{c.status}</span>
                    <p className="text-[10px] text-stone-400">RTO: {c.rto}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* GST Tax Breakdown */}
        <div className="bg-white dark:bg-stone-900 rounded-2xl border p-6 space-y-4">
          <h3 className="font-serif font-bold text-base text-ink dark:text-stone-100">
            GST Summary & Product / HSN Breakdown
          </h3>
          <div className="space-y-3 text-xs">
            {analytics.hsnBreakdown.length === 0 ? (
              <p className="text-stone-400 py-4 text-center">
                No active sales recorded yet.
              </p>
            ) : (
              analytics.hsnBreakdown.map((row, idx) => (
                <div key={idx} className="p-3.5 bg-stone-50 dark:bg-stone-800/40 rounded-xl border flex justify-between gap-3">
                  <div>
                    <p className="font-bold text-stone-800 dark:text-stone-200">{row.label}</p>
                    <p className="text-[11px] text-stone-400">
                      {row.units} unit{row.units === 1 ? '' : 's'} • Taxable turnover: ₹{row.taxable.toLocaleString('en-IN')}
                    </p>
                  </div>
                  <span className="font-bold text-ink dark:text-stone-100 whitespace-nowrap">
                    18% GST (₹{row.gst.toLocaleString('en-IN')})
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
