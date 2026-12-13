import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Card, CardHeader, PageHeader } from "@/components/ui";
import { requireSitter } from "@/lib/auth";
import { db } from "@/lib/db";
import { loadSnapshot } from "@/lib/availability";
import { AVAILABILITY_LIMITS, addDays, bookedDates, todayIn } from "@/lib/availability-core";
import { CalendarEditor } from "./_components/CalendarEditor";
import { WeeklyHoursEditor } from "./_components/WeeklyHoursEditor";
import { BookingRulesForm } from "./_components/BookingRulesForm";
import { TimeOffManager } from "./_components/TimeOffManager";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("sitter.meta");
  return { title: `${t("availability")}` };
}

export default async function SitterAvailabilityPage() {
  const { profile } = await requireSitter();
  const tz = profile.city.timeZone;
  const today = todayIn(tz, new Date().getTime());
  const last = addDays(today, AVAILABILITY_LIMITS.maxOverrideDays - 1);
  const [hours, timeOff, snap, t] = await Promise.all([
    db.sitterAvailability.findMany({ where: { sitterId: profile.id }, orderBy: [{ weekday: "asc" }, { startMinute: "asc" }] }),
    db.sitterTimeOff.findMany({ where: { sitterId: profile.id, endDate: { gte: today } }, orderBy: { startDate: "asc" } }),
    loadSnapshot(profile.id, today, last),
    getTranslations("sitter"),
  ]);
  const weeklyOpen = Array.from({ length: 7 }, (_, wd) => hours.some((h) => h.weekday === wd && h.endMinute > h.startMinute));
  const timeOffItems = timeOff.map(({ id, startDate, endDate, note }) => ({ id, startDate, endDate, note }));

  return (
    <>
      <PageHeader
        description={t("availability.description", { city: profile.city.name })}
        eyebrow={t("eyebrow")}
        title={t("meta.availability")}
      />

      <Card className="pb-0">
        <CardHeader icon="calendar_month" title={t("availability.calendar")} />
        <CalendarEditor
          booked={Object.fromEntries(snap ? bookedDates(snap) : [])}
          hasHours={weeklyOpen.some(Boolean)}
          last={last}
          overrides={snap?.overrides ?? {}}
          timeOff={timeOffItems}
          today={today}
          weeklyOpen={weeklyOpen}
        />
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_380px] gap-space-lg items-start">
        <div className="flex flex-col gap-space-lg min-w-0">
          <Card className="pb-0">
            <details className="group">
              <summary className="list-none [&::-webkit-details-marker]:hidden cursor-pointer flex items-center justify-between gap-space-md px-space-lg py-space-lg rounded-2xl hover:bg-surface-container-low/60">
                <span className="flex items-center gap-space-sm min-w-0">
                  <span className="w-9 h-9 rounded-xl bg-surface-container-low text-primary flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-xl">schedule</span>
                  </span>
                  <span className="flex flex-col min-w-0">
                    <span className="font-title-md text-title-md text-on-surface">{t("availability.weeklyHours")}</span>
                    <span className="font-body-sm text-body-sm text-on-surface-variant">{t("availability.weeklyHoursHint")}</span>
                  </span>
                </span>
                <span className="material-symbols-outlined text-on-surface-variant transition-transform group-open:rotate-180">expand_more</span>
              </summary>
              <div className="pb-space-lg -mt-space-md">
                <WeeklyHoursEditor initial={hours.map(({ weekday, startMinute, endMinute }) => ({ weekday, startMinute, endMinute }))} />
              </div>
            </details>
          </Card>
        </div>

        <div className="flex flex-col gap-space-lg min-w-0">
          <Card className="pb-space-lg">
            <CardHeader icon="beach_access" title={t("availability.timeOff")} />
            <TimeOffManager items={timeOffItems} today={today} />
          </Card>
          <Card className="pb-space-lg">
            <CardHeader icon="tune" title={t("availability.bookingRules")} />
            <BookingRulesForm boardingCapacity={profile.boardingCapacity} noticeHours={profile.noticeHours} />
          </Card>
        </div>
      </div>
    </>
  );
}
