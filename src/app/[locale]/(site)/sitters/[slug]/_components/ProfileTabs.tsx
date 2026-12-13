"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export const PROFILE_TABS = ["about", "gallery", "services", "availability", "reviews"] as const;
export type ProfileTab = (typeof PROFILE_TABS)[number];
const isTab = (v: string | null | undefined): v is ProfileTab => !!v && (PROFILE_TABS as readonly string[]).includes(v);

/**
 * Tabbed sitter profile. The active tab lives in `?tab=` (About has no param) so links, refresh and Back work;
 * `#reviews`-style hashes from older links open the matching tab. All panels are server-rendered (hidden ones
 * keep their content in the HTML for search engines). The tab bar sticks under the site header and scrolls
 * sideways on small screens. Keyboard: ←/→, Home/End move between tabs (WAI-ARIA tabs pattern).
 */
export function ProfileTabs({ label, tabs, panels }: { label: string; tabs: { id: ProfileTab; label: string }[]; panels: Partial<Record<ProfileTab, ReactNode>> }) {
  const sp = useSearchParams();
  const fromUrl = sp.get("tab");
  const available = tabs.map((t) => t.id);
  // Tab opened from an old "#reviews" link, until the user picks a tab or navigates.
  const [fromHash, setFromHash] = useState<ProfileTab | null>(null);
  const active: ProfileTab = isTab(fromUrl) && available.includes(fromUrl) ? fromUrl : (fromHash ?? "about");
  const barRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  function select(id: ProfileTab, opts: { focus?: boolean } = {}) {
    setFromHash(null);
    const q = new URLSearchParams(sp.toString());
    if (id === "about") q.delete("tab");
    else q.set("tab", id);
    const qs = q.toString();
    if (id !== active) window.history.pushState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
    const btn = listRef.current?.querySelector<HTMLButtonElement>(`#tab-${id}`);
    if (opts.focus) btn?.focus();
    btn?.scrollIntoView({ block: "nearest", inline: "nearest" });
    // Bring the start of the panel into view when the bar is already stuck (the user scrolled down).
    const bar = barRef.current;
    if (bar && bar.getBoundingClientRect().top <= 81) {
      const top = bar.offsetTop - 80;
      if (window.scrollY > top) window.scrollTo({ top, behavior: "auto" });
    }
  }

  // Old "#reviews" / "#gallery" links open their tab.
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    const onPop = () => setFromHash(null);
    window.addEventListener("popstate", onPop);
    if (isTab(hash) && available.includes(hash) && hash !== active) {
      const q = new URLSearchParams(window.location.search);
      if (hash === "about") q.delete("tab");
      else q.set("tab", hash);
      window.history.replaceState(null, "", `${window.location.pathname}${q.toString() ? `?${q}` : ""}`);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the hash is only readable after hydration
      setFromHash(hash);
      requestAnimationFrame(() => barRef.current?.scrollIntoView({ block: "start" }));
    }
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const i = available.indexOf(active);
    const next =
      e.key === "ArrowRight" ? available[(i + 1) % available.length]
      : e.key === "ArrowLeft" ? available[(i - 1 + available.length) % available.length]
      : e.key === "Home" ? available[0]
      : e.key === "End" ? available[available.length - 1]
      : null;
    if (!next) return;
    e.preventDefault();
    select(next, { focus: true });
  }

  return (
    <div className="flex flex-col gap-space-lg min-w-0">
      <div
        className="sticky top-20 z-30 -mx-margin-mobile md:mx-0 px-margin-mobile md:px-0 bg-background/95 backdrop-blur-md border-b border-outline-variant/40 scroll-mt-20"
        data-testid="profile-tabbar"
        id="profile-tabs"
        ref={barRef}
      >
        <div
          aria-label={label}
          className="flex gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          onKeyDown={onKeyDown}
          ref={listRef}
          role="tablist"
        >
          {tabs.map((t) => {
            const on = t.id === active;
            return (
              <button
                aria-controls={`panel-${t.id}`}
                aria-selected={on}
                className={`relative shrink-0 whitespace-nowrap px-4 py-3 font-label-lg text-label-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset rounded-t-lg ${
                  on ? "text-primary font-bold" : "text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low"
                }`}
                id={`tab-${t.id}`}
                key={t.id}
                onClick={() => select(t.id)}
                role="tab"
                tabIndex={on ? 0 : -1}
                type="button"
              >
                {t.label}
                <span className={`absolute inset-x-3 bottom-0 h-[3px] rounded-full ${on ? "bg-primary" : "bg-transparent"}`} />
              </button>
            );
          })}
        </div>
      </div>
      {tabs.map((t) => (
        <div
          aria-labelledby={`tab-${t.id}`}
          className={`${t.id === active ? "flex" : "hidden"} flex-col gap-space-lg md:gap-space-xl min-w-0 focus-visible:outline-none`}
          hidden={t.id !== active}
          id={`panel-${t.id}`}
          key={t.id}
          role="tabpanel"
          tabIndex={0}
        >
          {panels[t.id]}
        </div>
      ))}
    </div>
  );
}
