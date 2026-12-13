import { NextResponse, type NextRequest } from "next/server";
import { runBookingReminders } from "@/lib/email/templates/booking-reminders";
import { lapseUnpaidBookings } from "@/lib/booking-lifecycle";

// Daily Vercel Cron (see vercel.json): cancels accepted requests that weren't paid in time, then sends
// day-before booking reminders, nudges for unanswered requests and payment reminders.
// Vercel sends `Authorization: Bearer $CRON_SECRET`.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const lapsed = await lapseUnpaidBookings();
  const result = await runBookingReminders();
  return NextResponse.json({ ok: true, lapsed: lapsed.length, ...result });
}
