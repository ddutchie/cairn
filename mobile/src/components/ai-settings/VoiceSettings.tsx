import { Pressable, Switch, Text, View } from "react-native";
import { useRouter, type Href } from "expo-router";
import { AudioLines, ChevronRight } from "lucide-react-native";

import { toast } from "@/components/Toast";
import { haptics } from "@/haptics";
import { useTheme } from "@/theme";
import { PhononTts } from "@modules/phonon-tts";
import {
  downloadNaturalVoice,
  NATURAL_VOICE_MB,
  removeNaturalVoice,
  useNaturalVoiceDownload,
} from "@/voice/natural-voice";
import {
  setNaturalVoice,
  setVoiceConversations,
  useNaturalVoice,
  useVoiceConversations,
  useVoiceId,
  voiceConversationsSupported,
} from "@/voice/voice-settings";
import type { AiSettingsStyles } from "./styles";


function warnIfNotSaved(saved: boolean): void {
  if (!saved) toast.warning("Couldn't save that setting. It will reset when Cairn restarts.");
}

/**
 * Voice conversation switches for the AI settings hub, iPhone only. Voice is off
 * by default; once it's on, it speaks with the iPhone's voice or a downloaded
 * natural one.
 */
export function VoiceSettings({ styles }: { styles: AiSettingsStyles }) {
  const t = useTheme();
  const router = useRouter();
  const on = useVoiceConversations();
  const natural = useNaturalVoice();
  const voice = useVoiceId();
  const download = useNaturalVoiceDownload();
  const installed = download.state === "ready";
  const usingNatural = installed && natural;
  const get = () => {
    haptics.selection();
    void downloadNaturalVoice().then((ok) => {
      if (ok) warnIfNotSaved(setNaturalVoice(true));
    });
  };
  if (!voiceConversationsSupported) return null;
  return (
    <>
      <View style={styles.navRow}>
        <AudioLines size={16} color={t.textSecondary} />
        <View style={styles.navRowMain}>
          <Text style={styles.navRowTitle}>Voice conversations</Text>
          <Text style={styles.navRowSub}>
            Adds a Talk button to Chat. Talk with Cairn hands-free, with the screen locked or AirPods
            in. New and still being tried on real phones.
          </Text>
        </View>
        <Switch
          value={on}
          onValueChange={(v) => {
            haptics.selection();
            warnIfNotSaved(setVoiceConversations(v));
          }}
          accessibilityLabel="Voice conversations"
        />
      </View>
      {on && PhononTts ? (
        <View style={styles.navRow}>
          <AudioLines size={16} color={t.textSecondary} />
          <View style={styles.navRowMain}>
            <Text style={styles.navRowTitle}>Natural voice</Text>
            <Text style={styles.navRowSub}>
              {installed
                ? "Downloaded. Lifelike voices that run on this iPhone."
                : download.state === "downloading"
                  ? download.progress < 95
                    ? `Downloading… ${download.progress}%. Keep Cairn open.`
                    : "Getting the voice ready for this iPhone. Keep Cairn open."
                  : download.state === "error"
                    ? `Couldn't download: ${download.error}`
                    : `A lifelike voice that runs on this iPhone. ${NATURAL_VOICE_MB} MB download.`}
            </Text>
            {installed ? (
              <Pressable
                onPress={() => {
                  haptics.selection();
                  warnIfNotSaved(setNaturalVoice(false));
                  removeNaturalVoice();
                }}
                hitSlop={8}
                accessibilityRole="button"
              >
                <Text style={[styles.navRowSub, { color: t.accent, marginTop: 6 }]}>Remove download</Text>
              </Pressable>
            ) : null}
          </View>
          {!installed && download.state !== "downloading" ? (
            <Pressable onPress={get} hitSlop={8} accessibilityRole="button" accessibilityLabel="Download natural voice">
              <Text style={[styles.navRowTitle, { color: t.accent }]}>
                {download.state === "error" ? "Try again" : "Download"}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {on ? (
        <Pressable
          style={styles.navRow}
          onPress={() => {
            haptics.selection();
            router.push("/settings/voice" as Href);
          }}
          accessibilityRole="button"
        >
          <AudioLines size={16} color={t.textSecondary} />
          <View style={styles.navRowMain}>
            <Text style={styles.navRowTitle}>Voice</Text>
            <Text style={styles.navRowSub}>{usingNatural ? voice : "iPhone voice"}</Text>
          </View>
          <ChevronRight size={18} color={t.textTertiary} />
        </Pressable>
      ) : null}
    </>
  );
}
