import type { Priority } from "../../types/domain";
import { type TagId, type TagDef } from "./models";

export interface Card {
  /** Past its due date: it marches faster and pays more. */
  overdue?: boolean;
  title: string;
  pr: Priority;
  d: number;
  hp: number;
  max: number;
  slow: number;
  flash: number;
  x: number;
  y: number;
  dir: number;
  gone?: boolean;
}

export interface Tower {
  id: TagId;
  c: number;
  r: number;
  x: number;
  y: number;
  lvl: number;
  /** Focus put into it, handed back when the flow changes. */
  spent: number;
  a: number;
  cd: number;
  kick: number;
}

export interface Shot {
  beam?: boolean;
  x: number;
  y: number;
  tx?: number;
  ty?: number;
  target?: Card;
  dmg?: number;
  slow?: number;
  T?: TagDef;
  v?: number;
  life: number;
  c: string;
}

export interface Wave {
  name: string;
  accent: string;
  tasks: { title: string; pr: Priority; overdue?: boolean }[];
}

/** Overdue cards march faster and pay more. */
export const OVERDUE_SPEED = 1.25;

export const OVERDUE_REWARD = 1.5;
