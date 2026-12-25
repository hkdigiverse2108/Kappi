import React, { useState } from 'react';
import { Tag } from 'lucide-react';
import { useCartStore } from '../../store/useCartStore';
import { couponMinOrder, couponProductIds, describeCoupon } from '../../utils/coupons';

// Coupon box shown in the cart drawer and on the checkout page (used after Buy Now too)
export const CouponField = () => {
  const {
    coupon,
    couponError,
    availableCoupons,
    applyCoupon,
    removeCoupon,
    getCouponDiscount,
    getSubtotal,
    getCouponEligibleSubtotal
  } = useCartStore();
  const [inputCoupon, setInputCoupon] = useState('');

  const subtotal = getSubtotal();
  // Show only active coupons that apply to at least one product currently in the cart
  const matchingCoupons = (availableCoupons || []).filter((c) => {
    const ids = couponProductIds(c);
    return ids.length === 0 || getCouponEligibleSubtotal(c) > 0;
  });

  const handleApplyCoupon = (e) => {
    e.preventDefault();
    if (inputCoupon.trim()) {
      const ok = applyCoupon(inputCoupon);
      if (ok) setInputCoupon('');
    }
  };

  return (
    <div className="space-y-2">
      {coupon ? (
        <div className="flex items-center justify-between p-2.5 rounded-xl bg-emerald-soft border border-emerald/30 text-xs">
          <div className="flex items-center gap-2">
            <Tag className="w-4 h-4 text-emerald" />
            <div>
              <span className="font-bold text-emerald-deep">{coupon.code}</span>
              <span className="text-muted ml-1.5">applied (-₹{getCouponDiscount()})</span>
            </div>
          </div>
          <button
            type="button"
            onClick={removeCoupon}
            className="text-error font-semibold text-xs hover:underline"
          >
            Remove
          </button>
        </div>
      ) : (
        <>
          <form onSubmit={handleApplyCoupon} className="flex gap-2">
            <input
              type="text"
              value={inputCoupon}
              onChange={(e) => setInputCoupon(e.target.value)}
              placeholder="Enter coupon (e.g. KAPEE10)"
              className="flex-1 min-w-0 text-xs px-3 py-2 rounded-xl border border-emerald-soft focus:outline-none focus:border-emerald uppercase"
            />
            <button
              type="submit"
              className="px-4 py-2 bg-emerald-deep text-white text-xs font-bold rounded-xl hover:bg-emerald transition-colors"
            >
              Apply
            </button>
          </form>

          {matchingCoupons.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <p className="text-[11px] font-bold text-muted uppercase tracking-wider">
                Available Coupons ({matchingCoupons.length})
              </p>
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                {matchingCoupons.map((c) => {
                  const min = couponMinOrder(c);
                  const eligible = subtotal >= min;
                  const { title } = describeCoupon(c);
                  return (
                    <div
                      key={c.id || c.code}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-ivory/70 border border-dashed border-emerald/35 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <Tag className="w-3.5 h-3.5 text-emerald shrink-0" />
                          <span className="font-extrabold text-emerald-deep tracking-wide">{c.code}</span>
                        </div>
                        <p className="text-[11px] text-muted truncate mt-0.5">
                          {title}
                          {c.maxDiscount ? ` • Max ₹${c.maxDiscount}` : ''}
                        </p>
                      </div>
                      {eligible ? (
                        <button
                          type="button"
                          onClick={() => applyCoupon(c.code)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-soft hover:bg-emerald text-emerald-deep hover:text-white font-bold text-[11px] transition-colors shrink-0"
                        >
                          Apply
                        </button>
                      ) : (
                        <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 px-2 py-1 rounded-lg border border-amber-200 shrink-0">
                          Add ₹{Math.ceil(min - subtotal)} more
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
      {couponError && <p className="text-[11px] text-error font-medium">{couponError}</p>}
    </div>
  );
};
