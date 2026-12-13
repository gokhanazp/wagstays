"use server";

import { z } from "zod";
import { revalidatePath } from "@/i18n/revalidate";
import { audit } from "@/lib/audit";
import { getAdminOrNull } from "@/lib/auth";
import { db } from "@/lib/db";
import { PET_KINDS, normalizeKinds } from "@/lib/pets";

export type PetKindsState = { ok?: boolean; message?: string; error?: string } | undefined;

/** Opens / closes pet kinds on the platform (at least one must stay open). */
export async function setEnabledPetKinds(_: PetKindsState, formData: FormData): Promise<PetKindsState> {
  const admin = await getAdminOrNull();
  if (!admin) return { error: "You don't have permission to do that." };
  const parsed = z.array(z.enum(PET_KINDS)).min(1, "Keep at least one pet type open.").safeParse(formData.getAll("kinds"));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Choose at least one pet type." };
  const kinds = normalizeKinds(parsed.data);
  const before = await db.platformSettings.upsert({ where: { id: "default" }, create: { id: "default" }, update: {}, select: { enabledPetKinds: true } });
  if (normalizeKinds(before.enabledPetKinds).join() === kinds.join()) return { ok: true, message: "No changes." };
  await db.platformSettings.update({ where: { id: "default" }, data: { enabledPetKinds: kinds } });
  await audit(admin.id, "settings.pet_kinds", "PlatformSettings", "default", { before: before.enabledPetKinds, after: kinds });
  revalidatePath("/", "layout");
  revalidatePath("/admin/settings");
  return { ok: true, message: `Open pet types: ${kinds.join(", ")}.` };
}
