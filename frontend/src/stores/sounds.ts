import { useEffect } from 'react';
import { create } from 'zustand';
import { backend, type SoundInfo, type SoundLibrary } from '../api';
import { soundToWav } from '../lib/wav';
import { toastError } from './toasts';

// The sound library: WhatsZori's built-in sounds, the user's own (copied into the app's folder)
// and the sounds the user gave to audio stickers.

interface SoundsState {
  lib: SoundLibrary | null;
  load(): Promise<void>;
  // converts any audio file the page can decode; resolves to the new sound, or null
  upload(file: File): Promise<SoundInfo | null>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
  setSticker(key: string, id: string): Promise<void>;
}

let inflight: Promise<void> | null = null;

export const useSounds = create<SoundsState>((set, get) => ({
  lib: null,
  load() {
    // everyone asking at once shares one request
    inflight ??= backend.sounds
      .list()
      .then((lib) => set({ lib }))
      .catch(() => set({ lib: get().lib ?? { sounds: [], stickers: {} } }))
      .finally(() => (inflight = null));
    return inflight;
  },
  async upload(file) {
    try {
      const wav = await soundToWav(file);
      const name = file.name.replace(/\.[^.]+$/, '').slice(0, 60);
      const s = await backend.sounds.add(name, wav);
      await get().load();
      return s;
    } catch (err) {
      toastError(err);
      return null;
    }
  },
  async rename(id, name) {
    try {
      await backend.sounds.rename(id, name);
      await get().load();
    } catch (err) {
      toastError(err);
    }
  },
  async remove(id) {
    try {
      await backend.sounds.remove(id);
      await get().load();
    } catch (err) {
      toastError(err);
    }
  },
  async setSticker(key, id) {
    try {
      await backend.sounds.setStickerSound(key, id);
      await get().load();
    } catch (err) {
      toastError(err);
    }
  },
}));

// the library, loaded the first time something asks for it
export function useSoundLibrary(): SoundLibrary | null {
  const lib = useSounds((s) => s.lib);
  useEffect(() => {
    if (!useSounds.getState().lib) void useSounds.getState().load();
  }, []);
  return lib;
}
