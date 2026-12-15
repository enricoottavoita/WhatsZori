-- a message sent behind a spoiler (WhatsApp's SpoilerMessage): blurred until tapped
ALTER TABLE messages ADD COLUMN is_spoiler INTEGER NOT NULL DEFAULT 0;

-- the sound inside an audio sticker: its own download next to the picture's
ALTER TABLE media ADD COLUMN sound_mime        TEXT    NOT NULL DEFAULT '';
ALTER TABLE media ADD COLUMN sound_direct_path TEXT    NOT NULL DEFAULT '';
ALTER TABLE media ADD COLUMN sound_media_key   BLOB;
ALTER TABLE media ADD COLUMN sound_sha256      BLOB;
ALTER TABLE media ADD COLUMN sound_enc_sha256  BLOB;
ALTER TABLE media ADD COLUMN sound_seconds     INTEGER NOT NULL DEFAULT 0;
ALTER TABLE media ADD COLUMN sound_local_path  TEXT    NOT NULL DEFAULT '';

-- this chat's notification sound, only in WhatsZori: '' = the default one
ALTER TABLE chats ADD COLUMN sound TEXT NOT NULL DEFAULT '';
