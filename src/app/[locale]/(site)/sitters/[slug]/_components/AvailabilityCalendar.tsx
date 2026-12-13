"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { intlLocale } from "@/i18n/routing";
import { Calendar } from "@/components/forms/DatePicker";
import {
  DEFAULT_DAY_HOURS,
  addDays,
  formatMinuteRange,
  isDayBookable,
  isOpenDay,
  isTimeOff,
  todayIn,
  weekdayOf,
  type AvailabilitySnapshot,
} from "@/lib/availability-core";
import { SERVICE_TYPES, type ServiceType } from "@/lib/constants";

type Service = { type: string; durationMins: number | null };
type DayState = "available" | "full" | "away" | "closed" | "past";

// Each state has a non-colour cue too: a dot (available), a strike-through (full), a diagonal hatch (away)
// and muted text (not working). Closed and away days drop the Calendar's default strike-through for disabled days.
const HATCH = "[background-image:repeating-linear-gradient(135deg,transparent_0_3px,rgb(0_0_0/0.13)_3px_4.5px)]";
const DAY_CLASS: Record<DayState, string> = {
  available: "relative !bg-[#EBF3EF] !text-primary font-bold hover:!bg-primary-fixed",
  full: "!bg-secondary-fixed/50 !text-on-secondary-fixed-variant line-through !decoration-on-secondary-fixed-variant/70 decoration-[1.5px]",
  away: `!bg-tertiary-fixed/60 !text-on-tertiary-fixed-variant !no-underline ${HATCH}`,
  closed: "!text-outline-variant !no-underline",
  past: "",
};

/** Small dot under the number of an available day. */
const AvailableDot = () => <span aria-hidden className="absolute bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-primary" />;

const LEGEND: Exclude<DayState, "past">[] = ["available", "full", "away", "closed"];

const WEEKDAYS = ["0", "1", "2", "3", "4", "5", "6"] as const;
const isServiceType = (v: string): v is ServiceType => (SERVICE_TYPES as readonly string[]).includes(v);

/**
 * "Mon–Fri 7:00 AM – 9:00 PM · Sat 9:00 AM – 1:00 PM · Sun closed" from the weekly hours. A weekday
 * without usual hours shows the default hours when the calendar opens some of those days.
 */
function weeklySummary(snap: AvailabilitySnapshot, short: (d: number) => string, locale: string) {
  const openedByCalendar = new Set(
    Object.entries(snap.overrides ?? {})
      .filter(([, open]) => open)
      .map(([iso]) => weekdayOf(iso)),
  );
  const byDay = Array.from({ length: 7 }, (_, d) => {
    const own = snap.hours
      .filter((h) => h.weekday === d)
      .sort((a, b) => a.startMinute - b.startMinute)
      .map((h) => formatMinuteRange(h.startMinute, h.endMinute, locale))
      .join(", ");
    return own || (openedByCalendar.has(d) ? formatMinuteRange(DEFAULT_DAY_HOURS.start, DEFAULT_DAY_HOURS.end, locale) : "");
  });
  // Monday-first, grouping consecutive days with the same hours
  const order = [1, 2, 3, 4, 5, 6, 0];
  const groups: { from: number; to: number; text: string }[] = [];
  for (const d of order) {
    const last = groups.at(-1);
    if (last && last.text === byDay[d]) last.to = d;
    else groups.push({ from: d, to: d, text: byDay[d] });
  }
  return groups.map((g) => ({
    days: g.from === g.to ? short(g.from) : `${short(g.from)}–${short(g.to)}`,
    hours: g.text,
  }));
}

/**
 * Read-only month calendar on the public profile showing when the sitter can be booked, per service.
 * Clicking an available day scrolls to the booking widget (#book).
 */
