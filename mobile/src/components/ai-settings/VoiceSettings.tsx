import { Pressable, Switch, Text, View } from "react-native";
import { AudioLines } from "lucide-react-native";

import { haptics } from "@/haptics";
import { useTheme } from "@/theme";
import { KokoroTts } from "@modules/kokoro-tts";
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
  voiceConversationsSupported,
} from "@/voice/voice-settings";
import type { AiSettingsStyles } from "./styles";


/**
 * Voice conversation switches for the AI settings hub, iPhone only. Voice is off
 * by default; once it's on, the natural voice can be downloaded and switched on.
 */
export function VoiceSettings({ styles }: { styles: AiSettingsStyles }) {
  const t = useTheme();
  const on = useVoiceConversations();
  const natural = useNaturalVoice();
  const download = useNaturalVoiceDownload();
  const installed = download.state === "ready";
  const get = () => {
    haptics.selection();
    void downloadNaturalVoice().then((ok) => {
      if (ok) setNaturalVoice(true);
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
            setVoiceConversations(v);
          }}
          accessibilityLabel="Voice conversations"
        />
      </View>
      {on && KokoroTts ? (
        <View style={styles.navRow}>
          <AudioLines size={16} color={t.textSecondary} />
          <View style={styles.navRowMain}>
            <Text style={styles.navRowTitle}>Natural voice</Text>
            <Text style={styles.navRowSub}>
              {installed
                ? "Speak replies with a lifelike voice that runs on this iPhone, instead of the system voice."
                : download.state === "downloading"
                  ? `Downloading… ${download.progress}%. Keep Cairn open.`
                  : download.state === "error"
                    ? `Couldn't download: ${download.error}`
                    : `A lifelike voice that runs on this iPhone. ${NATURAL_VOICE_MB} MB download.`}
            </Text>
            {installed ? (
              <Pressable
                onPress={() => {
                  haptics.selection();
                  setNaturalVoice(false);
                  removeNaturalVoice();
                }}
                hitSlop={8}
                accessibilityRole="button"
              >
                <Text style={[styles.navRowSub, { color: t.accent, marginTop: 6 }]}>Remove download</Text>
              </Pressable>
            ) : null}
          </View>
          {installed ? (
            <Switch
              value={natural}
              onValueChange={(v) => {
                haptics.selection();
                setNaturalVoice(v);
              }}
              accessibilityLabel="Natural voice"
            />
          ) : download.state !== "downloading" ? (
            <Pressable onPress={get} hitSlop={8} accessibilityRole="button" accessibilityLabel="Download natural voice">
              <Text style={[styles.navRowTitle, { color: t.accent }]}>
                {download.state === "error" ? "Try again" : "Download"}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </>
  );
}
