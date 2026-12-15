/**
 * A note or task from another project, shown in place from a chat link.
 * Switching project would reset the view and close the chat thread, so the item opens in a
 * read-only dialog (`OtherProjectItemDialog`) instead; the dialog offers the switch.
 */
import { create } from "zustand";

export interface OtherProjectItem {
  type: "note" | "task";
  id: string;
  heading?: string;
}

export const useOtherProjectItem = create<{
  item: OtherProjectItem | null;
  open: (item: OtherProjectItem) => void;
  close: () => void;
}>((set) => ({
  item: null,
  open: (item) => set({ item }),
  close: () => set({ item: null }),
}));
