import { useCallback, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Stack, useFocusEffect, useNavigation, useRouter, type Href } from "expo-router";
import { Check, ChevronRight, Cpu, Pin, RotateCcw, Server, Wrench } from "lucide-react-native";

import { useAiSettingsStyles } from "@/components/ai-settings/styles";
import { VoiceSettings } from "@/components/ai-settings/VoiceSettings";
import { ModalSafeView } from "@/components/ModalSafeView";
import { ICON_CHECK } from "@/components/toolbar-icons";
import { getActiveProvider, getOpenAIModel, getProviderPref, isOpenAIConfigured } from "@/chat/ai-config";
import { listInstalledMcpServers } from "@/chat/mcp-store";
import { listInstalledServices } from "@/chat/services";
import { haptics, toolbarPress } from "@/haptics";
import { aiStatusLine, connectionsLine } from "@/lib/first-run-setup";
import { useEdgePad } from "@/lib/use-edge-pad";
import { PINNABLE, setPinnedTool, usePinnedTool, WORKSPACE_TOOLS, type ToolId } from "@/lib/workspace-tools";
import { useTheme } from "@/theme";
import { voiceConversationsSupported } from "@/voice/voice-settings";

/**
 * Settings, Set up Cairn: the optional setup in one place, from the settings
 * hub. The first time a workspace is connected on this phone the same choices
 * come as full-screen steps instead (`app/onboarding.tsx`); this page is where
 * to change them afterwards.
 *
 * Every row is the existing control or a link to the existing screen: the AI
 * provider and model screen, the community provider catalog, the Tools &
 * Services screen for MCP servers and connectors, the pinned workspace tool,
 * and the voice switches with their explicit download. Done skips the rest.
 * Run setup again replays the full-screen steps for someone past their first run.
 */
export default function SetupScreen() {
  const t = useTheme();
  const styles = useAiSettingsStyles();
  const edge = useEdgePad(18);
  const router = useRouter();
  const navigation = useNavigation();
  const pinned = usePinnedTool();
  const [aiLine, setAiLine] = useState("Checking…");
  const [toolsLine, setToolsLine] = useState("");

  // Re-read when coming back from the provider screens.
  useFocusEffect(
    useCallback(() => {
      let live = true;
      setToolsLine(connectionsLine([...listInstalledMcpServers(), ...listInstalledServices()].map((c) => c.name)));
      const pref = getProviderPref();
      void isOpenAIConfigured()
        .catch(() => false)
        .then((configured) => {
          if (!live) return;
          setAiLine(aiStatusLine({ pref, configured, name: getActiveProvider()?.name, model: getOpenAIModel() }));
        });
      return () => {
        live = false;
      };
    }, []),
  );

  const close = () => {
    if (router.canGoBack()) router.back();
  };
  const go = (href: string) => {
    haptics.selection();
    router.push(href as Href);
  };
  // Close the settings modal first, so the steps open full screen over the app
  // (as on a first run) and their links into settings open as a sheet on top.
  const replaySetup = () => {
    haptics.selection();
    navigation.getParent()?.goBack();
    router.push("/onboarding?replay=1" as Href);
  };
  const pin = (id: ToolId | null) => {
    haptics.selection();
    setPinnedTool(id);
  };

  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon={ICON_CHECK} variant="done" accessibilityLabel="Done" onPress={toolbarPress(close)}>
          Done
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <ModalSafeView backgroundColor={t.surface}>
        <ScrollView style={styles.body} contentContainerStyle={[styles.bodyContent, edge]} contentInsetAdjustmentBehavior="automatic">
          <Text style={styles.navRowSub}>
            A few optional things to get the most out of Cairn on this iPhone. You can change each one later in Settings.
          </Text>

          <Pressable style={styles.navRow} onPress={replaySetup} accessibilityRole="button" accessibilityLabel="Run setup again, full screen">
            <RotateCcw size={16} color={t.textSecondary} />
            <View style={styles.navRowMain}>
              <Text style={styles.navRowTitle}>Run setup again</Text>
              <Text style={styles.navRowSub}>The full-screen steps for AI, tools and voice, from the start.</Text>
            </View>
            <ChevronRight size={18} color={t.textTertiary} />
          </Pressable>

          <Text style={[styles.sectionLabel, { marginTop: 12 }]}>AI FOR CHAT</Text>
          <Pressable style={styles.navRow} onPress={() => go("/settings/model")} accessibilityRole="button" accessibilityLabel={`Provider and model, ${aiLine}`}>
            <Cpu size={16} color={t.textSecondary} />
            <View style={styles.navRowMain}>
              <Text style={styles.navRowTitle}>Provider &amp; model</Text>
              <Text style={styles.navRowSub} numberOfLines={1}>{aiLine}</Text>
            </View>
            <ChevronRight size={18} color={t.textTertiary} />
          </Pressable>
          <Pressable style={styles.navRow} onPress={() => go("/settings/providers")} accessibilityRole="button" accessibilityLabel="Browse community AI providers">
            <Server size={16} color={t.textSecondary} />
            <View style={styles.navRowMain}>
              <Text style={styles.navRowTitle}>Browse providers</Text>
              <Text style={styles.navRowSub}>Add a ready-made provider, then paste your API key. Keys stay in this iPhone&apos;s keychain.</Text>
            </View>
            <ChevronRight size={18} color={t.textTertiary} />
          </Pressable>

          <Text style={[styles.sectionLabel, { marginTop: 12 }]}>TOOLS FOR CHAT</Text>
          <Pressable style={styles.navRow} onPress={() => go("/settings/tools")} accessibilityRole="button" accessibilityLabel={`Connect tools, ${toolsLine}`}>
            <Wrench size={16} color={t.textSecondary} />
            <View style={styles.navRowMain}>
              <Text style={styles.navRowTitle}>Connect tools</Text>
              <Text style={styles.navRowSub} numberOfLines={2}>{toolsLine}</Text>
            </View>
            <ChevronRight size={18} color={t.textTertiary} />
          </Pressable>

          <Text style={[styles.sectionLabel, { marginTop: 12 }]}>PINNED TOOL</Text>
          <Text style={styles.navRowSub}>Keep one workspace tool a tap away, above the tab bar.</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="Pinned tool">
            {([null, ...PINNABLE] as (ToolId | null)[]).map((id) => {
              const selected = pinned === id;
              const title = id ? WORKSPACE_TOOLS[id].title : "None";
              return (
                <Pressable
                  key={id ?? "none"}
                  style={[styles.navRow, selected && styles.themeRowActive]}
                  onPress={() => pin(id)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  accessibilityLabel={id ? `Pin ${title}` : "Pin nothing"}
                >
                  <Pin size={16} color={selected ? t.accent : t.textSecondary} />
                  <View style={styles.navRowMain}>
                    <Text style={styles.navRowTitle}>{title}</Text>
                    {id ? <Text style={styles.navRowSub}>{WORKSPACE_TOOLS[id].blurb}</Text> : null}
                  </View>
                  {selected ? <Check size={16} color={t.accent} /> : null}
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.sectionLabel, { marginTop: 12 }]}>VOICE</Text>
          {voiceConversationsSupported ? (
            <>
              <Text style={styles.navRowSub}>Off until you turn it on. The natural voice downloads only when you tap Download.</Text>
              <VoiceSettings styles={styles} />
            </>
          ) : (
            <Text style={styles.navRowSub}>Voice conversations need a newer build of Cairn on iPhone.</Text>
          )}
        </ScrollView>
      </ModalSafeView>
    </>
  );
}
