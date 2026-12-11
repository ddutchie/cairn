import { NativeTabs } from "expo-router/native-tabs";
import { ThemeProvider, DarkTheme, DefaultTheme, usePathname } from "expo-router";
import { useColorScheme } from "react-native";
import { resetProjectsSelection } from "@/components/ProjectsSplitView";
import { useAppQuickActions } from "@/quick-actions";
import { useVoiceStartRequests } from "@/voice/start-request";
import { useTheme } from "@/theme";
import { PinnedAccessory } from "@/components/PinnedAccessory";
import { useAccessoryVisible, usePinnedTool } from "@/lib/workspace-tools";
import { RouteErrorBoundary } from "@/components/RouteErrorBoundary";

// A crash inside a tab shows a recoverable screen instead of a white screen.
export { RouteErrorBoundary as ErrorBoundary };

/**
 * Native platform tab bar with SF Symbols (iOS) / Material icons (Android).
 * Projects is the root (matching the desktop hierarchy: workspace → projects →
 * notes/board). Board lives inside a project, not as a top-level tab.
 */
export default function TabsLayout() {
  const colorScheme = useColorScheme();
  const t = useTheme();
  useAppQuickActions();
  // The Talk to Cairn shortcut (Action button, Siri): opens Chat and starts voice there.
  useVoiceStartRequests();
  // Re-tapping the Projects tab while it's already showing goes back to the
  // project list. The tab hosts a SwiftUI split view whose collapsed "stack" is
  // our own selection state, so the tab bar's built-in pop-to-root has nothing to
  // pop — reset the selection ourselves. (A tap from another tab just switches.)
  const pathname = usePathname();
  const onProjects = pathname === "/projects" || pathname.startsWith("/projects/");
  const pinned = usePinnedTool();
  const showAccessory = useAccessoryVisible();
  return (
    <ThemeProvider value={colorScheme === "dark" ? DarkTheme : DefaultTheme}>
      {/* tintColor accents the selected tab (icon + label) with our brand
          accent instead of the platform default blue. minimizeBehavior
          collapses the tab bar as you scroll down for more content room. */}
      {/* sidebarAdaptable: on iPad the tabs can become a sidebar instead of a
          bar floating over the top of the screen (no effect on iPhone/Duo). */}
      <NativeTabs tintColor={t.accent} minimizeBehavior="onScrollDown" sidebarAdaptable>
        <NativeTabs.Trigger
          name="(projects)"
          listeners={{
            tabPress: () => {
              if (onProjects) resetProjectsSelection();
            },
          }}
        >
          <NativeTabs.Trigger.Icon sf="folder.fill" md="folder" />
          <NativeTabs.Trigger.Label>Projects</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>

        <NativeTabs.Trigger name="(calendar)">
          <NativeTabs.Trigger.Icon sf="calendar" md="calendar_month" />
          <NativeTabs.Trigger.Label>Calendar</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>

        <NativeTabs.Trigger name="(chat)">
          <NativeTabs.Trigger.Icon sf="bubble.left.and.bubble.right.fill" md="chat" />
          <NativeTabs.Trigger.Label>Chat</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>

        {/* Workspace is a home, not a "More" list: People, the graph and
            settings, each with a live line. Five tabs including Search fit
            without iOS folding any into More. */}
        <NativeTabs.Trigger name="(workspace)">
          <NativeTabs.Trigger.Icon sf="square.stack.3d.up.fill" md="layers" />
          <NativeTabs.Trigger.Label>Workspace</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>

        {/* Search last so it sits on the far right — matches the iOS search-tab
            convention and keeps it out of the primary nav flow. */}
        <NativeTabs.Trigger name="(search)" role="search">
          <NativeTabs.Trigger.Icon sf="magnifyingglass" md="search" />
          <NativeTabs.Trigger.Label>Search</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        {/* The tool pinned from the Workspace tab. Hidden while you are already in
            the Workspace tab, where the same row is on screen. */}
        {pinned && showAccessory ? (
          <NativeTabs.BottomAccessory>
            <PinnedAccessory tool={pinned} />
          </NativeTabs.BottomAccessory>
        ) : null}
      </NativeTabs>
    </ThemeProvider>
  );
}
