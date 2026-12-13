import "server-only";
import { cache } from "react";
import { db } from "./db";
import { distanceKm } from "./format";
import { PET_SIZES, SERVICE_SLUGS, serviceFromSlug, type PetSize, type ServiceType } from "./constants";
import { getCurrentUser } from "./session";
import { PET_KINDS, normalizeKinds, type PetKind } from "./pets";
import { getEnabledPetKinds } from "./pet-kinds-enabled";
import { freeSittersWithSnapshots } from "./availability";
import { addDays, eachDate, formatDayRange, isIsoDay, isOpenDay, isStayService, todayIn, type AvailabilitySnapshot } from "./availability-core";
import { holidaysForDates } from "./holidays";
import { priceBooking, type Fees } from "./pricing";
import { petLimit, quoteBooking } from "./quote";
import { getFees } from "./settings";
import { approxKm, approxPoint, publicName } from "./public-profile";
import { petLimitBadge, takesPets } from "./price-details";
import { createTranslator } from "next-intl";
import searchEn from "../../messages/en/search.json";
import searchFr from "../../messages/fr/search.json";

const searchT = (locale: string) =>
  createTranslator({ locale: locale === "fr" ? "fr" : "en", messages: { search: locale === "fr" ? searchFr : searchEn }, namespace: "search" });

export const DEFAULT_CITY_SLUG = "toronto";

/** All cities switched on from /admin/cities, with neighbourhoods. Default city first. */
export const getActiveCities = cache(async () => {
  const cities = await db.city.findMany({
    where: { isActive: true },
    include: { neighbourhoods: { orderBy: { name: "asc" } } },
    orderBy: { name: "asc" },
  });
  return cities.sort((a, b) => Number(b.slug === DEFAULT_CITY_SLUG) - Number(a.slug === DEFAULT_CITY_SLUG));
});

/** Neighbourhood used as the distance origin when the visitor hasn't picked one. */
export function defaultHoodOf<T extends { slug: string }>(city: { slug: string; neighbourhoods: T[] }): T | undefined {
  return (city.slug === DEFAULT_CITY_SLUG ? city.neighbourhoods.find((n) => n.slug === "the-beaches") : undefined) ?? city.neighbourhoods[0];
}

/** An active city by slug, falling back to the default (or first) active city. */
export const getActiveCity = cache(async (slug: string = DEFAULT_CITY_SLUG) => {
  const city = await db.city.findFirst({
    where: { slug, isActive: true },
    include: { neighbourhoods: { orderBy: { name: "asc" } } },
  });
  if (city) return city;
  return db.city.findFirstOrThrow({ where: { isActive: true }, include: { neighbourhoods: { orderBy: { name: "asc" } } } });
});

const sitterCardInclude = {
  neighbourhood: true,
  services: { where: { active: true } },
  tags: { orderBy: { sortOrder: "asc" as const } },
  species: { select: { kind: true } },
};

/**
 * A sitter as customers may see it: "Sarah M.", a map point 300–500 m from the home (lib/public-profile) and a
 * whole-kilometre distance. Every public query returns sitters through this, so exact data never reaches a page.
 */
export function publicSitter<T extends { id: string; displayName: string; lat: number; lng: number; distanceKm?: number }>(s: T): T {
  return {
    ...s,
    displayName: publicName(s.displayName),
    ...approxPoint(s.id, s.lat, s.lng),
    ...(s.distanceKm !== undefined ? { distanceKm: approxKm(s.distanceKm) } : {}),
  };
}

async function favoriteIds() {
  const user = await getCurrentUser();
  if (!user) return new Set<string>();
  const favs = await db.favorite.findMany({ where: { userId: user.id }, select: { sitterId: true } });
  return new Set(favs.map((f) => f.sitterId));
}

export async function getFeaturedSitters(citySlug?: string) {
  const city = await getActiveCity(citySlug);
  const [sitters, favs] = await Promise.all([
    db.sitterProfile.findMany({
      where: { cityId: city.id, featured: true, status: "ACTIVE", user: { suspended: false } },
      include: sitterCardInclude,
      orderBy: { createdAt: "asc" },
    }),
    favoriteIds(),
  ]);
  const centre = defaultHoodOf(city) ?? city;
  return sitters.map((s) => publicSitter({ ...s, distanceKm: distanceKm(centre, s), isFavorite: favs.has(s.id) }));
}

export async function getHomeTestimonials() {
  const reviews = await db.review.findMany({ where: { featuredOnHome: true, hidden: false }, orderBy: { createdAt: "desc" }, take: 3 });
  return reviews.map((r) => ({ ...r, authorName: publicName(r.authorName) }));
}

