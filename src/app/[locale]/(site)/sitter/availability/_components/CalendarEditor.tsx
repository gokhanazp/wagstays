"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState, useTransition } from "react";
import { saveDayOverrides } from "@/app/actions/availability";
import { BTN } from "@/components/ui";
import { intlLocale } from "@/i18n/routing";
import { DEFAULT_DAY_HOURS, addDays, formatDayLong, formatMinuteRange, weekdayOf } from "@/lib/availability-core";

type Overrides = Record<string, boolean>;
type Away = { startDate: string; endDate: string; note: string | null };
type Status = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; message: string };

// Monday-first, like a work schedule.
const ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const HATCH = "[background-image:repeating-linear-gradient(135deg,transparent_0_4px,rgb(0_0_0/0.10)_4px_6px)]";

const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;
function addMonths(first: string, n: number) {
  const [y, m] = first.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1, 12));
  return d.toISOString().slice(0, 10);
}
const daysIn = (first: string) => {
  const [y, m] = first.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0, 12)).getUTCDate();
};
const sig = (o: Overrides) =>
  Object.keys(o)
    .sort()
    .map((k) => `${k}:${o[k] ? 1 : 0}`)
    .join(",");

function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return wide;
}

/**
 * The sitter's availability calendar: tap days to mark them available / not available. Days without
 * a saved override follow the usual weekly hours (`weeklyOpen`). Saving writes only the changed days.
 */
