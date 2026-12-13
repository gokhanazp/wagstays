import "server-only";
import { normalizeKinds, type PetKind } from "./pets";
import { getPlatformSettings } from "./settings";

/**
 * Pet kinds currently open on the platform (admin → Settings → Pet types). Launch: dogs only. Every pet picker,
 * search filter and booking/pet validation must offer only these; existing data for other kinds is kept but hidden.
 */
export async function getEnabledPetKinds(): Promise<PetKind[]> {
  const s = await getPlatformSettings();
  const kinds = normalizeKinds(s.enabledPetKinds ?? []);
  return kinds.length ? kinds : ["DOG"];
}

export async function isPetKindEnabled(kind: string) {
  return (await getEnabledPetKinds()).includes(kind as PetKind);
}
