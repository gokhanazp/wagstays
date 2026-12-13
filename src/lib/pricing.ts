import { SERVICE_FEE_BPS, WAGPOINTS_DISCOUNT_CENTS } from "./constants";

export type Fees = {
  /** WagStays service fee charged to the pet parent: basis points of the sitter's subtotal (1000 = 10%). */
  serviceFeeBps: number;
  wagPointsDiscountCents: number;
};

/** Used only when no live settings are passed (tests, seed). Pages should pass getFees(). */
export const DEFAULT_FEES: Fees = {
  serviceFeeBps: SERVICE_FEE_BPS,
  wagPointsDiscountCents: WAGPOINTS_DISCOUNT_CENTS,
};

export type PriceBreakdown = {
  subtotalCents: number;
  /** Legacy WagShield fee: always 0 for new bookings (past bookings keep their stored amount). */
  protectionFeeCents: number;
  serviceFeeCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
};

/** The service fee on a subtotal, rounded to the cent. */
export const serviceFeeFor = (subtotalCents: number, serviceFeeBps: number) => Math.round((subtotalCents * serviceFeeBps) / 10_000);

/** "10%" / fr "10 %" — the live service fee percentage for copy. */
export function serviceFeePercent(serviceFeeBps: number, locale = "en") {
  return new Intl.NumberFormat(locale === "fr" ? "fr-CA" : "en-CA", { style: "percent", maximumFractionDigits: 2 }).format(serviceFeeBps / 10_000);
}

/**
 * Shared by the profile booking widget, the checkout page and the booking server action. Pass the
 * quote's `subtotalCents` (src/lib/quote.ts — base + add-on rates); `unitPriceCents × quantity` is the
 * plain fallback used when there is no quote.
 */
export function priceBooking(opts: {
  unitPriceCents?: number;
  quantity?: number;
  /** base + extras from quoteBooking(); overrides unitPriceCents × quantity */
  subtotalCents?: number;
  taxRateBps: number;
  applyWagPoints?: boolean;
  wagPointsBalanceCents?: number;
  fees?: Fees;
}): PriceBreakdown {
  const fees = opts.fees ?? DEFAULT_FEES;
  const subtotalCents = opts.subtotalCents ?? (opts.unitPriceCents ?? 0) * (opts.quantity ?? 1);
  const serviceFeeCents = serviceFeeFor(subtotalCents, fees.serviceFeeBps);
  const discountCents = opts.applyWagPoints
    ? Math.min(fees.wagPointsDiscountCents, opts.wagPointsBalanceCents ?? fees.wagPointsDiscountCents)
    : 0;
  return withDiscount({ subtotalCents, protectionFeeCents: 0, serviceFeeCents }, discountCents, opts.taxRateBps);
}

/**
 * Re-prices stored amounts with a WagPoints discount (used at payment time): the subtotal and fees stay as
 * they were when the request was made; only the discount, tax and total change.
 */
export function withDiscount(
  b: { subtotalCents: number; protectionFeeCents: number; serviceFeeCents: number },
  discountCents: number,
  taxRateBps: number,
): PriceBreakdown {
  const before = b.subtotalCents + b.protectionFeeCents + b.serviceFeeCents;
  const discount = Math.max(0, Math.min(discountCents, before));
  const taxable = before - discount;
  const taxCents = Math.round((taxable * taxRateBps) / 10_000);
  return {
    subtotalCents: b.subtotalCents,
    protectionFeeCents: b.protectionFeeCents,
    serviceFeeCents: b.serviceFeeCents,
    discountCents: discount,
    taxCents,
    totalCents: taxable + taxCents,
  };
}
