-- Reads on the phone came as plain "read" receipts from ourselves and were dropped, so chats
-- read there stayed unread. Repair what we can tell: a chat we wrote in was read up to there.
UPDATE chats SET read_ts = MAX(read_ts, (
    SELECT MAX(ts) FROM messages m WHERE m.chat_jid = chats.jid AND m.from_me = 1
))
WHERE unread > 0 AND EXISTS (SELECT 1 FROM messages m WHERE m.chat_jid = chats.jid AND m.from_me = 1);

UPDATE chats SET unread = MIN(unread, (
    SELECT COUNT(*) FROM messages m WHERE m.chat_jid = chats.jid AND m.from_me = 0 AND m.ts > chats.read_ts
))
WHERE unread > 0 AND read_ts > 0;
