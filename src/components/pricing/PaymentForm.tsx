"use client";

import { useLocale, useTranslations } from "next-intl";
import { useActionState, useMemo, useState } from "react";
import { payForBooking } from "@/app/actions/booking";
import { formatMoney } from "@/lib/format";
import { withDiscount } from "@/lib/pricing";
import { taxName } from "@/lib/price-details";
import { intlLocale } from "@/i18n/routing";

// The "Pay now" step of a request-first booking (after the sitter accepts). Mock payment until Stripe:
// the full card number and CVC stay in the browser — only the brand and last 4 digits are posted.

type Brand = "Visa" | "Mastercard" | "Amex";
const BRANDS: Brand[] = ["Visa", "Mastercard", "Amex"];

function detectBrand(digits: string): Brand | null {
  if (/^4/.test(digits)) return "Visa";
  if (/^3[47]/.test(digits)) return "Amex";
  if (/^(5[1-5]|2(2[2-9]|[3-6]\d|7[01]|720))/.test(digits)) return "Mastercard";
  return null;
}

function formatCard(digits: string, brand: Brand | null) {
  if (brand === "Amex") return [digits.slice(0, 4), digits.slice(4, 10), digits.slice(10, 15)].filter(Boolean).join(" ");
  return digits.replace(/(\d{4})(?=\d)/g, "$1 ");
}

function luhn(digits: string) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

function expiryValid(v: string) {
  const m = /^(\d{2})\/(\d{2})$/.exec(v);
  if (!m) return false;
  const month = Number(m[1]);
  const year = 2000 + Number(m[2]);
  if (month < 1 || month > 12) return false;
  const now = new Date();
  return year > now.getFullYear() || (year === now.getFullYear() && month >= now.getMonth() + 1);
}

export type PayItem = { subtotalCents: number; protectionFeeCents: number; serviceFeeCents: number };