/** Platform-wide numbers from real activity only (completed bookings; reviews left on an actual booking). */
export async function getPlatformStats() {
  const [realCompletedBookings, reviews] = await Promise.all([
    db.booking.count({ where: { status: "COMPLETED" } }),
    db.review.aggregate({ _avg: { rating: true }, _count: true, where: { hidden: false, bookingId: { not: null } } }),
  ]);
  return { realCompletedBookings, realReviews: reviews._count, realAvgRating: reviews._avg.rating ?? 0 };
}

// ---------- Search ----------

export type SearchFilters = {
  city?: string;
  service?: ServiceType;
  hood?: string;
  minPrice?: number; // dollars
  maxPrice?: number; // dollars
  sizes: PetSize[];
  /** pet kinds the sitter must accept — ALL of them (search `pets=cat,rabbit`) */
  pets: PetKind[];
  yard: boolean;
  smokeFree: boolean;
  noPets: boolean;
  noKids: boolean;
  superSitter: boolean;
  vet: boolean;
  trainer: boolean;
  idVerified: boolean;
  sort: "recommended" | "price-asc" | "price-desc" | "rating" | "distance";
  page: number;
  view: "list" | "map";
  /** availability filter: only sitters free from → to (YYYY-MM-DD; `to` = check-out for boarding) */
  from?: string;
  to?: string;
  /** pets in the request (home search "2 pets"): stays need this many free places; default 1 */
  petCount?: number;
};

export const SEARCH_PAGE_SIZE = 4;
export const PRICE_RANGE = { min: 15, max: 110 }; // CAD per hour/visit/night

type RawParams = Record<string, string | string[] | undefined>;

/** `enabledKinds` (getEnabledPetKinds()) drops closed pet kinds from `pets=`. */
export function parseSearchParams(sp: RawParams, enabledKinds?: readonly PetKind[]): SearchFilters {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined));
  const flag = (k: string) => one(k) === "1" || one(k) === "true";
  const num = (k: string) => {
    const n = Number(one(k));
    return Number.isFinite(n) && one(k) !== undefined && one(k) !== "" ? n : undefined;
  };
  const sizes = (one("sizes") ?? "")
    .split(",")
    .map((s) => s.toUpperCase())
    .filter((s): s is PetSize => (PET_SIZES as readonly string[]).includes(s));
  const pets = normalizeKinds((one("pets") ?? "").split(",").map((s) => s.trim().toUpperCase())).filter((k) => !enabledKinds || enabledKinds.includes(k));
  const sort = one("sort");
  return {
    city: one("city") || undefined,
    service: serviceFromSlug(one("service")),
    hood: one("hood") || undefined,
    minPrice: num("minPrice"),
    maxPrice: num("maxPrice"),
    sizes,
    pets,
    yard: flag("yard"),
    smokeFree: flag("smokeFree"),
    noPets: flag("noPets"),
    noKids: flag("noKids"),
    superSitter: flag("superSitter"),
    vet: flag("vet"),
    trainer: flag("trainer"),
    idVerified: flag("idVerified"),
    sort: (["price-asc", "price-desc", "rating", "distance"].includes(sort ?? "") ? sort : "recommended") as SearchFilters["sort"],
    page: Math.max(1, Math.floor(num("page") ?? 1)),
    view: one("view") === "map" ? "map" : "list",
    // the home search sends start / end
    from: isIsoDay(one("from")) ? one("from") : isIsoDay(one("start")) ? one("start") : undefined,
    to: isIsoDay(one("to")) ? one("to") : isIsoDay(one("end")) ? one("end") : undefined,
    petCount: (() => {
      const n = Math.floor(num("petCount") ?? 1);
      return n > 1 ? Math.min(n, 6) : undefined;
    })(),
  };
}

