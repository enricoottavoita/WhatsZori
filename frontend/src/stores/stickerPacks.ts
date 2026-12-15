import { create } from 'zustand';
import { backend, type MessagePK, type StickerPack } from '../api';
import { toastError } from './toasts';

// The sticker packs kept on this computer: the picker's tabs, and whether a pack shared in a
// chat is saved already (its `folder` is one of these ids).

interface StickerPacksState {
  packs: StickerPack[] | null;
  load(): Promise<void>;
  // saves a pack shared in message pk; resolves to it, or null when that failed
  saveShared(pk: MessagePK): Promise<StickerPack | null>;
}

export const useStickerPacks = create<StickerPacksState>((set, get) => ({
  packs: null,
  async load() {
    try {
      set({ packs: await backend.stickers.packs() });
    } catch {
      set({ packs: get().packs ?? [] });
    }
  },
  async saveShared(pk) {
    try {
      const p = await backend.stickers.saveSharedPack(pk);
      await get().load();
      return p;
    } catch (err) {
      toastError(err);
      return null;
    }
  },
}));
