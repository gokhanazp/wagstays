"use server";

import { randomUUID } from "node:crypto";
import { getLocale, getTranslations } from "next-intl/server";
import { changePoints } from "@/lib/wagpoints";
import { lapseUnpaidBookings, transitionBooking } from "@/lib/booking-lifecycle";
import { openRequestConversation, requestLabel } from "@/lib/booking-chat";
import { emit } from "@/lib/events";
import { revalidatePath } from "@/i18n/revalidate";
import { z } from "zod";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { priceBooking, withDiscount } from "@/lib/pricing";
import { petBlockReason, petNames } from "@/lib/pets";
import { getEnabledPetKinds } from "@/lib/pet-kinds-enabled";
import { publicFirstName } from "@/lib/public-profile";
import { MAX_PETS_LIMIT, quoteBooking } from "@/lib/quote";
import { petCountNote } from "@/app/[locale]/(site)/book/[slug]/_lib";
import { holidaysForDates } from "@/lib/holidays";
import { getFees } from "@/lib/settings";
import { getOwnerReadiness, readinessMessage } from "@/lib/owner-readiness";
import { loadSnapshot } from "@/lib/availability";
import {
  DEFAULT_WEEKS,
  MAX_STAY_DAYS,
  MAX_WEEKS,
  MIN_WEEKS,
  addDays,
  canRecur,
  checkSeries,
  formatDay,
  formatDayLong,
  isIsoDay,
  isStayService,
  parseSlot,
  type BookingRequest,
} from "@/lib/availability-core";
import { redirect } from "next/navigation";
import { localizedPath } from "@/i18n/server";

export type BookingState = { error?: string; conflicts?: string[]; fieldErrors?: Record<string, string[] | undefined> } | undefined;

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : null));

const checkbox = z
  .string()
  .optional()
  .transform((v) => v === "on" || v === "1" || v === "true");

type T = Awaited<ReturnType<typeof getTranslations<"booking.actions">>>;

// Built per request so the messages are in the user's language.
const bookingSchema = (t: T) => z.object({
  serviceId: z.string().min(1, t("chooseService")),
  // every pet in the booking, comma-separated, primary first (the legacy single `petId` is still accepted)
  petIds: z
    .string()
    .optional()
    .transform((v) => [...new Set((v ?? "").split(",").map((x) => x.trim()).filter(Boolean))])
    .pipe(z.array(z.string().max(64)).max(MAX_PETS_LIMIT, t("maxPets", { max: MAX_PETS_LIMIT }))),
  petId: z.string().max(64).optional(),
  date: z.string().refine(isIsoDay, t("validDate")),
  // check-out (boarding) / last day (day care)
  endDate: z
    .string()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || isIsoDay(v), t("validEndDate")),
  // "HH:MM" start / drop-off time (legacy slot keys like "midday" still accepted)
  slot: z.string().refine((v) => parseSlot(v) !== null, t("chooseTime")),
  recurring: checkbox,
  weeks: z.coerce.number().int().min(MIN_WEEKS).max(MAX_WEEKS).optional().catch(undefined),
  meet: checkbox,
  meetingAddress: z.string().trim().min(5, t("address")).max(200),
  leashPreference: optText(120),
  otherAnimalsReaction: optText(120),
  feedingRules: optText(500),
  notes: optText(1000),
  gpsUpdates: checkbox,
  emergencyName: optText(120),
  emergencyPhone: optText(40),
  vetClinic: optText(120),
  vetPhone: optText(120),
  // Request-first: no payment here. The pet parent pays (and can use WagPoints) once the sitter accepts.
});

class BookingConflict extends Error {
  constructor(
    message: string,
    readonly conflicts: string[] = [],
  ) {
    super(message);
  }
}

function conflictMessage(rows: { req: BookingRequest; check: { ok: boolean; error?: string } }[], t: T, locale: string) {
  const bad = rows.filter((r) => !r.check.ok);
  if (rows.length === 1) return { error: bad[0].check.error ?? t("timeUnavailable"), conflicts: [] };
  return {
    error: t("weeklyConflicts", { bad: bad.length, total: rows.length }),
    conflicts: bad.map((r) => `${formatDayLong(r.req.date, locale)}: ${r.check.error}`),
  };
}

