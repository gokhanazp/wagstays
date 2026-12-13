"use client";

import { useLocale, useTranslations } from "next-intl";
import { MAX_PETS_LIMIT } from "@/lib/quote";
import { useEffect, useRef, useState } from "react";
import { RangePanel } from "@/components/forms/DatePicker";
import { Select } from "@/components/forms/Select";
import { PET_SIZES, PET_SIZE_LABELS, SERVICE_TYPES, type PetSize, type ServiceType } from "@/lib/constants";
import type { SearchFilters } from "@/lib/queries";
import { PET_KINDS, PET_KIND_META, type PetKind } from "@/lib/pets";
import { SERVICE_ICONS, formatDateRange, petLabel, petTypeLabel, type SearchExtras } from "./search-url";
import { useSearchNav } from "./useSearchNav";

type Hood = { slug: string; name: string };
type CityOption = { slug: string; name: string; hoods: Hood[] };

// Mobile: 2×2 compact tiles without the icon circles; sm+: the full tiles.
const tile = "relative bg-surface-container-lowest p-space-sm px-space-sm sm:px-space-md rounded-2xl flex items-center gap-space-sm shadow-sm cursor-pointer group min-w-0";
const iconCircle = "hidden sm:flex w-10 h-10 rounded-full bg-surface-container items-center justify-center shrink-0 transition-all";
const value = "font-label-lg text-label-lg sm:font-title-md sm:text-title-md sm:tracking-normal text-on-surface truncate";

