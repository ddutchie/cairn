import { useState } from "react";
import { Switch, Text, View } from "react-native";
import { AudioLines } from "lucide-react-native";

import { haptics } from "@/haptics";
import { useTheme } from "@/theme";
import { isNaturalVoiceInstalled } from "@/voice/natural-voice";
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
 * by default; the natural voice row shows only once the converted Kokoro model
 * has been copied onto the phone.
 */
export function VoiceSettings({ styles }: { styles: AiSettingsStyles }) {
  const t = useTheme();
  const on = useVoiceConversations();
  const natural = useNaturalVoice();
  const [installed] = useState(() => isNaturalVoiceInstalled());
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
      {on && installed ? (
        <View style={styles.navRow}>
          <AudioLines size={16} color={t.textSecondary} />
          <View style={styles.navRowMain}>
            <Text style={styles.navRowTitle}>Natural voice</Text>
            <Text style={styles.navRowSub}>Speak replies with the Kokoro voice on this phone instead of the system voice.</Text>
          </View>
          <Switch
            value={natural}
            onValueChange={(v) => {
              haptics.selection();
              setNaturalVoice(v);
            }}
            accessibilityLabel="Natural voice"
          />
        </View>
      ) : null}
    </>
  );
}
