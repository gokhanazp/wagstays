import "server-only";
import { db } from "./db";
import { bookingT } from "./booking-messages";
import { conversationChannel, inboxChannel, ping } from "./realtime";
import { serviceLabel } from "@/app/[locale]/(site)/book/[slug]/_lib";

// The conversation shown inline on a booking request (owner + sitter booking pages). It is the regular
// owner ↔ sitter conversation (src/lib/conversations.ts, one per pair) — never a fork; the request adds an
// opening line that names it so both sides can tell what the chat is about.

/** "📅 Booking request · Overnight Boarding · Dec 20 → Dec 23 · Maple" (in the requester's language). */
export function requestLabel(o: { locale: string; service: string; dateLabel: string; weeks: number; pets: string; meet: boolean }) {
  return bookingT(o.locale)("chat.opening", {
    meet: o.meet ? "yes" : "no",
    service: serviceLabel(o.service, o.locale),
    dates: o.dateLabel,
    weeks: o.weeks,
    pets: o.pets,
  });
}

/**
 * Finds or creates the owner ↔ sitter conversation and posts `text` from the owner. The new-request email /
 * push already tell the sitter, so this doesn't emit message.sent (no double notification).
 */
export async function openRequestConversation(o: { ownerId: string; sitterId: string; text: string }) {
  try {
    const now = new Date();
    const conv = await db.conversation.upsert({
      where: { ownerId_sitterId: { ownerId: o.ownerId, sitterId: o.sitterId } },
      create: { ownerId: o.ownerId, sitterId: o.sitterId, lastMessageAt: now, ownerReadAt: now },
      update: { lastMessageAt: now, ownerReadAt: now },
      select: { id: true, sitter: { select: { userId: true } } },
    });
    await db.message.create({ data: { conversationId: conv.id, senderId: o.ownerId, body: o.text, createdAt: now } });
    await ping(conversationChannel(conv.id), inboxChannel(conv.sitter.userId));
    return conv.id;
  } catch (e) {
    console.error("[booking-chat] couldn't open the request conversation:", e);
    return null;
  }
}

export const BOOKING_CHAT_MESSAGES = 6;

/** The latest messages between an owner and a sitter, for the inline chat on a booking page. */
export async function bookingChat(ownerId: string, sitterId: string, viewerUserId: string) {
  const conv = await db.conversation.findUnique({
    where: { ownerId_sitterId: { ownerId, sitterId } },
    select: {
      id: true,
      _count: { select: { messages: true } },
      messages: { orderBy: { createdAt: "desc" }, take: BOOKING_CHAT_MESSAGES, select: { id: true, body: true, senderId: true, createdAt: true } },
    },
  });
  if (!conv) return null;
  return {
    id: conv.id,
    total: conv._count.messages,
    messages: conv.messages.reverse().map((m) => ({ id: m.id, body: m.body, mine: m.senderId === viewerUserId, createdAt: m.createdAt.toISOString() })),
  };
}

/** Owner side: the conversation exists for every request made after this feature; older ones get it on demand. */
export async function ensureConversation(ownerId: string, sitterId: string) {
  const conv = await db.conversation.upsert({
    where: { ownerId_sitterId: { ownerId, sitterId } },
    create: { ownerId, sitterId },
    update: {},
    select: { id: true },
  });
  return conv.id;
}