export function SearchTopBar({
  filters,
  extras,
  citySlug,
  cities,
  centreHood,
  enabledKinds,
}: {
  /** pet kinds open on the platform; dogs only → the tile becomes a dog-size picker */
  enabledKinds: readonly PetKind[];
  filters: SearchFilters;
  extras: SearchExtras;
  citySlug: string;
  cities: CityOption[];
  centreHood: string;
}) {
  const t = useTranslations("search");
  const tc = useTranslations("common");
  const locale = useLocale();
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const { update, pending } = useSearchNav(filters, extras);
  const [service, setService] = useState<ServiceType | "">(filters.service ?? "");
  const [hood, setHood] = useState(filters.hood ?? centreHood);
  const [city, setCity] = useState(citySlug);
  const current = cities.find((c) => c.slug === city) ?? cities[0];
  const cityName = current?.name ?? "";
  const hoods = current?.hoods ?? [];
  const [sizes, setSizes] = useState<PetSize[]>(filters.sizes);
  const [pets, setPets] = useState<PetKind[]>(filters.pets);
  const dogsOnly = enabledKinds.length === 1 && enabledKinds[0] === "DOG";
  // Single-choice value for the "Pet type" tile: "", a kind ("CAT") or a dog size ("DOG:SMALL").
  const petValue = dogsOnly
    ? sizes.length > 1 ? "MIXED" : sizes.length === 1 ? `DOG:${sizes[0]}` : ""
    : pets.length > 1 || sizes.length > 1 || (sizes.length === 1 && pets.length === 1 && pets[0] !== "DOG")
      ? "MIXED"
      : pets.length === 0
        ? sizes.length === 1 ? `DOG:${sizes[0]}` : ""
        : pets[0] === "DOG" && sizes.length === 1 ? `DOG:${sizes[0]}` : pets[0];
  const petIcon = dogsOnly ? PET_KIND_META.DOG.icon : pets.length === 1 ? PET_KIND_META[pets[0]].icon : "pets";
  const [from, setFrom] = useState(extras.from ?? "");
  const [to, setTo] = useState(extras.to ?? "");
  const [datesOpen, setDatesOpen] = useState(false);
  const datesRef = useRef<HTMLDivElement>(null);

  // The sidebar's "Select" availability link opens this popover.
  useEffect(() => {
    const open = () => {
      setDatesOpen(true);
      datesRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    };
    window.addEventListener("wagstays:open-dates", open);
    return () => window.removeEventListener("wagstays:open-dates", open);
  }, []);

  const hoodName = hoods.find((h) => h.slug === hood)?.name ?? hood;
  const today = new Date().toISOString().slice(0, 10);

  const apply = () => {
    setDatesOpen(false);
    update(
      {
        service: service || undefined,
        city: city === citySlug && !filters.city ? undefined : city,
        hood: city === citySlug && hood === centreHood && !filters.hood ? undefined : hood,
        sizes,
        pets,
      },
      { from: from || undefined, to: to && (!from || to >= from) ? to : undefined },
    );
  };

  return (
    <section className="w-full bg-surface-container-low px-margin-mobile md:px-margin py-space-sm sm:py-space-md shadow-sm">
      <div className="max-w-[1440px] mx-auto flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-space-sm sm:gap-space-md">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-space-sm flex-1">
          {/* Service Selector */}
          <div className={tile}>
            <div className={`${iconCircle} text-primary group-hover:bg-primary group-hover:text-on-primary`}>
              <span className="material-symbols-outlined text-xl">{service ? SERVICE_ICONS[service] : "pets"}</span>
            </div>
            <div className="flex flex-col min-w-0">
              <span className="font-label-sm text-label-sm text-outline uppercase tracking-wider">{t("topBar.service")}</span>
              <span className={value}>{service ? tc(`enums.service.${service}`) : t("topBar.anyService")}</span>
            </div>
            <Select
              aria-label={t("topBar.service")}
              onChange={(v) => setService(v as ServiceType | "")}
              options={[
                { value: "", label: t("topBar.anyService"), icon: "pets" },
                ...SERVICE_TYPES.map((st) => ({ value: st, label: tc(`enums.service.${st}`), icon: SERVICE_ICONS[st] })),
              ]}
              value={service}
              variant="overlay"
            />
          </div>
          {/* Location Selector */}
          <div className={tile}>
            <div className={`${iconCircle} text-secondary group-hover:bg-secondary group-hover:text-on-secondary`}>
              <span className="material-symbols-outlined text-xl">location_on</span>
            </div>
            <div className="flex flex-col min-w-0">
              <span className="font-label-sm text-label-sm text-outline uppercase tracking-wider">{t("topBar.location")}</span>
              <span className={value}>
                <span className="hidden sm:inline">{cityName} / </span>
                {hoodName}
              </span>
            </div>
            <Select
              aria-label={t("topBar.neighbourhood")}
              onChange={(v) => {
                const [c, h] = v.split("|");
                setCity(c);
                setHood(h);
              }}
              options={
                cities.length > 1
                  ? cities.flatMap((c) => c.hoods.map((h) => ({ value: `${c.slug}|${h.slug}`, label: `${h.name}, ${c.name}`, group: c.name })))
                  : hoods.map((h) => ({ value: `${city}|${h.slug}`, label: h.name }))
              }
              panelMinWidth={260}
              value={`${city}|${hood}`}
              variant="overlay"
            />
          </div>
          {/* Date Range */}
          <div className="relative" ref={datesRef}>
            <button
              aria-expanded={datesOpen}
              className={`${tile} w-full text-left`}
              id="search-dates"
              onClick={() => setDatesOpen((o) => !o)}
              type="button"
            >
              <div className={`${iconCircle} text-tertiary group-hover:bg-tertiary-container group-hover:text-on-tertiary-container`}>
                <span className="material-symbols-outlined text-xl">calendar_month</span>
              </div>
              <div className="flex flex-col min-w-0">
                <span className="font-label-sm text-label-sm text-outline uppercase tracking-wider">{t("topBar.dateRange")}</span>
                <span className={value}>{formatDateRange(from || undefined, to || undefined, t, locale)}</span>
              </div>
            </button>
            <RangePanel
              anchor={datesRef}
              end={to}
              min={today}
              onChange={(ns, ne) => {
                setFrom(ns);
                setTo(ne ?? "");
              }}
              onClose={() => setDatesOpen(false)}
              open={datesOpen}
              start={from}
              unitLabel="night"
            />
          </div>
          {/* Pet type (+ dog size) */}
          <div className={tile}>
            <div className={`${iconCircle} text-primary group-hover:bg-primary group-hover:text-on-primary`}>
              <span className="material-symbols-outlined text-xl">{petIcon}</span>
            </div>
            <div className="flex flex-col min-w-0">
              <span className="font-label-sm text-label-sm text-outline uppercase tracking-wider">{dogsOnly ? t("filters.dogSize") : t("topBar.petType")}</span>
              <span className={value}>
                {(filters.petCount ?? 1) > 1 && <span data-testid="topbar-pet-count">{t("topBar.petsPrefix", { count: filters.petCount ?? 1 })}</span>}
                {dogsOnly ? petLabel(sizes, t) : petTypeLabel(pets, sizes, t, tc)}
              </span>
            </div>
            <Select
              aria-label={dogsOnly ? t("filters.dogSize") : t("topBar.petTypeAria")}
              onChange={(v) => {
                if (v === "MIXED") return;
                const [kind, size] = v.split(":");
                setPets(kind && !dogsOnly ? [kind as PetKind] : []);
                setSizes(size ? [size as PetSize] : []);
              }}
              options={dogsOnly ? [
                ...(petValue === "MIXED" ? [{ value: "MIXED", label: petLabel(sizes, t), icon: PET_KIND_META.DOG.icon }] : []),
                { value: "", label: t("pets.anyDogSize"), icon: PET_KIND_META.DOG.icon },
                ...PET_SIZES.map((s) => ({
                  value: `DOG:${s}`,
                  label: `${cap(t(`pets.sizedDog.${s}`))} (${PET_SIZE_LABELS[s].range})`,
                  icon: PET_KIND_META.DOG.icon,
                })),
              ] : [
                ...(petValue === "MIXED" ? [{ value: "MIXED", label: petTypeLabel(pets, sizes, t, tc), icon: "pets" }] : []),
                { value: "", label: t("pets.anyPet"), icon: "pets" },
                ...(enabledKinds.includes("DOG")
                  ? [
                      { value: "DOG", label: t("topBar.dogAnySize"), icon: PET_KIND_META.DOG.icon, group: t("topBar.dogsGroup") },
                      ...PET_SIZES.map((s) => ({
                        value: `DOG:${s}`,
                        label: `${cap(t(`pets.sizedDog.${s}`))} (${PET_SIZE_LABELS[s].range})`,
                        icon: PET_KIND_META.DOG.icon,
                        group: t("topBar.dogsGroup"),
                      })),
                    ]
                  : []),
                ...PET_KINDS.filter((k) => k !== "DOG" && enabledKinds.includes(k)).map((k) => ({
                  value: k,
                  label: tc(`enums.petKind.${k}`),
                  icon: PET_KIND_META[k].icon,
                  group: t("topBar.otherPetsGroup"),
                })),
              ]}
              panelMinWidth={260}
              value={petValue}
              variant="overlay"
            />
          </div>
        </div>
        <div className="flex items-center gap-space-sm">
          {/* Phones/tablets: the pet-count filter lives in the collapsed sidebar, so surface it here too */}
          <div aria-label={t("petCount.label")} className="lg:hidden shrink-0 h-12 sm:h-14 flex items-center gap-1 pl-space-md pr-1 rounded-full bg-surface-container-lowest shadow-sm" role="group">
            <span className="material-symbols-outlined text-lg text-secondary">pets</span>
            <span className="font-label-md text-label-md text-on-surface-variant mr-1">{t("petCount.short")}</span>
            <button
              aria-label={t("petCount.fewer")}
              className="w-9 h-9 rounded-full flex items-center justify-center text-primary bg-surface-container hover:bg-surface-container-high disabled:text-outline disabled:bg-transparent transition-colors"
              disabled={(filters.petCount ?? 1) <= 1 || pending}
              onClick={() => update({ petCount: (filters.petCount ?? 1) - 1 > 1 ? (filters.petCount ?? 1) - 1 : undefined })}
              type="button"
            >
              <span className="material-symbols-outlined text-lg">remove</span>
            </button>
            <span aria-live="polite" className="w-6 text-center font-label-lg text-label-lg text-on-surface">
              {filters.petCount ?? 1}
            </span>
            <button
              aria-label={t("petCount.more")}
              className="w-9 h-9 rounded-full flex items-center justify-center text-primary bg-surface-container hover:bg-surface-container-high disabled:text-outline disabled:bg-transparent transition-colors"
              disabled={(filters.petCount ?? 1) >= MAX_PETS_LIMIT || pending}
              onClick={() => update({ petCount: (filters.petCount ?? 1) + 1 })}
              type="button"
            >
              <span className="material-symbols-outlined text-lg">add</span>
            </button>
          </div>
          <button
            className="flex-1 min-w-0 xl:flex-none w-full xl:w-auto h-12 sm:h-14 px-space-md sm:px-space-xl rounded-full bg-secondary text-on-secondary font-label-lg text-label-lg flex items-center justify-center gap-space-xs shadow-md hover:bg-secondary-container hover:text-on-secondary-container transition-all active:scale-95 disabled:opacity-70"
            disabled={pending}
            onClick={apply}
            type="button"
          >
            <span className={`material-symbols-outlined text-xl ${pending ? "animate-spin" : ""}`}>{pending ? "progress_activity" : "tune"}</span>
            <span>{t("topBar.update")}</span>
          </button>
        </div>
      </div>
    </section>
  );
}
