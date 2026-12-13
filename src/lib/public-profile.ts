// What customers and the public may see of a person (client + server safe).
// - Names: first name + last initial ("Sarah Mitchell" → "Sarah M."). The sitter's own dashboard and admin keep
//   full names; everything a pet parent, a visitor or a search engine sees goes through publicName().
// - Location: never a sitter's exact home. Map points are moved 300–500 m in a direction fixed per sitter
//   (deterministic, so reloading or paging can't average it out) and distances are whole kilometres.

/** "Sarah Mitchell" → "Sarah M.", "Mary Jane Smith" → "Mary S.", "Linda K." stays, duos keep their first names:
 *  "Liam & Priya" stays, "Chloe & Ethan Dubois" → "Chloe & Ethan D.". */
export function publicName(displayName: string | null | undefined): string {
  const words = (displayName ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return words[0] ?? "";
  const last = words[words.length - 1];
  const prev = words[words.length - 2];
  // A duo ending in a first name ("Liam & Priya") has no surname to shorten.
  if (prev === "&" || prev.toLowerCase() === "and") return words.join(" ");
  const initial = /^\p{L}\.?$/u.test(last) ? `${last.charAt(0)}.` : `${last.charAt(0).toUpperCase()}.`;
  const firstPart = words.includes("&") ? words.slice(0, -1).join(" ") : words[0];
  return `${firstPart} ${initial}`;
}

/** "Emily" + "Young" → "Emily Y." */
export function publicNameOf(firstName: string | null | undefined, lastName: string | null | undefined): string {
  const first = (firstName ?? "").trim();
  const last = (lastName ?? "").trim();
  return last ? `${first} ${last.charAt(0).toUpperCase()}.`.trim() : first;
}

/** First name for sentences ("Ask Sarah a question"); duos keep both names ("Liam & Priya"). */
export function publicFirstName(displayName: string | null | undefined): string {
  const name = publicName(displayName);
  return name.includes("&") ? name : (name.split(" ")[0] ?? name);
}

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A point 300–500 m from the real one, in a direction fixed per sitter id, rounded to ~10 m. */
export function approxPoint(id: string, lat: number, lng: number): { lat: number; lng: number } {
  const h = hash(id);
  const angle = ((h % 3600) / 3600) * 2 * Math.PI;
  const metres = 300 + ((h >>> 12) % 201);
  const dLat = (metres * Math.cos(angle)) / 111_320;
  const dLng = (metres * Math.sin(angle)) / (111_320 * Math.cos((lat * Math.PI) / 180));
  return { lat: Math.round((lat + dLat) * 1e4) / 1e4, lng: Math.round((lng + dLng) * 1e4) / 1e4 };
}

/** Radius (metres) of the "approximate area" circle drawn around an approxPoint. */
export const APPROX_RADIUS_M = 600;

/** Distances shown to customers: whole kilometres, and 0.5 for anything under 1 km (rendered "< 1 km"). */
export function approxKm(km: number): number {
  return km < 1 ? 0.5 : Math.round(km);
}