/** Serialises filters back to a query string (used for links / pagination). */
export function toSearchQuery(f: Partial<SearchFilters>) {
  const q = new URLSearchParams();
  if (f.city) q.set("city", f.city);
  if (f.service) q.set("service", SERVICE_SLUGS[f.service]);
  if (f.hood) q.set("hood", f.hood);
  if (f.minPrice !== undefined) q.set("minPrice", String(f.minPrice));
  if (f.maxPrice !== undefined) q.set("maxPrice", String(f.maxPrice));
  if (f.pets?.length) q.set("pets", f.pets.join(",").toLowerCase());
  if (f.sizes?.length) q.set("sizes", f.sizes.join(",").toLowerCase());
  for (const k of ["yard", "smokeFree", "noPets", "noKids", "superSitter", "vet", "trainer", "idVerified"] as const) {
    if (f[k]) q.set(k, "1");
  }
  if (f.sort && f.sort !== "recommended") q.set("sort", f.sort);
  if (f.page && f.page > 1) q.set("page", String(f.page));
  if (f.view === "map") q.set("view", "map");
  if (f.from) q.set("from", f.from);
  if (f.to) q.set("to", f.to);
  if (f.petCount && f.petCount > 1) q.set("petCount", String(f.petCount));
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** Card estimate for the searched dates / pets: the same quote + fees + tax as the profile widget and checkout. */
export type SearchEstimate = {
  totalCents: number;
  /** nights / days / walks / visits priced */
  units: number;
  /** service type the estimate is for (drives "3 nights" vs "1 walk") */
  type: string;
  petCount: number;
  /** "dogs" for dog walking or a dogs-only search, "cats" for a cats-only search, otherwise "pets" */
  petWord: "DOG" | "CAT" | "other";
};

type EstimateService = Parameters<typeof quoteBooking>[0]["service"] & { type: string };

/**
 * Prices one booking of `service` for the searched range, like BookingWidget: boarding = each night from
 * `from` to the night before `to` (one night when only `from` is set), day care = each open day of the range,
 * walks / drop-ins = one visit on `from`. Null when it can't be priced (a stay without dates, too many pets,
 * a day-care range with no open day).
 */
function estimateFor(opts: {
  service: EstimateService;
  from?: string;
  to?: string;
  snap?: AvailabilitySnapshot;
  petCount: number;
  provinceCode: string;
  taxRateBps: number;
  fees: Fees;
}): Omit<SearchEstimate, "petWord"> | null {
  const { service, from, to, petCount } = opts;
  if (petLimit(service) < petCount) return null;
  let dates: string[] = [];
  if (isStayService(service.type)) {
    if (!from) return null;
    const end = to && to >= from ? to : from;
    if (service.type === "BOARDING") dates = eachDate(from, addDays(end > from ? end : addDays(from, 1), -1));
    else dates = eachDate(from, end).filter((d) => !opts.snap || isOpenDay(opts.snap, d));
    if (!dates.length) return null;
  } else if (from) {
    dates = [from];
  }
  const quote = quoteBooking({
    service,
    pets: Array.from({ length: petCount }, () => ({})),
    dates,
    holidays: holidaysForDates(dates, opts.provinceCode),
    quantity: 1,
  });
  const price = priceBooking({ subtotalCents: quote.subtotalCents, taxRateBps: opts.taxRateBps, fees: opts.fees });
  return { totalCents: price.totalCents, units: quote.units, type: service.type, petCount };
}

export async function searchSitters(f: SearchFilters, locale = "en") {
  const city = await getActiveCity(f.city);
  const centreHood = city.neighbourhoods.find((n) => n.slug === f.hood) ?? defaultHoodOf(city) ?? city.neighbourhoods[0];
  const [found, favs, fees, enabledKinds] = await Promise.all([
    db.sitterProfile.findMany({ where: { cityId: city.id, status: "ACTIVE", user: { suspended: false } }, include: sitterCardInclude }),
    favoriteIds(),
    getFees(),
    getEnabledPetKinds(),
  ]);
  // Only pet kinds open on the platform: sitters who take none of them aren't listed, closed kinds are ignored.
  const all = found.filter((s) => s.species.some((x) => enabledKinds.includes(x.kind as PetKind)));
  f = { ...f, pets: f.pets.filter((k) => enabledKinds.includes(k)) };

  // Pets in one booking (search "2 pets"): a service only qualifies when the sitter takes that many pets
  // per booking — an additional-pet rate is set and maxPetsPerBooking is high enough (src/lib/quote.ts petLimit).
  const petCount = f.petCount ?? 1;
  const fits = (x: (typeof all)[number]["services"][number]) => takesPets(x, petCount);

  // Price shown on cards: the selected service, otherwise dog walking, otherwise the cheapest service —
  // among the services that can take `petCount` pets.
  const withPrice = all.map((s) => {
    const ok = s.services.filter(fits);
    const svc =
      (f.service && ok.find((x) => x.type === f.service)) ||
      (!f.service && (ok.find((x) => x.type === "DOG_WALKING") || [...ok].sort((a, b) => a.priceCents - b.priceCents)[0])) ||
      undefined;
    return { ...s, price: svc, distanceKm: distanceKm(centreHood, s), isFavorite: favs.has(s.id) };
  });

  // Facet counts ignore the service filter itself so users can see alternatives.
  const serviceCounts = Object.fromEntries(
    (["DOG_WALKING", "BOARDING", "DAY_CARE", "DROP_IN"] as const).map((t) => [t, all.filter((s) => s.services.some((x) => x.type === t && fits(x))).length]),
  ) as Record<ServiceType, number>;
  const medicalCount = all.filter((s) => s.vetKnowledge).length;
  const kindCounts = Object.fromEntries(
    PET_KINDS.map((k) => [k, enabledKinds.includes(k) ? all.filter((s) => s.species.some((x) => x.kind === k)).length : 0]),
  ) as Record<PetKind, number>;

  // Dog sizes only matter for dogs: a size filter implies the sitter takes dogs, unless the search is for other pets only.
  const sizesApply = f.sizes.length > 0 && (!f.pets.length || f.pets.includes("DOG"));
  const sizeOk = (s: (typeof withPrice)[number]) =>
    !sizesApply ||
    (s.species.some((x) => x.kind === "DOG") &&
      f.sizes.every((z) => ({ SMALL: s.acceptsSmall, MEDIUM: s.acceptsMedium, LARGE: s.acceptsLarge, GIANT: s.acceptsGiant })[z]));
  const petsOk = (s: (typeof withPrice)[number]) => f.pets.every((k) => s.species.some((x) => x.kind === k));

  // availableLabel: "Available Oct 18–22" when a date range is searched
  let results: ((typeof withPrice)[number] & { availableLabel?: string })[] = withPrice.filter(
    (s) =>
      s.price &&
      (!f.service || s.services.some((x) => x.type === f.service)) &&
      (f.minPrice === undefined || s.price.priceCents >= f.minPrice * 100) &&
      (f.maxPrice === undefined || f.maxPrice >= PRICE_RANGE.max || s.price.priceCents <= f.maxPrice * 100) &&
      sizeOk(s) &&
      petsOk(s) &&
      (!f.yard || s.hasYard) &&
      (!f.smokeFree || s.smokeFree) &&
      (!f.noPets || !s.hasOtherPets) &&
      (!f.noKids || !s.hasChildren) &&
      (!f.superSitter || s.isSuperSitter) &&
      (!f.vet || s.vetKnowledge) &&
      (!f.trainer || s.professionalTrainer) &&
      (!f.idVerified || s.idVerified),
  );

  // Dates: only sitters free for the whole range (for the chosen service, or any service they offer).
  // Past or reversed ranges are ignored so old shared links still show results.
  const from = f.from ?? (f.to ? f.to : undefined);
  const datesOk = !!from && from >= todayIn(city.timeZone, Date.now());
  const to = datesOk && f.to && f.to >= from ? f.to : undefined;
  let snaps: Map<string, AvailabilitySnapshot> | undefined;
  if (datesOk) {
    const { free, snaps: loaded } = await freeSittersWithSnapshots(
      results.map((s) => s.id),
      from,
      to,
      f.service,
      f.petCount ?? 1,
    );
    snaps = loaded;
    const label = searchT(locale)("availableRange", { range: formatDayRange(from, to, locale) });
    results = results.filter((s) => free.has(s.id)).map((s) => ({ ...s, availableLabel: label }));
  }

  const score = (s: (typeof results)[number]) =>
    s.rating * 20 + Math.log10(1 + s.reviewCount) * 8 + (s.isSuperSitter ? 6 : 0) - s.distanceKm * 2;
  const sorters: Record<SearchFilters["sort"], (a: (typeof results)[number], b: (typeof results)[number]) => number> = {
    recommended: (a, b) => score(b) - score(a),
    "price-asc": (a, b) => a.price!.priceCents - b.price!.priceCents,
    "price-desc": (a, b) => b.price!.priceCents - a.price!.priceCents,
    rating: (a, b) => b.rating - a.rating || b.reviewCount - a.reviewCount,
    distance: (a, b) => a.distanceKm - b.distanceKm,
  };
  results = results.sort(sorters[f.sort]);

  // "≈ $214 total · 3 nights, 2 dogs" on the cards of this page (in-memory, no extra queries).
  const petWord: SearchEstimate["petWord"] =
    f.service === "DOG_WALKING" || (f.pets.length === 1 && f.pets[0] === "DOG") || (enabledKinds.length === 1 && enabledKinds[0] === "DOG") ? "DOG" : f.pets.length === 1 && f.pets[0] === "CAT" ? "CAT" : "other";
  const estimate = (s: (typeof results)[number]): SearchEstimate | undefined => {
    if (!datesOk && petCount <= 1) return undefined;
    const e = estimateFor({
      service: s.price!,
      from: datesOk ? from : undefined,
      to,
      snap: snaps?.get(s.id),
      petCount,
      provinceCode: city.provinceCode,
      taxRateBps: city.taxRateBps,
      fees,
    });
    return e ? { ...e, petWord: e.type === "DOG_WALKING" ? "DOG" : petWord } : undefined;
  };

  const total = results.length;
  const pageCount = Math.max(1, Math.ceil(total / SEARCH_PAGE_SIZE));
  const page = Math.min(f.page, pageCount);
  return {
    city,
    centreHood,
    total,
    page,
    pageCount,
    pageSize: SEARCH_PAGE_SIZE,
    // cards show only the open pet kinds
    sitters: results
      .slice((page - 1) * SEARCH_PAGE_SIZE, page * SEARCH_PAGE_SIZE)
      .map((s): typeof s & { estimate?: SearchEstimate } => publicSitter({ ...s, species: s.species.filter((x) => enabledKinds.includes(x.kind as PetKind)), estimate: estimate(s) })),
    /** every match, for map pins */
    allMatches: results.map(publicSitter).map((s) => ({ id: s.id, slug: s.slug, displayName: s.displayName, lat: s.lat, lng: s.lng, priceCents: s.price!.priceCents, unit: s.price!.unit, rating: s.rating, avatarUrl: s.mapPhotoUrl ?? s.avatarUrl, locationNote: s.locationNote, distanceKm: s.distanceKm, kinds: s.species.map((x) => x.kind).filter((k) => enabledKinds.includes(k as PetKind)), petNote: petLimitBadge(s.price!, locale) })),
    serviceCounts,
    medicalCount,
    kindCounts,
    /** pet kinds open on the platform (search filters offer only these) */
    enabledKinds,
  };
}

export type SearchResult = Awaited<ReturnType<typeof searchSitters>>;
export type SitterCard = SearchResult["sitters"][number];

// ---------- Profile ----------

export const getSitterBySlug = cache(async (slug: string) => {
  const sitter = await db.sitterProfile.findUnique({
    where: { slug },
    include: {
      city: true,
      neighbourhood: true,
      services: { where: { active: true } },
      photos: { orderBy: { sortOrder: "asc" } },
      tags: { orderBy: { sortOrder: "asc" } },
      skills: { orderBy: { sortOrder: "asc" } },
      species: { select: { kind: true } },
      reviews: { where: { hidden: false }, orderBy: { createdAt: "desc" } },
      _count: { select: { photos: true } },
      // Verification record behind the trust badges (server-only; never sent to the client as is)
      application: { select: { status: true, reviewedAt: true, meetGreetAt: true, idDocumentName: true, backgroundCheckName: true, certFirstAid: true } },
    },
  });
  // Hidden when the account is suspended or the city hasn't been opened yet.
  if (!sitter || !sitter.city.isActive) return null;
  if (await db.user.count({ where: { id: sitter.userId, suspended: true } })) return null;
  const favs = await favoriteIds();
  const hoods = await db.neighbourhood.findMany({ where: { cityId: sitter.cityId }, select: { slug: true, lat: true, lng: true } });
  const centre = defaultHoodOf({ slug: sitter.city.slug, neighbourhoods: hoods });
  return publicSitter({
    ...sitter,
    reviews: sitter.reviews.map((r) => ({ ...r, authorName: publicName(r.authorName) })),
    isFavorite: favs.has(sitter.id),
    distanceKm: centre ? distanceKm(centre, sitter) : undefined,
  });
});

export type SitterDetail = NonNullable<Awaited<ReturnType<typeof getSitterBySlug>>>;

export async function getOwnerPets(userId: string) {
  return db.pet.findMany({ where: { ownerId: userId, archivedAt: null }, include: { traits: true }, orderBy: { createdAt: "asc" } });
}

/** Favourited sitters in the same shape as search cards. */
export async function getFavoriteSitters(userId: string) {
  const city = await getActiveCity();
  const centre = defaultHoodOf(city) ?? city;
  const [favs, enabledKinds] = await Promise.all([
    db.favorite.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      include: { sitter: { include: sitterCardInclude } },
    }),
    getEnabledPetKinds(),
  ]);
  return favs.map(({ sitter: s }) => publicSitter({
    ...s,
    species: s.species.filter((x) => enabledKinds.includes(x.kind as PetKind)), // open pet kinds only
    price: s.services.find((x) => x.type === "DOG_WALKING") ?? [...s.services].sort((a, b) => a.priceCents - b.priceCents)[0],
    distanceKm: distanceKm(centre, s),
    isFavorite: true,
  })) satisfies SitterCard[];
}
