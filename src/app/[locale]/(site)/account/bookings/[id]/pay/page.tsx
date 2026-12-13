import { getLocale, getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { lapseUnpaidBookings } from "@/lib/booking-lifecycle";
import { getFees } from "@/lib/settings";
import { bookingPriceLines } from "@/lib/quote";
import { priceLineLabel } from "@/lib/price-details";
import { bookingPets, petNames } from "@/lib/pets";
import { formatDateTime } from "@/components/ui";
import { PaymentForm } from "@/components/pricing/PaymentForm";
import { localizedPath } from "@/i18n/server";
import type { ServiceType } from "@/lib/constants";
import { bookingRef, bookingWhen } from "../../../_lib";
import { publicFirstName } from "@/lib/public-profile";

export async function generateMetadata() {
  const t = await getTranslations("booking.pay");
  return { title: t("metaTitle") };
}

// "Pay now" step of a request-first booking: only for the owner, only while the request is ACCEPTED and
// inside its payment window. A weekly series is paid in one go.
export default async function PayBookingPage({ params }: PageProps<"/[locale]/account/bookings/[id]/pay">) {
  const user = await requireUser();
  const { id } = await params;
  await lapseUnpaidBookings({ ownerId: user.id });
  const booking = await db.booking.findUnique({
    where: { id },
    include: {
      sitter: { select: { displayName: true, avatarUrl: true, city: { select: { timeZone: true, taxRateBps: true } } } },
      service: true,
      pet: true,
      pets: { include: { pet: true } },
    },
  });
  if (!booking || booking.ownerId !== user.id) notFound();
  if (booking.status !== "ACCEPTED") redirect(await localizedPath(`/account/bookings/${booking.id}`));

  const [t, tc, locale, fees, owner] = await Promise.all([
    getTranslations("booking.pay"),
    getTranslations("common.enums"),
    getLocale(),
    getFees(),
    db.user.findUniqueOrThrow({ where: { id: user.id }, select: { wagPointsCents: true, firstName: true, lastName: true } }),
  ]);
  const items = booking.seriesId
    ? await db.booking.findMany({
        where: { seriesId: booking.seriesId, ownerId: user.id, status: "ACCEPTED" },
        orderBy: { startAt: "asc" },
        select: { subtotalCents: true, protectionFeeCents: true, serviceFeeCents: true },
      })
    : [booking];
  const tz = booking.sitter.city.timeZone;
  const firstName = publicFirstName(booking.sitter.displayName);
  const pets = petNames(bookingPets(booking).map((p) => p.name), locale);

  return (
    <div className="flex flex-col gap-space-lg">
      <div className="flex flex-col gap-space-sm">
        <Link className="flex items-center gap-1 font-label-md text-label-md text-on-surface-variant hover:text-primary w-fit" href={`/account/bookings/${booking.id}`}>
          <span className="material-symbols-outlined text-base">arrow_back</span>
          {t("back")}
        </Link>
        <span className="font-label-md text-label-md uppercase tracking-wide text-primary">{bookingRef(booking.id)}</span>
        <h1 className="font-headline-lg-mobile text-headline-lg-mobile md:font-headline-md md:text-headline-md text-on-surface">{t("title")}</h1>
        <p className="font-body-md text-body-md text-on-surface-variant">
          {t("intro", { name: firstName, service: tc(`service.${booking.service.type as ServiceType}`), pets, when: bookingWhen(booking.startAt, booking.endAt, tz, locale) })}
        </p>
        {booking.paymentDueAt && (
          <p className="self-start flex items-center gap-space-xs rounded-full bg-tertiary-fixed/50 text-on-surface px-space-md py-space-xs font-label-lg text-label-lg" role="status">
            <span className="material-symbols-outlined text-xl text-tertiary">timer</span>
            {t("due", { time: formatDateTime(booking.paymentDueAt, tz, locale) })}
          </p>
        )}
      </div>
      <PaymentForm
        bookingId={booking.id}
        cardholder={`${owner.firstName} ${owner.lastName}`.toUpperCase()}
        items={items}
        lines={bookingPriceLines(booking).map((l, i) => ({ label: priceLineLabel(l, i, locale), amountCents: l.amountCents }))}
        sitterFirstName={firstName}
        taxRateBps={booking.sitter.city.taxRateBps}
        wagPointsCents={owner.wagPointsCents}
        wagPointsDiscountCents={fees.wagPointsDiscountCents}
      />
    </div>
  );
}
