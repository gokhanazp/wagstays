"use client";

import { useActionState } from "react";
import { setEnabledPetKinds } from "@/app/actions/admin-pets";
import { BTN, Card, CardHeader } from "@/components/ui";
import { PET_KIND_META, PET_KINDS } from "@/lib/pets";

/** Which pet types the platform accepts right now (launch: dogs only). */
export function PetKindsForm({ enabled }: { enabled: string[] }) {
  const [state, action, pending] = useActionState(setEnabledPetKinds, undefined);
  return (
    <Card className="pb-space-lg">
      <CardHeader icon="pets" title="Pet types on the platform" />
      <form action={action} className="px-space-lg pt-space-md flex flex-col gap-space-md">
        <p className="font-body-sm text-body-sm text-on-surface-variant">
          Only open pet types appear in sign-up, pet profiles, search filters, sitter profiles and bookings. Closing a type hides it; existing pets and
          sitter settings are kept and come back when you reopen it.
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-space-xs">
          {PET_KINDS.map((k) => (
            <label className="flex items-center gap-space-xs p-space-sm rounded-xl border border-[#EFE7DE] cursor-pointer hover:bg-surface-container-low" key={k}>
              <input className="w-4 h-4 accent-[#226150]" defaultChecked={enabled.includes(k)} name="kinds" type="checkbox" value={k} />
              <span className="material-symbols-outlined text-lg text-primary">{PET_KIND_META[k].icon}</span>
              <span className="font-label-md text-label-md text-on-surface">{PET_KIND_META[k].label}</span>
            </label>
          ))}
        </div>
        {state?.error && <p className="font-body-sm text-body-sm text-error">{state.error}</p>}
        {state?.ok && state.message && <p className="font-body-sm text-body-sm text-primary">{state.message}</p>}
        <button className={`${BTN.sage} w-fit`} disabled={pending} type="submit">
          {pending ? "Saving…" : "Save pet types"}
        </button>
      </form>
    </Card>
  );
}
