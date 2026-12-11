import { useCallback, useEffect, useState } from "react";
// Install the WebCrypto shim (crypto.getRandomValues + subtle.digest via
// expo-crypto) BEFORE anything else, so the MCP OAuth PKCE path has it. Side-
// effect import; must stay at the very top.
import "@/chat/crypto-polyfill";
import { Stack, ThemeProvider, DarkTheme, DefaultTheme, useRouter, type Href } from "expo-router";
import { View, Text, ActivityIndicator, StyleSheet, useColorScheme, AppState, Alert, Pressable } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import * as SplashScreen from "expo-splash-screen";
import { initDatabase, getActiveSource, resetActiveSource, getMeta, setMeta } from "@/db";
import { SETUP_SHOWN_KEY, shouldOfferSetup } from "@/lib/first-run-setup";
import { isDemoSource, seedChat } from "@/dev/demo-seed";
import { startAutoSync, onDataChanged, onActiveSourceRemoved } from "@/sync/controller";
// Also defines the background task at load, before React mounts (see the module).
import { registerBackgroundSync } from "@/sync/background-sync";
import { catchUpIndex } from "@/notes/embeddings";
import { refreshWidgets } from "@/widgets";
import { UpdateBanner } from "@/components/UpdateBanner";
import { FoldDebugOverlay } from "@/components/FoldDebugOverlay";
import { ToastProvider } from "@/components/Toast";
import { OnboardingGuide } from "@/components/OnboardingGuide";
import { useTheme, type as typeScale } from "@/theme";
import { RouteErrorBoundary } from "@/components/RouteErrorBoundary";
import { clearWorkspaceDrafts } from "@/notes/note-draft";

// Render errors anywhere under the root stack land on a recoverable screen
// instead of white-screening the app.
export { RouteErrorBoundary as ErrorBoundary };

// Keep the native splash up until the DB is ready, so there's no flash between
// the splash and the first screen. Fade it out for a smooth handoff.
SplashScreen.preventAutoHideAsync().catch(() => { });
SplashScreen.setOptions({ duration: 300, fade: true });

/** Routes of the hidden pixel games (EmptyState's secret menu). */
const PIXEL_GAME_ROUTES = ["arcade", "arcade/[game]", "office"] as const;
const PIXEL_GAME_OPTIONS = {
  title: "",
  // Over full screen, not fullScreenModal: a full-screen modal takes the tabs
  // out of the window, so folding or unfolding the iPhone Duo mid-game never
  // reaches them and they come back with the side rail gone (no tab bar, the
  // toolbar left horizontal). Kept in the window underneath, they relayout
  // with the fold. The game paints every pixel, so nothing shows through.
  presentation: "transparentModal",
  headerTransparent: true,
  headerStyle: { backgroundColor: "transparent" },
  headerShadowVisible: false,
  scrollEdgeEffects: { top: "hidden", bottom: "hidden", left: "hidden", right: "hidden" },
  contentStyle: { backgroundColor: "#0a0f1e" },
} as const;

