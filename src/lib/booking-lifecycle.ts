import "server-only";
import { changePoints } from "./wagpoints";
import { emit } from "./events";
import { db } from "./db";
import type { Prisma } from "@prisma/client";
import { PAYMENT_LAPSED_REASON, PAYMENT_WINDOW_MS, type BookingStatus } from "./constants";

/** SYSTEM = automatic changes (an accepted request lapsing unpaid). */
export type Actor = "OWNER" | "SITTER" | "ADMIN" | "SYSTEM";

// Request-first flow: PENDING (request) → ACCEPTED (sitter said yes, awaiting payment) → CONFIRMED (paid).
// Who may move a booking from one status to another. Admins may do anything the others can.
// ACCEPTED → CONFIRMED by the OWNER only happens through the payment action (payForBooking).
const RULES: Record<string, { to: BookingStatus; by: Actor[] }[]> = {
  PENDING: [
    { to: "ACCEPTED", by: ["SITTER", "ADMIN"] },
    { to: "DECLINED", by: ["SITTER", "ADMIN"] },
    { to: "CANCELLED", by: ["OWNER", "ADMIN"] },
  ],
  ACCEPTED: [
    { to: "CONFIRMED", by: ["OWNER", "ADMIN"] },
    { to: "CANCELLED", by: ["OWNER", "SITTER", "ADMIN", "SYSTEM"] },
  ],
  CONFIRMED: [
    { to: "COMPLETED", by: ["SITTER", "ADMIN"] },
    { to: "CANCELLED", by: ["OWNER", "SITTER", "ADMIN"] },
  ],
};

export function allowedTransitions(from: string, actor: Actor): BookingStatus[] {
  return (RULES[from] ?? []).filter((r) => r.by.includes(actor)).map((r) => r.to);
}

/**
 * Applies a status change with timestamps and refunds any WagPoints used when the booking
 * is declined or cancelled. Callers must already have checked that `actor` is allowed to act on
 * this booking (owner of it / its sitter / an admin). Returns an error string instead of throwing.
 */
export async function transitionBooking(opts: {
  bookingId: string;
  to: BookingStatus;
  actor: Actor;
  reason?: string | null;
  sitterNote?: string | null;
  /** extra columns written with the status change (the payment action: card, prices, paidAt) */
  data?: Prisma.BookingUpdateInput;
  /** runs inside the transaction after the update (the payment action spends WagPoints here) */
  inTx?: (tx: Prisma.TransactionClient) => Promise<void>;
  /** don't emit the domain event (callers that emit one event for a whole series) */
  silent?: boolean;
}): Promise<{ ok: true } | { error: string }> {
  const booking = await db.booking.findUnique({ where: { id: opts.bookingId } });
  if (!booking) return { error: "Booking not found." };
  if (!allowedTransitions(booking.status, opts.actor).includes(opts.to)) {
    return { error: `A ${booking.status.toLowerCase()} booking can't be changed to ${opts.to.toLowerCase()}.` };
  }
  const now = new Date();
  const refund = (opts.to === "CANCELLED" || opts.to === "DECLINED") && booking.discountCents > 0;
  await db.$transaction(async (tx) => {
    await tx.booking.update({
      where: { id: booking.id, status: booking.status }, // optimistic concurrency guard
      data: {
        ...opts.data,
        status: opts.to,
        ...(opts.to === "ACCEPTED" && { acceptedAt: now, paymentDueAt: paymentDeadline(now, booking.startAt) }),
        ...(opts.to === "CONFIRMED" && { confirmedAt: now, paidAt: now, paymentDueAt: null }),
        ...(opts.to === "COMPLETED" && { completedAt: now }),
        ...(opts.to === "CANCELLED" && { cancelledAt: now, cancelledBy: opts.actor, cancelReason: opts.reason ?? null }),
        ...(opts.to === "DECLINED" && { cancelReason: opts.reason ?? null }),
        ...(opts.sitterNote !== undefined && { sitterNote: opts.sitterNote }),
      },
    });
    if (opts.inTx) await opts.inTx(tx);
    if (refund) {
      await changePoints(tx, { userId: booking.ownerId, amountCents: booking.discountCents, reason: "BOOKING_REFUND", bookingId: booking.id });
    }
    // Sitter stats: completed bookings counter
    if (opts.to === "COMPLETED") {
      await tx.sitterProfile.update({ where: { id: booking.sitterId }, data: { completedBookings: { increment: 1 } } });
    }
  });
  if (!opts.silent) emit({ type: `booking.${opts.to.toLowerCase()}` as "booking.confirmed", bookingId: booking.id, actor: opts.actor });
  return { ok: true };
}

/** When an accepted request must be paid: 24 hours after acceptance, or the booking start if that's sooner. */
export function paymentDeadline(acceptedAt: Date, startAt: Date) {
  return new Date(Math.min(acceptedAt.getTime() + PAYMENT_WINDOW_MS, startAt.getTime()));
}

/**
 * Cancels ACCEPTED bookings whose payment window has passed ("Payment not completed"). Run lazily wherever
 * bookings are read (owner / sitter booking pages, before a new request is checked against the calendar)
 * and by the daily cron. Returns the ids that lapsed. Never throws.
 */
export async function lapseUnpaidBookings(where: Prisma.BookingWhereInput = {}, now = new Date()): Promise<string[]> {
  try {
    const due = await db.booking.findMany({
      where: { ...where, status: "ACCEPTED", paymentDueAt: { lte: now } },
      select: { id: true },
      take: 200,
    });
    const lapsed: string[] = [];
    for (const b of due) {
      const res = await transitionBooking({ bookingId: b.id, to: "CANCELLED", actor: "SYSTEM", reason: PAYMENT_LAPSED_REASON }).catch(() => null);
      if (res && "ok" in res) lapsed.push(b.id);
    }
    return lapsed;
  } catch (e) {
    console.error("[bookings] lapse check failed:", e);
    return [];
  }
}

/** Recomputes rating + reviewCount from imported stats plus visible review rows (create / hide / delete). */
export async function refreshSitterRating(sitterId: string) {
  const sitter = await db.sitterProfile.findUnique({ where: { id: sitterId }, select: { importedReviewCount: true, importedRating: true } });
  if (!sitter) return;
  const agg = await db.review.aggregate({ where: { sitterId, hidden: false }, _sum: { rating: true }, _count: true });
  const total = sitter.importedReviewCount + agg._count;
  const sum = sitter.importedRating * sitter.importedReviewCount + (agg._sum.rating ?? 0);
  await db.sitterProfile.update({
    where: { id: sitterId },
    data: { reviewCount: total, rating: total ? Math.round((sum / total) * 100) / 100 : 0 },
  });
}
