# Revisions brief (Dec 2026) — shared by all agents in this round

Project: **WagStays** at `/Users/gokhan.yildirim/hayvan-bakici-v2/wagstays`.
- Stack: Next.js 16 App Router, next-intl, Tailwind v3 tokens, Prisma on a **LIVE** Supabase DB.
- Read `docs/AGENT_BRIEF_I18N.md` (live-DB rules, i18n, Links, formatting) and `docs/AGENT_BRIEF_EMAIL.md` (sendEmail, mail templates). Both still apply.
- The dev server runs at http://localhost:3100. Don't start or stop it.

## ⚠️ This machine is slow right now (very high load)
- **Don't run `next build`.**
- Run `npx tsc --noEmit` at most twice: once midway, once at the end. Grep for `error TS`.
- Run eslint only on your own files.
- Keep Playwright runs short: a few pages, then close the browser.
- Playwright and the `creds.js` demo-password helper live in `/private/tmp/claude-504/-Users-gokhan-yildirim-hayvan-bakici-v2/b2d2252e-e30f-460d-887f-3f19eaa21a3a/scratchpad`. Run scripts from there. Put your own scripts and screenshots in a subfolder named after your task.
- Demo users: `emily@wagstays.ca` (pet parent), `sarah-mitchell@wagstays.ca` (sitter), `admin@wagstays.ca` (admin).

## Product decisions (from the owner)
- **Launch with dogs only.** Other pet types open later from Admin → Settings → "Pet types on the platform". Use `getEnabledPetKinds()` in `src/lib/pet-kinds-enabled.ts` (`PlatformSettings.enabledPetKinds`).
- **No veterinary service of any kind.**
  - Remove every "vet care covered", "WagShield vet cover / coverage up to $X", "24/7 emergency vet line", "24/7 live support" claim, and the WagShield protection fee.
  - **No "Live GPS".** The app has messages, not GPS tracking.
- **Service fee is a percentage:** `PlatformSettings.serviceFeeBps`, default 1000 (10% of the sitter subtotal), charged to the pet parent. The old flat `serviceFeeCents` and `wagShieldFeeCents` are no longer used for new bookings. Past bookings keep their stored amounts.
- **Booking is request-first:**
  1. The pet parent sends a request (no payment).
  2. The sitter is notified and can chat about the request.
  3. The sitter accepts, which moves the booking to `ACCEPTED` and starts the payment window.
  4. The pet parent pays, which moves it to `CONFIRMED`.
  - Fields: `Booking.acceptedAt`, `paymentDueAt`, `paidAt`.
- **Public names show as "Sarah M."** (first name + last initial) to customers. Customers never see a sitter's home address or exact location; show the neighbourhood or an approximate area only.
- **Service order:** Overnight Boarding first, Dog Walking second.

## Rules
- Only edit files your task owns. If you must touch a shared file, make a minimal edit and **re-read it right before editing**. Other agents are working in parallel.
- **Message JSON files** are shared by several agents. Edit them only with a quick read-modify-write script, run immediately before writing (load the JSON, change your keys, write it back). Never rewrite a whole file from memory.
- Every UI string goes in en **and** fr-CA (`npm run i18n:check`). Admin pages are English only.
- Every server action has auth, zod validation and `revalidatePath` (from `@/i18n/revalidate`). Every admin mutation calls `audit()`.
- Don't change `prisma/schema.prisma`. The schema for this round is already migrated: `SitterDayOverride`, the booking payment fields, `serviceFeeBps`, `enabledPetKinds`. If you need more, stop and report.
- Test with demo users. Restore any demo data you change. Delete any rows you create, except audit logs: never delete those; just report them.

## Report (short)
What changed (files), decisions you made, test results with screenshot paths, anything left or risky.
