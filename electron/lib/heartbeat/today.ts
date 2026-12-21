/**
 * Heartbeat runner: today.
 *
 * Split out of `../heartbeat-runner.ts`, which re-exports every part so
 * existing imports keep working.
 */
import { syncCalendarMeetings } from "../../db/people-oneonone";
import Database from "better-sqlite3";

export function syncTodayCalendar(db: Database.Database, workspaceId: string, brief: { date: string; events: Parameters<typeof syncCalendarMeetings>[3] }): void {
  try {
    syncCalendarMeetings(db, workspaceId, brief.date, brief.events);
  } catch (err) {
    console.warn("[heartbeat] calendar → meetings failed:", err);
  }
}
