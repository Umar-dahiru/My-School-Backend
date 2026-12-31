-- Existing development grants may predate the chat tables. The Worker must
-- never delete chat rows directly; the SECURITY DEFINER retention function
-- remains the sole deletion path.
begin;
revoke delete on parent_school_chat_conversations,
  parent_school_chat_messages,
  parent_school_chat_blocks,
  parent_school_chat_reports,
  parent_school_chat_preferences
from nextech_worker;
commit;
