import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { Check, Play } from "lucide-react-native";

import { useAiSettingsStyles, type AiSettingsStyles } from "@/components/ai-settings/styles";
import { ModalSafeView } from "@/components/ModalSafeView";
import { toast } from "@/components/Toast";
import { haptics } from "@/haptics";
import { useEdgePad } from "@/lib/use-edge-pad";
import { useTheme } from "@/theme";
import { useNaturalVoiceDownload } from "@/voice/natural-voice";
import { NATURAL_VOICES, naturalVoiceName } from "@/voice/phonon-voices";
import { previewVoice } from "@/voice/preview";
import { setNaturalVoice, setVoiceId, useNaturalVoice, useVoiceId } from "@/voice/voice-settings";

/** Stands for the iPhone's built-in voice in the "which sample is playing" state. */
const BUILT_IN = "built-in";

function warnIfNotSaved(saved: boolean): void {
  if (!saved) toast.warning("Couldn't save that setting. It will reset when Cairn restarts.");
}

/** One choice in the voice list: tap the name to use it, the triangle to hear it. */
function VoiceRow(props: {
  styles: AiSettingsStyles;
  name: string;
  detail: string;
  label: string;
  selected: boolean;
  playing: boolean;
  onSelect: () => void;
  onPlay: () => void;
}) {
  const t = useTheme();
  const { styles, name, selected } = props;
  return (
    <View style={[styles.navRow, selected && styles.themeRowActive]}>
      <Pressable
        style={styles.navRowMain}
        onPress={() => {
          haptics.selection();
          props.onSelect();
        }}
        accessibilityRole="radio"
        accessibilityState={{ checked: selected }}
        accessibilityLabel={props.label}
      >
        <Text style={styles.navRowTitle}>{name}</Text>
        <Text style={styles.navRowSub}>{props.detail}</Text>
      </Pressable>
      {selected ? <Check size={16} color={t.accent} /> : null}
      <Pressable onPress={props.onPlay} hitSlop={12} accessibilityRole="button" accessibilityLabel={`Play a sample of ${name}`}>
        {props.playing ? <ActivityIndicator size="small" color={t.accent} /> : <Play size={18} color={t.accent} />}
      </Pressable>
    </View>
  );
}

/** Settings, Voice: which voice speaks in voice conversations, with a sample of each. */
export default function VoiceSettingsScreen() {
  const t = useTheme();
  const styles = useAiSettingsStyles();
  const edge = useEdgePad(18);
  const natural = useNaturalVoice();
  const voice = useVoiceId();
  const installed = useNaturalVoiceDownload().state === "ready";
  const usingNatural = installed && natural;
  /** The voice whose sample is being made or played. */
  const [playing, setPlaying] = useState<string | null>(null);
  const playRequest = useRef(0);
  const play = (id: string) => {
    haptics.selection();
    setPlaying(id);
    const request = ++playRequest.current;
    previewVoice(id === BUILT_IN ? null : id)
      .catch((e: unknown) => toast.warning(e instanceof Error ? e.message : "Couldn't play the sample."))
      .finally(() => {
        // The same voice may have been asked for again since.
        if (request === playRequest.current) setPlaying(null);
      });
  };

  return (
    <ModalSafeView backgroundColor={t.surface}>
      <ScrollView style={styles.body} contentContainerStyle={[styles.bodyContent, edge]} contentInsetAdjustmentBehavior="automatic">
        <View style={styles.list} accessibilityRole="radiogroup" accessibilityLabel="Voice">
          <VoiceRow
            styles={styles}
            name="iPhone voice"
            detail="Built in. For a better one, download a Premium voice in iPhone Settings → Accessibility → Read & Speak (Spoken Content on iOS 18) → Voices."
            label="iPhone voice, built in"
            selected={!usingNatural}
            playing={playing === BUILT_IN}
            onSelect={() => warnIfNotSaved(setNaturalVoice(false))}
            onPlay={() => play(BUILT_IN)}
          />
          {installed ? (
            <>
              <Text style={styles.sectionLabel}>NATURAL VOICES</Text>
              {NATURAL_VOICES.map((v) => (
                <VoiceRow
                  key={v.id}
                  styles={styles}
                  name={v.id}
                  detail={`${v.gender === "female" ? "Female" : "Male"}, ${v.accent}`}
                  label={naturalVoiceName(v)}
                  selected={usingNatural && v.id === voice}
                  playing={playing === v.id}
                  onSelect={() => {
                    const savedVoice = setVoiceId(v.id);
                    warnIfNotSaved(setNaturalVoice(true) && savedVoice);
                  }}
                  onPlay={() => play(v.id)}
                />
              ))}
            </>
          ) : (
            <Text style={styles.navRowSub}>Download the natural voice in AI settings to get 25 more.</Text>
          )}
        </View>
      </ScrollView>
    </ModalSafeView>
  );
}
