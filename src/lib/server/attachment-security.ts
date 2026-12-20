import { and, sql } from "drizzle-orm";

import { chatAttachments as attachments } from "@/lib/db/schema";

// Existing metadata may predate the removal of browser write privileges.
// Match the exact path format produced by uploadAttachment, including the
// filename, so prefixes containing traversal segments are never trusted.
const FILE_PATTERN =
  "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](png|jpg|webp|gif|pdf)$";

export function attachmentOwnershipFilter() {
  return and(
    sql`exists (
      select 1 from public.chats as attachment_chat
      where attachment_chat.id = ${attachments.chatId}
        and attachment_chat.user_id = ${attachments.userId}
    )`,
    sql`(${attachments.messageId} is null or exists (
      select 1 from public.chat_messages as attachment_message
      where attachment_message.id = ${attachments.messageId}
        and attachment_message.chat_id = ${attachments.chatId}
        and attachment_message.role = 'user'
    ))`,
    sql`split_part(${attachments.storagePath}, '/', 1) = ${attachments.userId}::text`,
    sql`split_part(${attachments.storagePath}, '/', 2) = ${attachments.chatId}::text`,
    sql`array_length(string_to_array(${attachments.storagePath}, '/'), 1) = 3`,
    sql`split_part(${attachments.storagePath}, '/', 3) ~ ${FILE_PATTERN}`,
  );
}