export function PaymentForm({
  bookingId,
  items,
  lines,
  taxRateBps,
  wagPointsCents,
  wagPointsDiscountCents,
  cardholder,
  sitterFirstName,
}: {
  bookingId: string;
  /** every occurrence paid now (one for a single booking); WagPoints come off the first */
  items: PayItem[];
  /** price lines of a single booking, already labelled in the UI language */
  lines: { label: string; amountCents: number }[];
  taxRateBps: number;
  wagPointsCents: number;
  wagPointsDiscountCents: number;
  cardholder: string;
  sitterFirstName: string;
}) {
  const t = useTranslations("booking.checkout");
  const tp = useTranslations("booking.pay");
  const locale = useLocale();
  const [state, formAction, pending] = useActionState(payForBooking.bind(null, bookingId), undefined);
  const canUsePoints = wagPointsCents > 0;
  const [applyPoints, setApplyPoints] = useState(canUsePoints);
  const [cardDigits, setCardDigits] = useState("");
  const [expiry, setExpiry] = useState("");
  const [cvc, setCvc] = useState("");
  const [clientError, setClientError] = useState<string | null>(null);
  const brand = detectBrand(cardDigits);
  const maxLen = brand === "Amex" ? 15 : 16;
  const money = (c: number) => formatMoney(c, { exact: true, locale });

  const pointsOff = Math.min(wagPointsDiscountCents, wagPointsCents);
  // Same math as the server (withDiscount per occurrence, the discount on the first).
  const priced = useMemo(
    () => items.map((it, i) => withDiscount(it, i === 0 && applyPoints && canUsePoints ? pointsOff : 0, taxRateBps)),
    [items, applyPoints, canUsePoints, pointsOff, taxRateBps],
  );
  const sum = (k: keyof (typeof priced)[number]) => priced.reduce((n, p) => n + p[k], 0);
  const total = sum("totalCents");
  const series = items.length > 1;
  const tax = taxName("HST", locale);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    let msg: string | null = null;
    if (!brand) msg = t("errors.cardBrand");
    else if (cardDigits.length !== maxLen || !luhn(cardDigits)) msg = t("errors.cardNumber");
    else if (!expiryValid(expiry)) msg = t("errors.expiry");
    else if (!new RegExp(`^\\d{${brand === "Amex" ? 4 : 3}}$`).test(cvc)) msg = t("errors.cvc", { digits: brand === "Amex" ? 4 : 3 });
    setClientError(msg);
    if (msg) e.preventDefault();
  }
  const error = clientError ?? state?.error;

  return (
    <form action={formAction} className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start" onSubmit={onSubmit}>
      {brand && <input name="cardBrand" type="hidden" value={brand} />}
      <input name="cardLast4" type="hidden" value={cardDigits.slice(-4)} />

      <section className="lg:col-span-7 bg-surface-container-lowest rounded-2xl p-space-lg shadow-sm flex flex-col gap-space-lg min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-space-sm">
          <div className="flex items-center gap-space-sm">
            <div className="w-9 h-9 rounded-full bg-primary-fixed flex items-center justify-center text-primary">
              <span className="material-symbols-outlined text-xl">credit_card</span>
            </div>
            <h2 className="font-title-md text-title-md text-on-surface">{t("payment.title")}</h2>
          </div>
          <div className="flex items-center gap-1.5 bg-primary/10 text-primary px-space-sm py-1 rounded-full font-label-sm text-label-sm font-semibold">
            <span className="material-symbols-outlined text-sm">lock</span>
            {t("payment.ssl")}
          </div>
        </div>

        <div className="bg-secondary-fixed/50 p-space-md rounded-xl flex flex-wrap items-center justify-between gap-space-md">
          <div className="flex items-center gap-space-sm">
            <div className="w-8 h-8 rounded-full bg-secondary text-on-secondary flex items-center justify-center">
              <span className="material-symbols-outlined text-base">savings</span>
            </div>
            <div>
              <span className="font-label-lg text-label-lg text-on-surface block">{t("payment.wallet")}</span>
              <span className="font-body-sm text-body-sm text-on-surface-variant">
                {t.rich("payment.balance", { amount: money(wagPointsCents), b: (c) => <strong className="text-secondary font-bold">{c}</strong> })}
              </span>
            </div>
          </div>
          <label
            className={`flex items-center gap-space-xs bg-surface-container-lowest px-space-md py-space-xs rounded-full shadow-sm transition-all ${
              canUsePoints ? "cursor-pointer hover:bg-surface-container" : "opacity-60 cursor-not-allowed"
            }`}
          >
            <input
              checked={applyPoints && canUsePoints}
              className="accent-primary w-4 h-4 rounded"
              disabled={!canUsePoints}
              id="use-points"
              name="applyWagPoints"
              onChange={(e) => setApplyPoints(e.target.checked)}
              type="checkbox"
            />
            <span className="font-label-md text-label-md text-on-surface font-semibold">
              {t("payment.applyOff", { amount: money(canUsePoints ? pointsOff : wagPointsDiscountCents) })}
            </span>
          </label>
        </div>

        <div className="flex flex-col gap-space-md">
          <div className="flex flex-col gap-space-xs">
            <label className="font-label-md text-label-md text-on-surface font-semibold" htmlFor="card-holder">
              {t("payment.cardholder")}
            </label>
            <input
              autoComplete="cc-name"
              className="w-full h-12 px-space-md rounded-xl bg-surface-container-low font-body-md text-body-md text-on-surface focus:outline-none focus:ring-2 focus:ring-primary shadow-sm"
              defaultValue={cardholder}
              id="card-holder"
              name="cardholderName"
              placeholder={t("payment.fullName")}
              required
              type="text"
            />
          </div>
          <div className="flex flex-col gap-space-xs">
            <label className="font-label-md text-label-md text-on-surface font-semibold flex flex-wrap items-center justify-between gap-x-space-sm gap-y-1" htmlFor="card-number">
              <span>{t("payment.cardNumber")}</span>
              <span className="font-label-sm text-label-sm text-on-surface-variant flex items-center gap-2">
                {BRANDS.map((b) => (
                  <span className={`px-1.5 py-0.5 rounded text-xs font-bold transition-colors ${brand === b ? "bg-primary text-on-primary" : "bg-surface-container"}`} key={b}>
                    {b}
                  </span>
                ))}
              </span>
            </label>
            <div className="relative">
              {/* No `name`: the full number never leaves the browser. */}
              <input
                autoComplete="cc-number"
                className="w-full h-12 pl-space-md pr-12 rounded-xl bg-surface-container-low font-body-md text-body-md text-on-surface focus:outline-none focus:ring-2 focus:ring-primary shadow-sm tracking-wide placeholder:text-outline"
                id="card-number"
                inputMode="numeric"
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, "");
                  setCardDigits(digits.slice(0, detectBrand(digits) === "Amex" ? 15 : 16));
                }}
                placeholder="1234 5678 9012 3456"
                type="text"
                value={formatCard(cardDigits, brand)}
              />
              <span className="material-symbols-outlined absolute right-3.5 top-3 text-primary">credit_card</span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-space-md">
            <div className="flex flex-col gap-space-xs">
              <label className="font-label-md text-label-md text-on-surface font-semibold" htmlFor="card-expiry">
                {t("payment.expiry")}
              </label>
              <input
                autoComplete="cc-exp"
                className="w-full h-12 px-space-md rounded-xl bg-surface-container-low font-body-md text-body-md text-on-surface focus:outline-none focus:ring-2 focus:ring-primary shadow-sm text-center placeholder:text-outline"
                id="card-expiry"
                inputMode="numeric"
                onChange={(e) => {
                  const d = e.target.value.replace(/\D/g, "").slice(0, 4);
                  setExpiry(d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d);
                }}
                placeholder={t("payment.expiryPlaceholder")}
                type="text"
                value={expiry}
              />
            </div>
            <div className="flex flex-col gap-space-xs">
              <label className="font-label-md text-label-md text-on-surface font-semibold flex items-center justify-between" htmlFor="card-cvv">
                <span>{t("payment.cvv")}</span>
                <span className="material-symbols-outlined text-sm text-on-surface-variant cursor-help" title={t("payment.cvvHelp")}>
                  help_outline
                </span>
              </label>
              <input
                autoComplete="cc-csc"
                className="w-full h-12 px-space-md rounded-xl bg-surface-container-low font-body-md text-body-md text-on-surface focus:outline-none focus:ring-2 focus:ring-primary shadow-sm text-center placeholder:text-outline"
                id="card-cvv"
                inputMode="numeric"
                maxLength={4}
                onChange={(e) => setCvc(e.target.value.replace(/\D/g, "").slice(0, 4))}
                placeholder={t("payment.digits", { count: brand === "Amex" ? 4 : 3 })}
                type="password"
                value={cvc}
              />
            </div>
          </div>
        </div>
      </section>

      <section className="lg:col-span-5 lg:sticky top-24 bg-surface-container-lowest rounded-2xl p-space-lg shadow-sm flex flex-col gap-space-sm min-w-0">
        <h2 className="font-title-md text-title-md text-on-surface">{series ? tp("summarySeries", { count: items.length }) : tp("summary")}</h2>
        <div className="flex flex-col gap-space-xs font-body-md text-body-md text-on-surface-variant">
          {series ? (
            <div className="flex justify-between gap-space-sm">
              <span>{tp("sitterPrice", { name: sitterFirstName })}</span>
              <span className="font-semibold text-on-surface">{money(sum("subtotalCents"))}</span>
            </div>
          ) : (
            lines.map((l, i) => (
              <div className="flex justify-between gap-space-sm" data-price-line key={`${l.label}-${i}`}>
                <span className="min-w-0">{l.label}</span>
                <span className="font-semibold text-on-surface whitespace-nowrap">{money(l.amountCents)}</span>
              </div>
            ))
          )}
          {sum("protectionFeeCents") > 0 && (
            <div className="flex justify-between gap-space-sm">
              <span>{t("summary.legacyProtection")}</span>
              <span className="font-semibold text-on-surface">{money(sum("protectionFeeCents"))}</span>
            </div>
          )}
          <div className="flex justify-between gap-space-sm">
            <span>{t("summary.serviceFeeStored")}</span>
            <span className="font-semibold text-on-surface">{money(sum("serviceFeeCents"))}</span>
          </div>
          {sum("discountCents") > 0 && (
            <div className="flex justify-between gap-space-sm text-secondary font-medium">
              <span>{t("summary.discount")}</span>
              <span>-{money(sum("discountCents"))}</span>
            </div>
          )}
          <div className="flex justify-between gap-space-sm">
            <span>{t("summary.tax", { label: tax, pct: (taxRateBps / 100).toLocaleString(intlLocale(locale), { maximumFractionDigits: 3 }) })}</span>
            <span className="font-semibold text-on-surface">{money(sum("taxCents"))}</span>
          </div>
        </div>
        <div className="bg-surface-container p-space-md rounded-xl flex justify-between items-baseline gap-space-sm mt-space-xs">
          <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant font-bold">{t("summary.totalDue")}</span>
          <span className="font-headline-md text-headline-md text-primary font-extrabold" data-testid="pay-total">
            {money(total)}
          </span>
        </div>
        <button
          className="w-full py-4 px-space-lg rounded-full bg-secondary text-on-secondary font-label-lg text-label-lg font-bold shadow-md hover:bg-secondary-container hover:text-on-secondary-container transition-all flex items-center justify-center gap-space-sm disabled:opacity-70 disabled:pointer-events-none"
          disabled={pending}
          id="pay-button"
          type="submit"
        >
          <span className={`material-symbols-outlined text-xl ${pending ? "animate-spin" : ""}`}>{pending ? "progress_activity" : "shield_lock"}</span>
          <span>{pending ? t("summary.processing") : tp("button", { total: money(total) })}</span>
        </button>
        {error && (
          <p className="font-body-sm text-body-sm text-error text-center flex items-center justify-center gap-1" role="alert">
            <span className="material-symbols-outlined text-base">error</span>
            {error}
          </p>
        )}
        <p className="font-label-sm text-label-sm text-center text-on-surface-variant/80">{tp("terms")}</p>
      </section>
    </form>
  );
}
