import type { StateCreator } from "zustand";
import type { CairnStore } from "../../index";

/** A slice fragment's `set` (the same one a StateCreator receives). */
export type SliceSet = Parameters<StateCreator<CairnStore, [], [], unknown>>[0];
/** A slice fragment's `get`. */
export type SliceGet = Parameters<StateCreator<CairnStore, [], [], unknown>>[1];
