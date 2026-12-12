import { Redirect, type Href } from "expo-router";

import { getMeta } from "@/db";
import { SETUP_PENDING_KEY, SETUP_SHOWN_KEY, shouldResumeSetup } from "@/lib/first-run-setup";

function setupOwed(): boolean {
  try {
    return shouldResumeSetup({ pending: getMeta(SETUP_PENDING_KEY), shownBefore: getMeta(SETUP_SHOWN_KEY) });
  } catch {
    return false;
  }
}

/**
 * App entry. While the first-run setup is still owed on this phone (a workspace
 * was just connected for the first time, or the app closed midway through
 * setup), open it before the tabs; see `src/lib/first-run-setup.ts`.
 *
 * Otherwise go to the Projects tab: the tabs group has no `index` route (the
 * Projects tab is a named `projects/` directory so its detail screens can nest
 * without the old `index`-folder route collision), so send `/` there explicitly.
 */
export default function Index() {
  return <Redirect href={(setupOwed() ? "/onboarding" : "/projects") as Href} />;
}
