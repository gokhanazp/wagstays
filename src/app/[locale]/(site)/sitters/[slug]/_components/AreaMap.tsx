"use client";

import dynamic from "next/dynamic";

const AreaMapLeaflet = dynamic(() => import("./AreaMapLeaflet"), {
  ssr: false,
  loading: () => <div className="w-full h-full bg-surface-container animate-pulse" />,
});

/**
 * The sitter's approximate area on the profile. `lat`/`lng` are already moved 300–500 m from the home
 * (lib/queries publicSitter), and the circle covers the real spot without revealing it.
 */
export function AreaMap({ lat, lng, label }: { lat: number; lng: number; label: string }) {
  return (
    <div aria-label={label} className="relative w-full h-48 sm:h-56 rounded-2xl overflow-hidden shadow-inner bg-surface-container isolate" data-testid="area-map" role="img">
      <AreaMapLeaflet lat={lat} lng={lng} />
    </div>
  );
}