export default function RootLayout() {
  const t = useTheme();
  const scheme = useColorScheme();
  // Bootstrap the meta DB and re-open a previously-selected source (if any)
  // during first render. Multi-source: a fresh install has NO active source yet,
  // so we show the OnboardingGuide instead of the app until one is chosen.
  const [{ ready, error }, setBoot] = useState<{ ready: boolean; error: string | null }>(() => {
    try {
      initDatabase();
      return { ready: true, error: null };
    } catch (e) {
      return { ready: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  // Track whether a source is active; flips true once the picker selects one.
  const [hasSource, setHasSource] = useState<boolean>(() => {
    try {
      return initDatabase().hasSource;
    } catch {
      return false;
    }
  });

  // Set when a workspace is connected from onboarding in this launch, so the
  // optional setup (AI, pinned tool, voice) opens once on top of the app.
  const [offerSetup, setOfferSetup] = useState(false);
  const onSetupOpened = useCallback(() => setOfferSetup(false), []);
  const onConnected = () => {
    let shownBefore: string | null = null;
    try {
      shownBefore = getMeta(SETUP_SHOWN_KEY);
    } catch {
      shownBefore = null;
    }
    setOfferSetup(shouldOfferSetup({ connectedNow: true, shownBefore }));
    setHasSource(true);
  };

  // The active workspace was removed (swipe-to-delete in the sync modal) with no
  // other workspace to fall back to: return to onboarding.
  useEffect(() => onActiveSourceRemoved(() => setHasSource(false)), []);

  // NOTE: the status bar is intentionally NOT controlled from JS. With
  // UIUserInterfaceStyle=Automatic + UIStatusBarStyle=UIStatusBarStyleDefault
  // (set natively via plugins/withStatusBarStyle.js), iOS resolves the
  // status-bar content colour per light/dark mode itself — flash-free. Driving
  // it from JS (expo-status-bar / setStatusBarStyle) fought the native window
  // default during appearance changes, causing a white→black flash. See
  // github.com/expo/expo/issues/8002.

  useEffect(() => {
    // The DB is already open (see the lazy initializer above). If it failed,
    // skip all startup side-effects — the error screen renders instead. Also
    // wait until a source is selected — auto-sync + indexing operate on the
    // active source's DB, which doesn't exist until one is chosen.
    if (error || !hasSource) return;
    // Sync startup is non-fatal: a failure here must NOT show the "Database
    // error" screen (the DB opened fine). Guard it separately.
    try {
      // The dev demo source is local-only: never publish it to the sync folder.
      if (isDemoSource(getActiveSource())) seedChat();
      else {
        startAutoSync();
        void registerBackgroundSync();
      }
    } catch (e) {
      console.warn("[sync] auto-sync failed to start:", e);
    }

    // On-device semantic-search index catch-up. Runs after first paint so it
    // never blocks startup; incremental + hash-gated, so an already-indexed
    // workspace finishes near-instantly. No-op when embeddings are unavailable
    // (older iOS / Android / Expo Go). Re-run after any inbound sync that may
    // have pulled in or imported new notes.
    const kickoff = setTimeout(() => {
      catchUpIndex().catch((e) => console.warn("[embeddings] initial catch-up failed:", e));
    }, 1200);
    const unsub = onDataChanged(() => {
      catchUpIndex().catch((e) => console.warn("[embeddings] catch-up after sync failed:", e));
      refreshWidgets();
    });
    // Home-screen widget: refresh at launch and whenever the app leaves the
    // foreground (covers local edits, which don't fire onDataChanged).
    refreshWidgets();
    const appState = AppState.addEventListener("change", (s) => {
      if (s !== "active") refreshWidgets();
    });
    return () => {
      clearTimeout(kickoff);
      unsub();
      appState.remove();
    };
  }, [error, hasSource]);

  // Hide the native splash once we've either loaded or hit an error, so the
  // splash never lingers past the point the UI is ready to show.
  useEffect(() => {
    if (ready || error) SplashScreen.hideAsync().catch(() => { });
  }, [ready, error]);

  // Escape hatch for a local DB that won't open: drop this phone's copy of the
  // workspace and reconnect, which re-downloads it from iCloud.
  const onResetLocal = () => {
    Alert.alert(
      "Reset this phone's copy?",
      "Cairn will delete the workspace stored on this phone and download it again from iCloud. Changes made on this phone that haven't synced yet will be lost.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Reset",
          style: "destructive",
          onPress: () => {
            try {
              const ws = getActiveSource();
              resetActiveSource();
              if (ws) clearWorkspaceDrafts(ws);
              setBoot({ ready: true, error: null });
              setHasSource(false);
            } catch (e) {
              Alert.alert("Reset failed", e instanceof Error ? e.message : String(e));
            }
          },
        },
      ],
    );
  };

  if (error) {
    return (
      <View style={[styles.center, { backgroundColor: t.background }]}>
        <Text style={[styles.error, { color: t.danger }]}>Database error</Text>
        <Text style={[styles.errorDetail, { color: t.textTertiary }]}>{error}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={onResetLocal}
          style={[styles.resetButton, { backgroundColor: t.surface2 }]}
        >
          <Text style={[typeScale.control, { color: t.textPrimary }]}>Reset this phone&apos;s copy</Text>
        </Pressable>
      </View>
    );
  }

  if (!ready) {
    return (
      <View style={[styles.center, { backgroundColor: t.background }]}>
        <ActivityIndicator color={t.accent} />
        <Text style={[styles.loading, { color: t.textTertiary }]}>Opening Cairn…</Text>
      </View>
    );
  }

  // No source selected yet — show the guided onboarding (scans the shared
  // folder, walks the user through connecting the desktop, and lets them tap a
  // discovered workspace to connect). Once a source is chosen, getDb()/
  // getEngine() resolve and the app proceeds.
  if (!hasSource) {
    return (
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider>
          <OnboardingGuide onConnected={onConnected} />
        </SafeAreaProvider>
      </GestureHandlerRootView>
    );
  }

  const headerStyle = {
    headerStyle: { backgroundColor: t.surface },
    headerTintColor: t.accent,
    headerTitleStyle: { color: t.textPrimary },
  };

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
        <SafeAreaProvider>
          {/* ThemeProvider drives the navigator theme so screen transitions and
              iOS 26 liquid-glass toolbar buttons don't flash a light background
              in dark mode (see Expo "Stack Toolbar → Common problems"). */}
          <ThemeProvider value={scheme === "dark" ? DarkTheme : DefaultTheme}>
            <ToastProvider>
              <RootNavigator headerStyle={headerStyle} backgroundColor={t.background} openSetup={offerSetup} onSetupOpened={onSetupOpened} />
            </ToastProvider>
          </ThemeProvider>
          <UpdateBanner />
          {__DEV__ ? <FoldDebugOverlay /> : null}
        </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

/**
 * The root navigator, rendered under the SafeAreaProvider so it can read the
 * horizontal safe-area insets. Those are 0 on a portrait iPhone, but an
 * unfolded iPhone Duo puts system chrome — the tab side rail — along the
 * right edge (~84pt inset). Full-window screens (pushed detail routes and
 * full-width modals like AI settings / Sync) take the same side-inset padding
 * as tab screens (see `useTabContentStyle` in TabStack) to stay clear of it.
 *
 * Partial presentations (the new note/task composers, the picker formSheets)
 * are deliberately excluded below: on wide layouts the system parks them as
 * cards that never reach the rail, so window insets would only squeeze them.
 * In compact postures the insets are 0 anyway, so the exclusion is a no-op
 * everywhere else.
 */
function RootNavigator({
  headerStyle,
  backgroundColor,
  openSetup = false,
  onSetupOpened,
}: {
  /** Open Settings → Set up Cairn once the navigator is up (first connect only). */
  openSetup?: boolean;
  onSetupOpened?: () => void;
  headerStyle: {
    headerStyle: { backgroundColor: string };
    headerTintColor: string;
    headerTitleStyle: { color: string };
  };
  backgroundColor: string;
}) {
  const { left, right } = useSafeAreaInsets();
  const router = useRouter();
  useEffect(() => {
    if (!openSetup) return;
    // Wait a beat so the tabs mount first and the modal opens over them.
    const id = setTimeout(() => {
      try {
        setMeta(SETUP_SHOWN_KEY, "1");
      } catch {
        // Not saved: it may open once more on the next first connect. Harmless.
      }
      router.push("/settings/setup" as Href);
      onSetupOpened?.();
    }, 400);
    return () => clearTimeout(id);
  }, [openSetup, router, onSetupOpened]);
  const contentStyle = { backgroundColor, paddingLeft: left, paddingRight: right };
  // No side insets: partial card/sheet presentations that never reach the rail.
  const cardStyle = { backgroundColor };
  // iOS labels the back button with the previous screen's title; the tab group has none, so it read "(tabs)".
  return (
    <Stack screenOptions={{ headerShown: true, headerBackTitle: "Back", ...headerStyle, contentStyle }}>
      {/* Tabs own their side-inset padding themselves (TabStack /
          useTabContentStyle, incl. the split view's overrides) — the root
          safe-zone padding must not inset the whole tab navigator twice. */}
      {/* The entry redirect to /projects: without this it gets the default header and flashes "index" at launch. */}
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen
        name="(tabs)"
        options={{ headerShown: false, contentStyle: { backgroundColor } }}
      />
      <Stack.Screen name="note/new" options={{ title: "New Note", presentation: "modal", contentStyle: cardStyle }} />
      <Stack.Screen name="capture" options={{ title: "Capture", presentation: "modal", contentStyle: cardStyle }} />
      <Stack.Screen name="card/new" options={{ title: "New Task", presentation: "modal", contentStyle: cardStyle }} />
      <Stack.Screen name="project-form" options={{ title: "Project", presentation: "modal", contentStyle: cardStyle }} />
      <Stack.Screen name="custom-connector" options={{ title: "Custom connector", presentation: "modal", contentStyle: cardStyle }} />
      <Stack.Screen name="person-form" options={{ title: "Add person", presentation: "modal", contentStyle: cardStyle }} />
      <Stack.Screen name="team-form" options={{ title: "New team", presentation: "modal", contentStyle: cardStyle }} />
      <Stack.Screen name="person-details" options={{ title: "Details", presentation: "modal", contentStyle: cardStyle }} />
      <Stack.Screen name="person-relationship" options={{ title: "Relationship", presentation: "modal", contentStyle: cardStyle }} />
      <Stack.Screen name="person-team" options={{ title: "Team", presentation: "modal", contentStyle: cardStyle }} />
      <Stack.Screen name="team-details" options={{ title: "Team details", presentation: "modal", contentStyle: cardStyle }} />
      <Stack.Screen name="team-members" options={{ title: "Members", presentation: "modal", contentStyle: cardStyle }} />
      <Stack.Screen name="attendee-picker" options={{ title: "Add attendees", presentation: "modal", contentStyle: cardStyle }} />
      {/* Settings is one modal with its own stack (app/settings/_layout.tsx): hub, AI, tools, appearance, sync. */}
      <Stack.Screen name="settings" options={{ headerShown: false, presentation: "modal", contentStyle: cardStyle }} />
      {/* The hidden pixel games: full-bleed under a transparent bar, so their
          Close item floats over the game (in the side rail on the Duo). Each game
          draws its own backdrop; no side padding means it runs under the rail. */}
      {PIXEL_GAME_ROUTES.map((name) => (
        <Stack.Screen key={name} name={name} options={{ ...PIXEL_GAME_OPTIONS, contentStyle: { backgroundColor } }} />
      ))}
      <Stack.Screen name="conflicts" options={{ title: "Sync Conflicts" }} />
      <Stack.Screen name="restore" options={{ title: "Deleted Notes" }} />
      {/* Native iOS sheets for the contextual pickers (tags, move,
          wikilink, due date) — UISheetPresentationController gives
          blur, drag-to-dismiss and detents for free. Expansion is
          grabber-only: auto-expanding when the list is scrolled to the
          edge made the content jump/disappear during the transition. */}
      <Stack.Screen name="picker/tags" options={{ title: "Tags", presentation: "formSheet", contentStyle: cardStyle, sheetAllowedDetents: [0.4, 0.9], sheetGrabberVisible: true, sheetCornerRadius: 24, sheetExpandsWhenScrolledToEdge: false }} />
      <Stack.Screen name="picker/note" options={{ title: "Choose", presentation: "formSheet", contentStyle: cardStyle, sheetAllowedDetents: [0.4, 0.9], sheetGrabberVisible: true, sheetCornerRadius: 24, sheetExpandsWhenScrolledToEdge: false }} />
      <Stack.Screen name="picker/wikilink" options={{ title: "Link a note", presentation: "formSheet", contentStyle: cardStyle, sheetAllowedDetents: [0.4, 0.9], sheetGrabberVisible: true, sheetCornerRadius: 24, sheetExpandsWhenScrolledToEdge: false }} />
      <Stack.Screen name="picker/due-date" options={{ title: "Due date", presentation: "formSheet", contentStyle: cardStyle, sheetAllowedDetents: [0.5, 0.8], sheetGrabberVisible: true, sheetCornerRadius: 24 }} />
    </Stack>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  loading: { marginTop: 12 },
  error: { fontSize: 18, fontWeight: "600" },
  errorDetail: { marginTop: 8, textAlign: "center" },
  resetButton: { marginTop: 20, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 12 },
});
