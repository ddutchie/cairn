import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, Switch, Text, View } from "react-native";
import { AudioLines, Check, Play } from "lucide-react-native";

import { toast } from "@/components/Toast";
import { haptics } from "@/haptics";
import { useTheme } from "@/theme";
import { KokoroTts } from "@modules/kokoro-tts";
import { KOKORO_VOICES, kokoroVoiceName } from "@cairn/shared/voice/kokoro";
import {
  downloadNaturalVoice,
  NATURAL_VOICE_MB,
  removeNaturalVoice,
  useNaturalVoiceDownload,
} from "@/voice/natural-voice";
import { previewVoice } from "@/voice/preview";
import {
  setKokoroVoice,
  setNaturalVoice,
  setVoiceConversations,
  useKokoroVoice,
  useNaturalVoice,
  useVoiceConversations,
  voiceConversationsSupported,
} from "@/voice/voice-settings";
import type { AiSettingsStyles } from "./styles";


function warnIfNotSaved(saved: boolean): void {
  if (!saved) toast.warning("Couldn't save that setting. It will reset when Cairn restarts.");
}

/**
 * Voice conversation switches for the AI settings hub, iPhone only. Voice is off
 * by default; once it's on, the natural voice can be downloaded and switched on.
 */
export function VoiceSettings({ styles }: { styles: AiSettingsStyles }) {
  const t = useTheme();
  const on = useVoiceConversations();
  const natural = useNaturalVoice();
  const voice = useKokoroVoice();
  /** The voice whose sample is being made or played. */
  const [playing, setPlaying] = useState<string | null>(null);
  const playRequest = useRef(0);
  const play = (id: string) => {
    haptics.selection();
    setPlaying(id);
    const request = ++playRequest.current;
    previewVoice(id)
      .catch((e: unknown) => toast.warning(e instanceof Error ? e.message : "Couldn't play the sample."))
      .finally(() => {
        // The same voice may have been asked for again since.
        if (request === playRequest.current) setPlaying(null);
      });
  };
  const download = useNaturalVoiceDownload();
  const installed = download.state === "ready";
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
          {installed ? (
            <Switch
              value={natural}
              onValueChange={(v) => {
                haptics.selection();
                warnIfNotSaved(setNaturalVoice(v));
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
      {on && installed && natural ? (
        <View style={styles.list} accessibilityRole="radiogroup" accessibilityLabel="Voice">
          <Text style={styles.sectionLabel}>VOICE</Text>
          {KOKORO_VOICES.map((v) => (
            <View key={v.id} style={[styles.navRow, v.id === voice && styles.themeRowActive]}>
              <Pressable
                style={styles.navRowMain}
                onPress={() => {
                  haptics.selection();
                  warnIfNotSaved(setKokoroVoice(v.id));
                }}
                accessibilityRole="radio"
                accessibilityState={{ checked: v.id === voice }}
                accessibilityLabel={kokoroVoiceName(v)}
              >
                <Text style={styles.navRowTitle}>{v.label}</Text>
                <Text style={styles.navRowSub}>
                  {v.gender === "female" ? "Female" : "Male"}, {v.accent}
                </Text>
              </Pressable>
              {v.id === voice ? <Check size={16} color={t.accent} /> : null}
              <Pressable
                onPress={() => play(v.id)}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel={`Play a sample of ${v.label}`}
              >
                {playing === v.id ? <ActivityIndicator size="small" color={t.accent} /> : <Play size={18} color={t.accent} />}
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
}
