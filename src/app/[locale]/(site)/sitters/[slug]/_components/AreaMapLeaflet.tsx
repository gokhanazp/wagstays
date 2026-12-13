"use client";

import "leaflet/dist/leaflet.css";
import { Circle, MapContainer, TileLayer } from "react-leaflet";
import { APPROX_RADIUS_M } from "@/lib/public-profile";

const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const CARTO_KEY = process.env.NEXT_PUBLIC_CARTO_API_KEY;
const TILES = CARTO_KEY
  ? {
      url: `https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?api_key=${encodeURIComponent(CARTO_KEY)}`,
      subdomains: "abcd",
      attribution: `${OSM_ATTR} &copy; <a href="https://carto.com/attributions">CARTO</a>`,
    }
  : { url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", subdomains: "abc", attribution: OSM_ATTR };

/** Static (non-interactive) map of the sitter's approximate area: a circle, never a pin. */
export default function AreaMapLeaflet({ lat, lng }: { lat: number; lng: number }) {
  return (
    <MapContainer
      attributionControl
      boxZoom={false}
      center={[lat, lng]}
      className="w-full h-full bg-surface-container z-0"
      doubleClickZoom={false}
      dragging={false}
      keyboard={false}
      scrollWheelZoom={false}
      touchZoom={false}
      zoom={14}
      zoomControl={false}
    >
      <TileLayer {...TILES} />
      <Circle
        center={[lat, lng]}
        interactive={false}
        pathOptions={{ color: "#226150", weight: 2, opacity: 0.6, fillColor: "#226150", fillOpacity: 0.15 }}
        radius={APPROX_RADIUS_M}
      />
    </MapContainer>
  );
}