export function AvailabilityCalendar({ snapshot, services, firstName, nowMs }: { snapshot: AvailabilitySnapshot; services: Service[]; firstName: string; nowMs: number }) {
  const t = useTranslations("profile.availability");
  const tc = useTranslations("common");
  const locale = useLocale();
  const types = useMemo(() => [...new Set(services.map((s) => s.type))], [services]);
  const [type, setType] = useState<string>("ANY");
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  const today = todayIn(snapshot.timeZone, nowMs);
  const horizon = addDays(today, 179);
  const stateOf = (iso: string): DayState => {
    if (iso < today || iso > horizon) return "past";
    if (isTimeOff(snapshot, iso)) return "away";
    if (!isOpenDay(snapshot, iso)) return "closed";
    const check = (t: string) => isDayBookable(snapshot, iso, t, services.find((s) => s.type === t)?.durationMins, nowMs);
    const ok = type === "ANY" ? types.some(check) : check(type);
    return ok ? "available" : "full";
  };

  const nextFree = useMemo(() => {
    for (let d = today; d <= horizon; d = addDays(d, 1)) if (stateOf(d) === "available") return d;
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, snapshot, nowMs]);

  const summary = weeklySummary(snapshot, (d) => tc(`enums.weekdayShort.${WEEKDAYS[d]}`), locale);

  return (
    <div className="w-full min-w-0 bg-surface-container-lowest p-space-lg sm:p-space-xl rounded-3xl shadow-sm flex flex-col gap-space-md" id="availability">
      <div className="flex flex-wrap items-center justify-between gap-space-sm">
        <h2 className="font-headline-sm text-headline-sm text-on-surface flex items-center gap-2">
          <span className="material-symbols-outlined text-primary">calendar_month</span>
          {t("title")}
        </h2>
        {nextFree && (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EBF3EF] text-primary font-label-md text-label-md">
            <span className="w-2 h-2 rounded-full bg-primary" />
            {t("nextAvailable", {
              date: new Date(`${nextFree}T12:00:00`).toLocaleDateString(intlLocale(locale), { weekday: "short", month: "short", day: "numeric" }),
            })}
          </span>
        )}
      </div>

      {types.length > 1 && (
        <div className="flex gap-space-xs overflow-x-auto -mx-1 px-1 pb-1" role="tablist">
          {["ANY", ...types].map((st) => (
            <button
              aria-selected={type === st}
              className={`h-9 px-space-md rounded-full font-label-md text-label-md whitespace-nowrap transition-all ${
                type === st ? "bg-primary text-on-primary shadow-sm" : "bg-surface-container-low text-on-surface-variant hover:bg-surface-container"
              }`}
              key={st}
              onClick={() => setType(st)}
              role="tab"
              type="button"
            >
              {st === "ANY" ? t("anyService") : isServiceType(st) ? tc(`enums.service.${st}`) : st}
            </button>
          ))}
        </div>
      )}

      <div className="-mx-space-md sm:mx-0 flex justify-center rounded-2xl sm:border sm:border-[#EFE7DE]">
        <Calendar
          dayClassName={(iso) => DAY_CLASS[stateOf(iso)]}
          dayDecoration={(iso) => (stateOf(iso) === "available" ? <AvailableDot /> : null)}
          dayLabel={(iso) => {
            const state = stateOf(iso);
            if (state === "past") return undefined;
            const date = new Date(`${iso}T12:00:00`).toLocaleDateString(intlLocale(locale), { weekday: "long", month: "long", day: "numeric" });
            return t(`dayLabel.${state}`, { date });
          }}
          isDateDisabled={(iso) => stateOf(iso) !== "available"}
          key={type}
          max={horizon}
          min={today}
          months={wide ? 2 : 1}
          onSelect={() => document.getElementById("book")?.scrollIntoView({ behavior: "smooth", block: "start" })}
        />
      </div>

      <div className="flex flex-wrap gap-x-space-md gap-y-space-xs">
        {LEGEND.map((state) => (
          <span className="flex items-center gap-1.5 font-label-sm text-label-sm text-on-surface-variant" key={state}>
            {/* A tiny sample day with the same colour and cue as in the calendar */}
            <span
              aria-hidden
              className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] leading-none ${
                state === "closed" ? "ring-1 ring-outline-variant/40" : ""
              } ${DAY_CLASS[state]} ${state === "available" ? "!font-bold" : "font-semibold"}`}
            >
              {state === "available" ? <span className="relative -top-[2px]">7</span> : "7"}
              {state === "available" && <span className="absolute bottom-[3px] left-1/2 -translate-x-1/2 w-[3px] h-[3px] rounded-full bg-primary" />}
            </span>
            {t(`legend.${state}`)}
          </span>
        ))}
      </div>

      <div className="rounded-2xl bg-surface-container-low p-space-md flex flex-col gap-space-xs">
        <span className="font-label-lg text-label-lg text-on-surface flex items-center gap-1.5">
          <span className="material-symbols-outlined text-lg text-primary">schedule</span>
          {t("usualHours", { name: firstName })}
        </span>
        <dl className="grid grid-cols-[auto_1fr] gap-x-space-md gap-y-1 font-body-sm text-body-sm">
          {summary.map((g) => (
            <div className="contents" key={g.days}>
              <dt className="text-on-surface-variant">{g.days}</dt>
              <dd className={g.hours ? "text-on-surface" : "text-outline"}>{g.hours || t("closed")}</dd>
            </div>
          ))}
        </dl>
        <p className="font-body-sm text-body-sm text-on-surface-variant">
          {t("timeNote", { zone: snapshot.timeZone.split("/").pop()?.replace("_", " ") ?? "", hours: snapshot.noticeHours })}
        </p>
      </div>
    </div>
  );
}