export async function createBooking(slug: string, _: BookingState, formData: FormData): Promise<BookingState> {
  const user = await getCurrentUser();
  if (!user) redirect(await localizedPath(`/login?next=${encodeURIComponent(`/book/${slug}`)}`));
  const locale = await getLocale();
  const t = await getTranslations("booking.actions");
  if (user.suspended) return { error: t("suspended") };
  // Trust steps (phone, a pet, admin approval when required) — also covers weekly series, which are created here.
  const readiness = await getOwnerReadiness(user.id, locale);
  if (!readiness.ready) return { error: readinessMessage(readiness, locale) };

  const parsed = bookingSchema(t).safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const fieldErrors = z.flattenError(parsed.error).fieldErrors;
    return { error: Object.values(fieldErrors).flat()[0] ?? t("checkForm"), fieldErrors };
  }
  const d = parsed.data;
  const petIds = d.petIds.length ? d.petIds : d.petId ? [d.petId] : [];
  if (!petIds.length) return { error: t("choosePet"), fieldErrors: { petIds: [t("choosePet")] } };

  const sitter = await db.sitterProfile.findUnique({
    where: { slug },
    select: {
      id: true,
      status: true,
      displayName: true,
      acceptsSmall: true,
      acceptsMedium: true,
      acceptsLarge: true,
      acceptsGiant: true,
      species: { select: { kind: true } },
      city: { select: { taxRateBps: true, provinceCode: true } },
    },
  });
  if (!sitter || sitter.status !== "ACTIVE") return { error: t("notTaking") };

  const [service, ownPets] = await Promise.all([
    db.service.findFirst({ where: { id: d.serviceId, sitterId: sitter.id, active: true } }),
    db.pet.findMany({
      where: { id: { in: petIds }, ownerId: user.id, archivedAt: null },
      select: { id: true, name: true, species: true, speciesOther: true, size: true, ageYears: true },
    }),
  ]);
  if (!service) return { error: t("notOffered") };
  // Every pet must be the owner's own (and not archived); keep the order the owner picked them in.
  const pets = petIds.map((id) => ownPets.find((p) => p.id === id));
  if (pets.some((p) => !p)) return { error: t("ownPets") };
  const chosen = pets as (typeof ownPets)[number][];

  // The sitter must care for each kind of pet (and, for dogs, its size); dog walking is for dogs only.
  // Pet kinds that aren't open on the platform yet (launch: dogs only) can't be booked, even if the sitter takes them.
  const enabledKinds = await getEnabledPetKinds();
  const firstName = publicFirstName(sitter.displayName);
  const acceptance = { ...sitter, firstName, kinds: sitter.species.map((s) => s.kind).filter((k) => (enabledKinds as string[]).includes(k)) };
  for (const p of chosen) {
    const blocked = petBlockReason(acceptance, p, service.type, locale, enabledKinds);
    if (blocked) return { error: t("petBlocked", { name: p.name, reason: blocked }), fieldErrors: { petIds: [blocked] } };
  }
  // More than one pet only when the sitter has an additional-pet rate, up to the service's limit.
  const countBlocked = petCountNote(service, chosen.length, firstName, locale);
  if (countBlocked) return { error: `${countBlocked}.`, fieldErrors: { petIds: [countBlocked] } };

  const stay = isStayService(service.type);
  if (stay && !d.endDate) {
    const ta = await getTranslations("booking.availability");
    return { error: service.type === "BOARDING" ? ta("chooseCheckout") : ta("chooseLastDay") };
  }
  const weeks = d.recurring && canRecur(service.type) ? (d.weeks ?? DEFAULT_WEEKS) : 1;
  const req: BookingRequest = {
    type: service.type,
    date: d.date,
    endDate: stay ? d.endDate : null,
    minute: parseSlot(d.slot)!,
    durationMins: service.durationMins,
    petCount: chosen.length,
  };
  const lastDate = addDays(stay ? d.endDate! : d.date, 7 * (weeks - 1));
  if (stay && d.endDate! > addDays(d.date, MAX_STAY_DAYS)) return { error: t("maxStay", { max: MAX_STAY_DAYS }) };

  const fees = await getFees();
  const seriesId = weeks > 1 ? randomUUID() : null;
  // Accepted requests that were never paid stop holding the calendar.
  await lapseUnpaidBookings({ sitterId: sitter.id });

  let bookingIds: string[];
  try {
    bookingIds = await db.$transaction(
      async (tx) => {
        // Serialise bookings per sitter: concurrent requests wait here, then see each other's rows.
        await tx.$queryRaw`SELECT id FROM "SitterProfile" WHERE id = ${sitter.id} FOR UPDATE`;
        const snap = await loadSnapshot(sitter.id, d.date, lastDate, tx);
        if (!snap) throw new BookingConflict(t("notTaking"));
        const rows = checkSeries(snap, req, weeks, Date.now(), locale);
        if (rows.some((r) => !r.check.ok)) {
          const m = conflictMessage(rows, t, locale);
          throw new BookingConflict(m.error, m.conflicts);
        }

        // Never trust client totals: recompute from DB prices. WagPoints are applied at payment, not here.
        const ids: string[] = [];
        for (const r of rows) {
          if (!r.check.ok) continue;
          // Base rate + extra pets + holiday rate + puppy surcharge, per occurrence (holidays differ by week).
          const quote = quoteBooking({
            service,
            pets: chosen,
            dates: r.check.days,
            holidays: holidaysForDates(r.check.days, sitter.city.provinceCode),
          });
          const price = priceBooking({
            subtotalCents: quote.subtotalCents,
            taxRateBps: sitter.city.taxRateBps,
            fees,
          });
          const booking = await tx.booking.create({
            data: {
              ownerId: user.id,
              sitterId: sitter.id,
              serviceId: service.id,
              petId: chosen[0].id,
              petCount: chosen.length,
              pets: { create: chosen.map((p) => ({ petId: p.id })) },
              startAt: new Date(r.check.startAt),
              endAt: new Date(r.check.endAt),
              quantity: r.check.quantity,
              seriesId,
              recurringWeekly: weeks > 1,
              status: "PENDING",
              meetingAddress: d.meetingAddress,
              leashPreference: d.leashPreference,
              otherAnimalsReaction: d.otherAnimalsReaction,
              feedingRules: d.feedingRules,
              notes: d.notes,
              meetAndGreet: d.meet,
              gpsUpdates: d.gpsUpdates,
              emergencyName: d.emergencyName,
              emergencyPhone: d.emergencyPhone,
              vetClinic: d.vetClinic,
              vetPhone: d.vetPhone,
              ...price,
              extrasCents: quote.extrasCents,
              priceLines: quote.lines,
            },
            select: { id: true },
          });
          ids.push(booking.id);
        }
        return ids;
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
  } catch (e) {
    if (e instanceof BookingConflict) return { error: e.message, conflicts: e.conflicts };
    throw e;
  }

  // The request opens (or continues) the owner ↔ sitter conversation, starting with a line that names it.
  await openRequestConversation({
    ownerId: user.id,
    sitterId: sitter.id,
    text: requestLabel({
      locale,
      service: service.type,
      dateLabel: stay ? `${formatDay(d.date, locale)} → ${formatDay(d.endDate!, locale)}` : formatDay(d.date, locale),
      weeks,
      pets: petNames(chosen.map((p) => p.name), locale),
      meet: d.meet,
    }),
  });

  // One "new request" event per request (the first occurrence stands for a weekly series).
  emit({ type: "booking.created", bookingId: bookingIds[0] });
  revalidatePath("/messages", "layout");
  revalidatePath(`/sitters/${slug}`);
  revalidatePath("/sitter", "layout");
  revalidatePath("/account/bookings");
  redirect(await localizedPath(`/book/${slug}/confirmed?id=${bookingIds[0]}`));
}

/* ───────────────────────────── Payment (request-first) ───────────────────────────── */

export type PayState = { error?: string; fieldErrors?: Record<string, string[] | undefined> } | undefined;

const paySchema = (t: T) =>
  z.object({
    applyWagPoints: checkbox,
    cardholderName: z.string().trim().min(2, t("cardholder")).max(80),
    // Mock payment (Stripe comes later): the full card number / CVC never leave the browser — only brand + last 4.
    cardBrand: z.enum(["Visa", "Mastercard", "Amex"], t("cardBrand")),
    cardLast4: z.string().regex(/^\d{4}$/, t("cardNumber")),
  });

/**
 * Pet parent pays for an ACCEPTED request (a weekly series is paid in one go: every accepted occurrence).
 * WagPoints come off the first occurrence. Each occurrence moves to CONFIRMED with `paidAt`.
 */
export async function payForBooking(bookingId: string, _: PayState, formData: FormData): Promise<PayState> {
  const t = await getTranslations("booking.actions");
  const user = await getCurrentUser();
  if (!user) redirect(await localizedPath(`/login?next=${encodeURIComponent(`/account/bookings/${bookingId}/pay`)}`));
  if (user.suspended) return { error: t("suspended") };
  const parsed = paySchema(t).safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const fieldErrors = z.flattenError(parsed.error).fieldErrors;
    return { error: Object.values(fieldErrors).flat()[0] ?? t("checkForm"), fieldErrors };
  }
  const d = parsed.data;
  if (typeof bookingId !== "string" || bookingId.length > 64) return { error: t("notFound") };

  await lapseUnpaidBookings({ id: bookingId, ownerId: user.id });
  const booking = await db.booking.findFirst({
    where: { id: bookingId, ownerId: user.id },
    select: { id: true, status: true, seriesId: true, sitter: { select: { slug: true, city: { select: { taxRateBps: true } } } } },
  });
  if (!booking) return { error: t("notFound") };
  if (booking.status !== "ACCEPTED") return { error: t(booking.status === "CONFIRMED" ? "alreadyPaid" : "notPayable") };
  if (booking.seriesId) await lapseUnpaidBookings({ seriesId: booking.seriesId, ownerId: user.id });

  const items = await db.booking.findMany({
    where: booking.seriesId ? { seriesId: booking.seriesId, ownerId: user.id, status: "ACCEPTED" } : { id: booking.id, status: "ACCEPTED" },
    orderBy: { startAt: "asc" },
    select: { id: true, subtotalCents: true, protectionFeeCents: true, serviceFeeCents: true },
  });
  if (!items.length) return { error: t("notPayable") };

  const [fees, owner] = await Promise.all([getFees(), db.user.findUniqueOrThrow({ where: { id: user.id }, select: { wagPointsCents: true } })]);
  const discount = d.applyWagPoints ? Math.min(fees.wagPointsDiscountCents, owner.wagPointsCents) : 0;
  const card = { cardBrand: d.cardBrand, cardLast4: d.cardLast4 };

  let paid = 0;
  for (const [i, it] of items.entries()) {
    const priced = withDiscount(it, i === 0 ? discount : 0, booking.sitter.city.taxRateBps);
    try {
      const res = await transitionBooking({
        bookingId: it.id,
        to: "CONFIRMED",
        actor: "OWNER",
        data: { ...card, discountCents: priced.discountCents, taxCents: priced.taxCents, totalCents: priced.totalCents },
        inTx:
          i === 0 && priced.discountCents > 0
            ? async (tx) => {
                const ok = await changePoints(tx, { userId: user.id, amountCents: -priced.discountCents, reason: "BOOKING_SPEND", bookingId: it.id });
                if (!ok) throw new Error("WAGPOINTS");
              }
            : undefined,
      });
      if ("ok" in res) paid++;
      else if (i === 0) return { error: res.error };
    } catch (e) {
      if (e instanceof Error && e.message === "WAGPOINTS") return { error: t("wagPointsChanged") };
      if (i === 0) throw e;
    }
  }
  if (!paid) return { error: t("notPayable") };

  revalidatePath("/account", "layout");
  revalidatePath("/sitter", "layout");
  revalidatePath(`/sitters/${booking.sitter.slug}`);
  revalidatePath("/admin/bookings");
  redirect(await localizedPath(`/account/bookings/${booking.id}?notice=paid`));
}
