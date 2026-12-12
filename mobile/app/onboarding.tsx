import { useCallback, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { AudioLines, Cpu, FolderCheck, Pin, Server, Smartphone, Sparkles, Wrench } from "lucide-react-native";

import { ChoiceCard } from "@/components/onboarding/ChoiceCard";
import { InfoRow } from "@/components/onboarding/InfoRow";
import { OnboardingFrame } from "@/components/onboarding/OnboardingFrame";
import { useAiSettingsStyles } from "@/components/ai-settings/styles";
import { VoiceSettings } from "@/components/ai-settings/VoiceSettings";
import { toast } from "@/components/Toast";
import { getActiveProvider, getOpenAIModel, getProviderPref, isOpenAIConfigured, setProviderPref } from "@/chat/ai-config";
import { listInstalledMcpServers } from "@/chat/mcp-store";
import { isAppleProviderAvailable, isAppleServerProviderAvailable } from "@/chat/providers/apple";
import { listInstalledServices } from "@/chat/services";
import { deleteMeta, getActiveSourceName, getMeta, setMeta } from "@/db";
import { notifyDenied, speechNative } from "@/dictation/useDictation";
import { haptics } from "@/haptics";
import {
  aiStatusLine,
  connectionsLine,
  nextStep,
  onboardingSteps,
  prevStep,
  SETUP_PENDING_KEY,
  SETUP_SHOWN_KEY,
  SETUP_STEP_KEY,
  setupStartStep,
  setupSteps,
  voiceStatusLine,
  type OnboardingStep,
} from "@/lib/first-run-setup";
import { PINNABLE, setPinnedTool, usePinnedTool, WORKSPACE_TOOLS, type ToolId } from "@/lib/workspace-tools";
import { useTheme, type as typeScale } from "@/theme";
import { useNaturalVoiceDownload } from "@/voice/natural-voice";
import { setVoiceConversations, useNaturalVoice, useVoiceConversations, voiceConversationsSupported } from "@/voice/voice-settings";

/**
 * The second half of the iPhone first-run flow, full screen, right after the
 * first workspace opens on this phone: the AI for chat, tools and a pinned
 * view, voice (only on builds that have it), then a summary. Each step links to
 * the existing settings screen for the detail and can be skipped; nothing here
 * downloads or turns anything on without a tap. The progress stack carries on
 * from the welcome and workspace steps, so it reads as one flow.
 *
 * `app/index.tsx` sends a launch here while setup is still owed (see
 * `src/lib/first-run-setup.ts`), so closing the app midway picks it up again.
 * Finishing, or Skip setup on any step, marks it done and opens the app.
 *
 * Settings › Set up Cairn › Run setup again opens it with `?replay=1`: the same
 * steps from the start, closed with Close or Done back to where they were,
 * leaving the first-run bookkeeping alone.
 */
export default function OnboardingScreen() {
  const t = useTheme();
  const router = useRouter();
  const replay = useLocalSearchParams<{ replay?: string }>().replay === "1";
  const aiStyles = useAiSettingsStyles();
  const all = useMemo(() => onboardingSteps({ voice: voiceConversationsSupported }), []);
  const setup = useMemo(() => setupSteps({ voice: voiceConversationsSupported }), []);
  const [step, setStepState] = useState<OnboardingStep>(() => {
    try {
      return setupStartStep({ steps: setup, saved: replay ? null : getMeta(SETUP_STEP_KEY), replay });
    } catch {
      return setup[0];
    }
  });
  // Remember the step, so closing the app midway picks up here. A replay isn't resumed.
  const setStep = (s: OnboardingStep) => {
    setStepState(s);
    if (replay) return;
    try {
      setMeta(SETUP_STEP_KEY, s);
    } catch {
      // Not saved: a relaunch starts setup from the first step. Harmless.
    }
  };

  const [pref, setPref] = useState(getProviderPref);
  const [aiLine, setAiLine] = useState("Checking…");
  const [toolsLine, setToolsLine] = useState("");
  const pinned = usePinnedTool();
  const voiceOn = useVoiceConversations();
  const natural = useNaturalVoice();
  const download = useNaturalVoiceDownload();
  const [asking, setAsking] = useState(false);

  // Re-read when coming back from the provider and tools screens.
  useFocusEffect(
    useCallback(() => {
      let live = true;
      setToolsLine(connectionsLine([...listInstalledMcpServers(), ...listInstalledServices()].map((c) => c.name)));
      const current = getProviderPref();
      setPref(current);
      void isOpenAIConfigured()
        .catch(() => false)
        .then((configured) => {
          if (live) setAiLine(aiStatusLine({ pref: current, configured, name: getActiveProvider()?.name, model: getOpenAIModel() }));
        });
      return () => {
        live = false;
      };
    }, []),
  );

  const go = (href: string) => {
    haptics.selection();
    router.push(href as Href);
  };
  const next = () => {
    const n = nextStep(setup, step);
    if (n) setStep(n);
  };
  const back = prevStep(setup, step);
  const finish = () => {
    if (replay) {
      haptics.success();
      if (router.canGoBack()) router.back();
      else router.replace("/projects" as Href);
      return;
    }
    try {
      setMeta(SETUP_SHOWN_KEY, "1");
      deleteMeta(SETUP_PENDING_KEY);
      deleteMeta(SETUP_STEP_KEY);
    } catch {
      // Not saved: setup shows once more on the next launch. Harmless.
    }
    haptics.success();
    router.replace("/projects" as Href);
  };

  const toggleApple = () => {
    const nextPref = pref === "apple" ? "openai" : "apple";
    haptics.selection();
    setProviderPref(nextPref);
    setPref(nextPref);
    void isOpenAIConfigured()
      .catch(() => false)
      .then((configured) => setAiLine(aiStatusLine({ pref: nextPref, configured, name: getActiveProvider()?.name, model: getOpenAIModel() })));
  };

  const turnOnVoice = async () => {
    setAsking(true);
    try {
      if (!setVoiceConversations(true)) toast.warning("Couldn't save that setting. It will reset when Cairn restarts.");
      if (speechNative) {
        let perm = await speechNative.getPermissionsAsync();
        if (!perm.granted) perm = await speechNative.requestPermissionsAsync();
        if (!perm.granted) notifyDenied();
      }
    } catch {
      // Asking again happens the first time they tap Talk in Chat.
    } finally {
      setAsking(false);
    }
  };

  const skipLabel = replay ? "Close" : "Skip setup";
  const frame = { steps: all, step, screenKey: step, onBack: back ? () => setStep(back) : undefined };
  const pinTitle = pinned ? WORKSPACE_TOOLS[pinned].title : null;

  if (step === "ai") {
    return (
      <OnboardingFrame
        {...frame}
        title="Choose the AI for chat"
        subtitle="Chat reads, drafts and edits your notes with the model you pick. You can change it any time."
        onSkip={finish}
        skipLabel={skipLabel}
        primary={{ label: "Continue", onPress: next }}
      >
        <ChoiceCard
          icon={<Server size={20} color={t.accent} />}
          title="Add a provider"
          detail="OpenAI, Anthropic, OpenRouter, a model on your computer and more. Keys stay in this iPhone's keychain."
          onPress={() => go("/settings/providers")}
        />
        <ChoiceCard icon={<Cpu size={20} color={t.accent} />} title="Provider and model" detail={aiLine} onPress={() => go("/settings/model")} />
        {isAppleProviderAvailable() ? (
          <ChoiceCard
            role="radio"
            selected={pref === "apple"}
            icon={<Sparkles size={20} color={t.accent} />}
            title="Apple Intelligence"
            detail={
              isAppleServerProviderAvailable()
                ? "Runs on Apple's Private Cloud Compute, with no key needed"
                : "Runs on this iPhone, with no key needed"
            }
            onPress={toggleApple}
          />
        ) : null}
      </OnboardingFrame>
    );
  }

  if (step === "tools") {
    return (
      <OnboardingFrame
        {...frame}
        title="Connect your tools"
        subtitle="Let chat reach GitHub, Linear, Notion and more, and keep one view a tap away."
        onSkip={finish}
        skipLabel={skipLabel}
        primary={{ label: "Continue", onPress: next }}
      >
        <ChoiceCard icon={<Wrench size={20} color={t.accent} />} title="Connect tools" detail={toolsLine} onPress={() => go("/settings/tools")} />
        <Text style={[styles.overline, { color: t.textTertiary }]}>Pin a view above the tab bar</Text>
        <View style={styles.group} accessibilityRole="radiogroup" accessibilityLabel="Pinned view">
          {([null, ...PINNABLE] as (ToolId | null)[]).map((id) => (
            <ChoiceCard
              key={id ?? "none"}
              role="radio"
              selected={pinned === id}
              icon={<Pin size={18} color={pinned === id ? t.accent : t.textSecondary} />}
              title={id ? WORKSPACE_TOOLS[id].title : "None"}
              detail={id ? WORKSPACE_TOOLS[id].blurb : undefined}
              onPress={() => setPinnedTool(id)}
            />
          ))}
        </View>
      </OnboardingFrame>
    );
  }

  if (step === "voice") {
    return (
      <OnboardingFrame
        {...frame}
        title="Talk to Cairn"
        subtitle="Have a conversation with your notes hands-free, with the screen locked or AirPods in."
        onSkip={finish}
        skipLabel={skipLabel}
        primary={voiceOn ? { label: "Continue", onPress: next } : { label: "Turn on voice", busy: asking, onPress: () => void turnOnVoice() }}
        secondary={voiceOn ? undefined : { label: "Not now", onPress: next }}
      >
        {voiceOn ? <VoiceSettings styles={aiStyles} /> : null}
        <InfoRow icon={<AudioLines size={20} color={t.accent} />} title="Ask Siri" detail="Say “Talk to Cairn”" />
        <InfoRow icon={<Smartphone size={20} color={t.accent} />} title="Or use the Action button" detail="Settings › Action Button › Shortcut › Cairn" />
      </OnboardingFrame>
    );
  }

  const voiceLine = voiceStatusLine({ supported: voiceConversationsSupported, on: voiceOn, naturalVoice: natural && download.state === "ready" });
  return (
    <OnboardingFrame
      {...frame}
      title="You're all set"
      subtitle="Change any of this later in Settings › Set up Cairn."
      primary={{ label: replay ? "Done" : "Start using Cairn", onPress: finish }}
    >
      <InfoRow icon={<FolderCheck size={20} color={t.accent} />} title="Workspace" detail={getActiveSourceName() ?? "Your workspace"} />
      <InfoRow icon={<Sparkles size={20} color={t.accent} />} title="AI" detail={aiLine} />
      <InfoRow icon={<Wrench size={20} color={t.accent} />} title="Tools" detail={pinTitle ? `${toolsLine} Pinned: ${pinTitle}.` : toolsLine} />
      {voiceConversationsSupported ? <InfoRow icon={<AudioLines size={20} color={t.accent} />} title="Voice" detail={voiceLine} /> : null}
    </OnboardingFrame>
  );
}

const styles = StyleSheet.create({
  group: { gap: 10 },
  overline: { ...typeScale.overline, marginTop: 8 },
});
