import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { Card } from "@/components/ui";
import { BOOKING_CHAT_MESSAGES, bookingChat, ensureConversation } from "@/lib/booking-chat";
import { ThreadView } from "@/app/[locale]/(site)/messages/_components/ThreadView";

/**
 * The owner ↔ sitter conversation inline on a booking page (latest messages + reply box). It is the regular
 * conversation from /messages — same ThreadView, same sendMessage action, same realtime channel.
 */
export async function BookingChat({
  ownerId,
  sitterId,
  viewerUserId,
  otherFirstName,
  tz,
  className = "",
}: {
  ownerId: string;
  sitterId: string;
  viewerUserId: string;
  otherFirstName: string;
  tz: string;
  className?: string;
}) {
  const t = await getTranslations("booking.chat");
  // Requests made before inline chat existed may have no conversation yet: open one so both can reply here.
  let chat = await bookingChat(ownerId, sitterId, viewerUserId);
  if (!chat) {
    await ensureConversation(ownerId, sitterId).catch(() => null);
    chat = await bookingChat(ownerId, sitterId, viewerUserId);
  }
  return (
    <Card className={`overflow-hidden flex flex-col ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-space-sm px-space-lg pt-space-lg pb-space-sm">
        <div className="flex items-center gap-space-sm min-w-0">
          <span className="w-9 h-9 rounded-full bg-primary-fixed text-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-xl">forum</span>
          </span>
          <div className="min-w-0">
            <h2 className="font-title-md text-title-md text-on-surface">{t("title", { name: otherFirstName })}</h2>
            <p className="font-body-sm text-body-sm text-on-surface-variant">{t("subtitle", { name: otherFirstName })}</p>
          </div>
        </div>
        {chat && chat.total > BOOKING_CHAT_MESSAGES && (
          <Link className="font-label-md text-label-md text-primary hover:underline whitespace-nowrap" href={`/messages/${chat.id}`}>
            {t("openAll", { count: chat.total })}
          </Link>
        )}
      </div>
      {chat ? (
        <div className="flex flex-col h-[440px] border-t border-[#EFE7DE]" data-testid="booking-chat">
          <ThreadView conversationId={chat.id} messages={chat.messages} otherFirstName={otherFirstName} tz={tz} />
        </div>
      ) : (
        <p className="px-space-lg pb-space-lg font-body-sm text-body-sm text-on-surface-variant">{t("none")}</p>
      )}
    </Card>
  );
}
