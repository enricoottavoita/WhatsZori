-- a group where only admins may send (WhatsApp's "announce" setting), kept so the composer knows
-- without asking WhatsApp
ALTER TABLE chats ADD COLUMN admins_only INTEGER NOT NULL DEFAULT 0;

-- hidden chats: out of the list, the badge and notifications until shown with their password.
-- Only in WhatsZori, never synced
ALTER TABLE chats ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