export function CalendarEditor({
  today,
  last,
  weeklyOpen,
  overrides,
  timeOff,
  booked,
  hasHours,
}: {
  today: string;
  /** last day that can be edited (about 6 months ahead) */
  last: string;
  /** weekday (0 = Sunday) → has usual hours, i.e. open when the day has no override */
  weeklyOpen: boolean[];
  overrides: Overrides;
  timeOff: Away[];
  /** date → number of active bookings touching it */
  booked: Record<string, number>;
  hasHours: boolean;
}) {
  const t = useTranslations("sitter.availabilityCalendar");
  const tc = useTranslations("common");
  const locale = useLocale();
  const wide = useWide();

  const [saved, setSaved] = useState<Overrides>(overrides);
  const [draft, setDraft] = useState<Overrides>(overrides);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [note, setNote] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const firstMonth = monthStart(today);
  const lastMonth = monthStart(last);
  const [view, setView] = useState(firstMonth);

  // Fresh server data (after a save or a weekly-hours change): adopt it unless there are unsaved edits.
  const [seen, setSeen] = useState(sig(overrides));
  if (seen !== sig(overrides)) {
    setSeen(sig(overrides));
    if (sig(draft) === sig(saved)) {
      setSaved(overrides);
      setDraft(overrides);
    }
  }

  const away = (iso: string) => timeOff.find((r) => r.startDate <= iso && iso <= r.endDate);
  const editable = (iso: string) => iso >= today && iso <= last && !away(iso);
  const openOf = (o: Overrides, iso: string) => o[iso] ?? weeklyOpen[weekdayOf(iso)];
  const isOpen = (iso: string) => openOf(draft, iso);

  const changes = useMemo(() => {
    const keys = new Set([...Object.keys(saved), ...Object.keys(draft)]);
    return [...keys].filter((k) => saved[k] !== draft[k]).map((date) => ({ date, open: draft[date] ?? null }));
  }, [saved, draft]);
  const dirty = changes.length > 0;

  /** Sets a day; returns false when it can't be closed because of a booking. */
  const put = (o: Overrides, iso: string, open: boolean) => {
    if (!open && booked[iso] && openOf(o, iso)) return false;
    if (open === weeklyOpen[weekdayOf(iso)]) delete o[iso];
    else o[iso] = open;
    return true;
  };

  const touch = () => {
    if (status.kind === "saved" || status.kind === "error") setStatus({ kind: "idle" });
  };

  // French short dates end in "." ("lun. 28 déc."): don't double a sentence's full stop.
  const toggle = (iso: string) => {
    if (iso < today || iso > last) return;
    const a = away(iso);
    if (a) {
      setNote(t("noteAway", { day: formatDayLong(iso, locale) }).replace("..", "."));
      return;
    }
    const next = { ...draft };
    if (!put(next, iso, !isOpen(iso))) {
      setNote(t("noteBooked", { day: formatDayLong(iso, locale) }).replace("..", "."));
      return;
    }
    setNote(null);
    setDraft(next);
    touch();
  };

  const months = wide ? [view, addMonths(view, 1)].filter((m) => m <= lastMonth) : [view];
  const visibleDays = months.flatMap((m) => Array.from({ length: daysIn(m) }, (_, i) => addDays(m, i)));

  const bulk = (rule: (iso: string) => boolean) => {
    const next = { ...draft };
    let kept = 0;
    for (const d of visibleDays) if (editable(d) && !put(next, d, rule(d))) kept++;
    setDraft(next);
    setNote(kept ? t("noteKept", { count: kept }) : null);
    touch();
  };
  const isWeekend = (iso: string) => [0, 6].includes(weekdayOf(iso));

  const save = () => {
    if (!dirty) return;
    const prev = saved;
    const fd = new FormData();
    fd.set("changes", JSON.stringify(changes));
    setSaved(draft); // optimistic
    setStatus({ kind: "saving" });
    setNote(null);
    startTransition(async () => {
      const res = await saveDayOverrides(undefined, fd);
      if (res?.error) {
        setSaved(prev);
        setStatus({ kind: "error", message: res.error });
      } else {
        setStatus({ kind: "saved" });
      }
    });
  };

  const monthLabel = (first: string) =>
    new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${first}T12:00:00Z`));
  const longDate = (iso: string) =>
    new Intl.DateTimeFormat(intlLocale(locale), { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));

  const openCount = visibleDays.filter((d) => d >= today && d <= last && !away(d) && isOpen(d)).length;
  const scope = months.length > 1 ? t("scopeTwo", { a: monthLabel(months[0]), b: monthLabel(months[1]) }) : monthLabel(months[0]);

  return (
    <div className="flex flex-col gap-space-md px-space-md sm:px-space-lg pt-space-md">
      <p className="font-body-md text-body-md text-on-surface">{t("intro")}</p>

      {/* Month navigation + quick actions */}
      <div className="flex flex-col gap-space-sm">
        <div className="flex items-center justify-between gap-space-sm">
          <button
            aria-label={t("prevMonth")}
            className="w-10 h-10 rounded-full flex items-center justify-center text-on-surface hover:bg-surface-container-low disabled:opacity-30 disabled:hover:bg-transparent"
            disabled={view <= firstMonth}
            onClick={() => setView(addMonths(view, -1))}
            type="button"
          >
            <span className="material-symbols-outlined">chevron_left</span>
          </button>
          <span aria-live="polite" className="font-title-md text-title-md text-on-surface text-center capitalize">
            {scope}
          </span>
          <button
            aria-label={t("nextMonth")}
            className="w-10 h-10 rounded-full flex items-center justify-center text-on-surface hover:bg-surface-container-low disabled:opacity-30 disabled:hover:bg-transparent"
            disabled={addMonths(view, months.length) > lastMonth}
            onClick={() => setView(addMonths(view, 1))}
            type="button"
          >
            <span className="material-symbols-outlined">chevron_right</span>
          </button>
        </div>
        <div aria-label={t("quickActions")} className="flex flex-wrap gap-space-xs" role="group">
          {(
            [
              ["allAvailable", "event_available", () => bulk(() => true)],
              ["weekdays", "work", () => bulk((d) => !isWeekend(d))],
              ["weekends", "weekend", () => bulk(isWeekend)],
              ["clear", "event_busy", () => bulk(() => false)],
            ] as const
          ).map(([key, icon, run]) => (
            <button
              className={`${BTN.small} bg-surface-container-low text-on-surface hover:bg-surface-container border border-[#EFE7DE]`}
              key={key}
              onClick={run}
              type="button"
            >
              <span className="material-symbols-outlined text-base">{icon}</span>
              {key === "clear" ? t("quick.clear", { count: months.length }) : t(`quick.${key}`)}
            </button>
          ))}
        </div>
      </div>

      {/* Months */}
      <div className={`grid gap-space-lg ${months.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
        {months.map((m) => {
          const lead = (weekdayOf(m) + 6) % 7;
          const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysIn(m) }, (_, i) => addDays(m, i))];
          return (
            <section aria-label={monthLabel(m)} className="min-w-0" key={m}>
              {months.length > 1 && <h3 className="font-label-lg text-label-lg text-on-surface mb-space-xs capitalize">{monthLabel(m)}</h3>}
              <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
                {ORDER.map((wd) => (
                  <span className="text-center font-label-sm text-label-sm text-on-surface-variant pb-1" key={wd}>
                    {tc(`enums.weekdayShort.${String(wd) as "0"}`)}
                  </span>
                ))}
                {cells.map((iso, i) => {
                  if (!iso) return <span key={`e${i}`} />;
                  const past = iso < today || iso > last;
                  const a = !past && away(iso);
                  const open = !past && !a && isOpen(iso);
                  const nBooked = booked[iso] ?? 0;
                  const changed = saved[iso] !== draft[iso];
                  const state = past ? "past" : a ? "away" : open ? "available" : "unavailable";
                  const label = [
                    longDate(iso),
                    t(`state.${state}`),
                    nBooked ? t("bookedCount", { count: nBooked }) : null,
                    changed ? t("unsavedDay") : null,
                  ]
                    .filter(Boolean)
                    .join(" — ");
                  return (
                    <button
                      aria-disabled={past || !!a}
                      aria-label={label}
                      aria-pressed={past || a ? undefined : open}
                      className={`relative h-12 sm:h-14 lg:h-16 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary-container/40 ${
                        past
                          ? "text-outline-variant cursor-default"
                          : a
                            ? `bg-tertiary-fixed/60 text-on-tertiary-fixed-variant ${HATCH}`
                            : open
                              ? "bg-[#EBF3EF] text-primary font-bold border-[1.5px] border-[#C8DDD4] hover:bg-primary-fixed"
                              : "bg-surface-container-lowest text-on-surface-variant border-[1.5px] border-[#EFE7DE] hover:bg-surface-container-low"
                      } ${changed ? "!border-dashed !border-primary" : ""} ${iso === today ? "ring-2 ring-secondary ring-offset-1" : ""}`}
                      key={iso}
                      onClick={() => toggle(iso)}
                      title={label}
                      type="button"
                    >
                      <span className={`font-label-lg text-label-lg leading-none ${open ? "font-bold" : ""}`}>{Number(iso.slice(8))}</span>
                      <span aria-hidden className="h-3.5 flex items-center gap-0.5">
                        {open && <span className="w-1.5 h-1.5 rounded-full bg-primary" />}
                        {a && <span className="material-symbols-outlined text-[13px] leading-none">beach_access</span>}
                        {!past && nBooked > 0 && <span className="material-symbols-outlined text-[13px] leading-none text-secondary">pets</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {/* Legend */}
      <ul className="flex flex-wrap gap-x-space-md gap-y-space-xs">
        {(
          [
            ["available", "bg-[#EBF3EF] border-[1.5px] border-[#C8DDD4]", <span className="w-1.5 h-1.5 rounded-full bg-primary" key="d" />],
            ["unavailable", "bg-surface-container-lowest border-[1.5px] border-[#EFE7DE]", null],
            ["booked", "bg-surface-container-lowest border-[1.5px] border-[#EFE7DE]", <span className="material-symbols-outlined text-[13px] leading-none text-secondary" key="p">pets</span>],
            ["away", `bg-tertiary-fixed/60 ${HATCH}`, <span className="material-symbols-outlined text-[13px] leading-none text-on-tertiary-fixed-variant" key="b">beach_access</span>],
            ["unsaved", "bg-surface-container-lowest border-[1.5px] border-dashed border-primary", null],
          ] as const
        ).map(([key, cls, mark]) => (
          <li className="flex items-center gap-1.5 font-label-sm text-label-sm text-on-surface-variant" key={key}>
            <span aria-hidden className={`w-6 h-6 rounded-md flex items-center justify-center ${cls}`}>
              {mark}
            </span>
            {t(`legend.${key}`)}
          </li>
        ))}
      </ul>

      <p className="font-body-sm text-body-sm text-on-surface-variant">
        {hasHours
          ? t("hoursNoteSome", { hours: formatMinuteRange(DEFAULT_DAY_HOURS.start, DEFAULT_DAY_HOURS.end, locale) })
          : t("hoursNoteNone", { hours: formatMinuteRange(DEFAULT_DAY_HOURS.start, DEFAULT_DAY_HOURS.end, locale) })}
      </p>

      {note && (
        <p className="flex items-start gap-1.5 rounded-xl bg-surface-container-low px-space-md py-space-sm font-body-sm text-body-sm text-on-surface" role="status">
          <span className="material-symbols-outlined text-base text-secondary">info</span>
          {note}
        </p>
      )}

      {/* Save bar */}
      <div className="sticky bottom-0 z-10 rounded-b-2xl -mx-space-md sm:-mx-space-lg px-space-md sm:px-space-lg py-space-sm bg-surface-container-lowest/95 backdrop-blur border-t border-[#EFE7DE] flex flex-wrap items-center gap-x-space-md gap-y-space-xs">
        <button className={BTN.sage} disabled={!dirty || status.kind === "saving"} onClick={save} type="button">
          <span className={`material-symbols-outlined text-lg ${status.kind === "saving" ? "animate-spin" : ""}`}>
            {status.kind === "saving" ? "progress_activity" : "save"}
          </span>
          {status.kind === "saving" ? tc("actions.saving") : t("save")}
        </button>
        {dirty && status.kind !== "saving" && (
          <button className={BTN.ghost} onClick={() => (setDraft(saved), setNote(null))} type="button">
            {t("discard")}
          </button>
        )}
        <span aria-live="polite" className="font-body-sm text-body-sm" role="status">
          {status.kind === "error" ? (
            <span className="flex items-center gap-1 text-error">
              <span className="material-symbols-outlined text-base">error</span>
              {status.message}
            </span>
          ) : dirty && status.kind !== "saving" ? (
            <span className="text-on-surface-variant">{t("unsaved", { count: changes.length })}</span>
          ) : status.kind === "saved" ? (
            <span className="flex items-center gap-1 text-primary">
              <span className="material-symbols-outlined text-base">check_circle</span>
              {t("saved")}
            </span>
          ) : (
            <span className="text-on-surface-variant">{t("openCount", { count: openCount })}</span>
          )}
        </span>
      </div>
    </div>
  );
}
