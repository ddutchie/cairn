/**
 * A voice conversation on iPhone, driving the same shared voice machine as the
 * desktop (`@cairn/shared/voice/session-machine`) against the mobile agent loop.
 *
 * - Listening: the phone's speech recognizer (the same one dictation uses, with
 *   its vocabulary and on-device preference) runs for the whole session inside
 *   the voice-chat audio session, so Apple's echo cancellation keeps Cairn from
 *   hearing itself. `UtteranceTracker` turns its partial results into "started
 *   speaking" and "finished an utterance".
 * - Speaking: the system voice, or Phonon on the phone when the natural voice
 *   is on and installed.
 * - Keeping going with the phone locked: the session holds the microphone, which
 *   the `audio` background mode allows; Mute keeps the microphone open and
 *   ignores what it hears, so iOS doesn't suspend Cairn.
 * - Lock screen: a Live Activity with the status, the current step, Mute and End.
 * - End stops listening and speaking but not the task. Cairn asks iOS for its
 *   extra background time to finish the current step; the chat saves a
 *   checkpoint after every step, so a task iOS cuts off resumes when Cairn opens.
 * - A phone call pauses the session; Cairn tries once to take the audio back
 *   when it ends, and otherwise shows "Paused by your call" until it's opened.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Appearance, AppState } from "react-native";
import { addUserInteractionListener, type LiveActivity } from "expo-widgets";

import { holdBackgroundTime } from "@modules/background-time";
import { VoiceSession, playPcm, speakText } from "@modules/voice-session";
import { VOICE_PROMPT_CONTEXT } from "@cairn/shared/voice/context";
import { isStopCommand } from "@cairn/shared/voice/approvals";
import { loudnessAt, pretendLoudness } from "@cairn/shared/voice/pill";
import { spokenToolLine } from "@cairn/shared/voice/ids";
import { SpeechStream } from "@cairn/shared/voice/sentences";
import { initialVoiceState, stepVoice, type VoiceEffect, type VoiceEvent, type VoicePhase } from "@cairn/shared/voice/session-machine";
import { StatusLineThrottle } from "@cairn/shared/voice/status-lines";
import type { AgentEvent } from "@/chat/agent";
import type { PendingConfirm } from "@/chat/confirm-store";
import { humanizeToolCall, type HumanizeLookup } from "@/chat/humanize-tool";
import { toast } from "@/components/Toast";
import { getCard, getNote, getProject, listEntityNames } from "@/db/queries";
import { deviceLocale, notifyDenied, speechNative, wantOnDevice } from "@/dictation/useDictation";
import { dictationVocabulary } from "@/dictation/vocabulary";
import { VOICE_ACTIVITY_END, VOICE_ACTIVITY_MUTE, voiceActivity, type VoiceActivityWidgetProps } from "@/widgets/voice-activity";
import { withActivityLook } from "@/widgets/voice-activity-look";

import { activityProps, type ActivityPause, type VoiceActivityProps } from "./activity-content";
import { confirmCallId, spokenAskFor } from "./asks";
import { EchoReference, UtteranceTracker } from "./endpoint";
import { KeepUp, keepUpLine } from "./keep-up";
import { isNaturalVoiceInstalled, synthesizeNatural, unloadNaturalVoice } from "./natural-voice";
import { NATURAL_SAMPLE_RATE } from "./phonon-voices";
import { setConversationRunning } from "./preview";
import { RecognizerRetry } from "./recognizer-retry";
import { sayNames } from "./say-names";
import { getNaturalVoice, getVoiceId } from "./voice-settings";

/** What the chat screen does for the voice session. */
export interface VoiceHost {
  /** Send what the user said, with the voice context for the model (queued while a turn runs). */
  sendPrompt: (text: string, context: string) => void;
  /** Stop the running turn ("stop" said on its own). */
  abortTurn: () => void;
  /** Cancel the open confirmation card (a spoken no). */
  cancelConfirm: () => void;
}

export interface VoiceSessionApi {
  active: boolean;
  /** The same status and step lines the lock screen shows. */
  display: VoiceActivityProps;
  phase: VoicePhase;
  muted: boolean;
  /** Why the session is paused (a phone call), if it is. */
  paused: ActivityPause | null;
  error: string | null;
  start: () => Promise<void>;
  end: () => void;
  toggleMute: () => void;
  /** Cut Cairn off mid-sentence; the reply carries on in the thread. */
  interrupt: () => void;
  /** How loud it is right now (0..1): Cairn's voice while it speaks, the microphone otherwise. */
  level: () => number;
  /** Whether a turn started while voice was on (the chat checkpoints those). */
  isVoiceTurn: () => boolean;
  /** The chat calls these as its turn runs. */
  turnStarted: () => void;
  agentEvent: (e: AgentEvent) => void;
  turnEnded: (ok: boolean) => void;
  /** Take a paused task off the lock screen (it was dismissed, finished, or no longer fits the chat). */
  clearPaused: () => void;
}

const TICK_MS = 200;
/** How long after End a running task keeps going before the lock screen says it paused (iOS gives about 30 s). */
const END_GRACE_MS = 25_000;
const SPEECH_RATE = 1;
/** How long after Cairn stops speaking a result can still be its own voice arriving late. */
const ECHO_TAIL_MS = 2_000;

const lookup: HumanizeLookup = {
  noteTitle: (id) => getNote(id)?.title ?? undefined,
  taskTitle: (id) => getCard(id)?.title ?? undefined,
  projectName: (id) => getProject(id)?.name ?? undefined,
};

/**
 * Every id's name, held in memory: speech looks up each long word to see whether it
 * is an id, which is too many database reads to make one at a time. Dropped when a
 * turn starts and after each tool call, so the next lookup reads current names.
 */
let names: Map<string, string> | null = null;
const forgetNames = () => {
  names = null;
};
const nameForId = (id: string) => (names ??= listEntityNames()).get(id);

export function stepLineFor(tool: string, args: unknown): string {
  const record = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  return spokenToolLine(humanizeToolCall(tool, record, undefined, lookup), record, nameForId);
}

export function useVoiceSession(host: VoiceHost, pendingConfirm: PendingConfirm | null): VoiceSessionApi {
  const [phase, setPhase] = useState<VoicePhase>("off");
  const [muted, setMuted] = useState(false);
  const [paused, setPaused] = useState<ActivityPause | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [steps, setSteps] = useState(0);
  const [stepLine, setStepLine] = useState<string | null>(null);
  const [turnRunning, setTurnRunning] = useState(false);
  /** Voice ended while a task was running, and it is still finishing its step in the background. */
  const [finishing, setFinishing] = useState(false);

  const hostRef = useRef(host);
  useEffect(() => {
    hostRef.current = host;
  }, [host]);

  const machine = useRef(initialVoiceState());
  const active = useRef(false);
  const mutedRef = useRef(false);
  const pausedRef = useRef<ActivityPause | null>(null);
  const tracker = useRef(new UtteranceTracker());
  /** Recognizer is between utterances: ignore results until it has restarted. */
  const restarting = useRef(false);
  const recognizing = useRef(false);
  /** A start is on its way (it awaits the on-device check first). */
  const starting = useRef(false);
  const restartTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retry = useRef(new RecognizerRetry());
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Bumped by stop-playback; pieces from before it don't count as finished sentences. */
  const playGen = useRef(0);
  /** Settles once the sentence before has been handed to the player (or, for the system voice, spoken). */
  const playChain = useRef<Promise<unknown>>(Promise.resolve());
  /** Settles once the sentence before has been heard to the end. */
  const lastPlayed = useRef<Promise<unknown>>(Promise.resolve());
  /** When the sentence before was heard to the end (null while it's still to come), for the keep-up log. */
  const lastDone = useRef<{ at: number | null }>({ at: 0 });
  const echo = useRef(new EchoReference());
  /** What is playing, for the animation. `samples` is null for the system voice, which can't be measured. */
  const sounding = useRef<{ samples: Float32Array | null; at: number } | null>(null);
  const micLevel = useRef(0);
  /** When Cairn last stopped speaking: the recognizer can still be catching up on its voice. */
  const spokeUntil = useRef(0);
  /** The utterance being heard started while the machine wasn't taking speech. */
  const unheard = useRef(false);
  /** Headphones went away mid-reply: say nothing more from the loudspeaker until the user talks or they're back. */
  const holdOutput = useRef(false);
  const voiceTurn = useRef(false);
  /** A session start is waiting on permissions: a second tap must not start another. */
  const startingSession = useRef(false);
  const unmounted = useRef(false);
  const activity = useRef<LiveActivity<VoiceActivityWidgetProps> | null>(null);
  const releaseTime = useRef<(() => void) | null>(null);
  const endTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speech = useRef(new SpeechStream({ nameForId }));
  /** How well the natural voice kept up with the reply, for the development console. */
  const keepUp = useRef(new KeepUp());
  const throttle = useRef(new StatusLineThrottle());
  const turnRunningRef = useRef(false);
  const stepsRef = useRef(0);

  // ── Speaking ────────────────────────────────────────────────────────────────

  const say = useCallback((text: string, gen: number): Promise<boolean> => {
    // Nothing may play: headphones went away, or a call has the audio.
    const silenced = () => holdOutput.current || pausedRef.current === "call";
    if (silenced()) return Promise.resolve(false);
    // Called as this sentence's playback begins, unless it has been cut off since.
    const started = (samples: Float32Array | null = null) => {
      if (gen !== playGen.current) return;
      echo.current.started(text);
      sounding.current = { samples, at: Date.now() };
    };
    const prevPlayed = lastPlayed.current;
    if (getNaturalVoice() && isNaturalVoiceInstalled()) {
      const askedAt = Date.now();
      const pcm = synthesizeNatural(
        sayNames(text),
        getVoiceId(),
        () => gen !== playGen.current,
        (audioMs, madeMs) => keepUp.current.made(audioMs, madeMs, AppState.currentState !== "active"),
      ).catch(() => null);
      // Whether the player was already quiet when this sentence was asked for: a wait then is
      // the model's, not the voice's, so only a sentence before still to finish can show a gap.
      const prevDone = lastDone.current;
      const prevAlreadyDone = prevDone.at !== null;
      const thisDone: { at: number | null } = { at: null };
      lastDone.current = thisDone;
      const prevHanded = playChain.current;
      let markHanded = () => {};
      const handed = new Promise<void>((resolve) => (markHanded = resolve));
      // Hand each sentence to the player as soon as it's made, rather than after the one
      // before has finished playing: the player queues them, so there's no gap between
      // sentences while the app is slowed down in the background.
      const played = (async () => {
        try {
          await prevHanded;
          const samples = await pcm;
          // A call may have started while this sentence was being made.
          if (gen !== playGen.current || silenced()) return false;
          if (samples) {
            keepUp.current.handed(askedAt, prevAlreadyDone ? null : prevDone.at, Date.now());
            const done = playPcm(samples, NATURAL_SAMPLE_RATE);
            markHanded();
            void prevPlayed.then(() => started(samples));
            return await done;
          }
          // The system voice doesn't share the player's queue: wait for what's ahead of it,
          // and hold the next sentence back until it has spoken.
          await prevPlayed;
          if (gen !== playGen.current || silenced()) return false;
          started();
          return await speakText(sayNames(text), SPEECH_RATE);
        } finally {
          markHanded();
          thisDone.at = Date.now();
        }
      })();
      playChain.current = handed;
      lastPlayed.current = played.catch(() => undefined);
      return played;
    }
    void prevPlayed.then(() => started());
    lastDone.current = { at: 0 };
    const spoken = speakText(sayNames(text), SPEECH_RATE);
    lastPlayed.current = spoken.catch(() => undefined);
    return spoken;
  }, []);

  const dispatchRef = useRef<(event: VoiceEvent) => void>(() => {});

  const apply = useCallback(
    (effect: VoiceEffect) => {
      switch (effect.type) {
        case "begin-recording":
        case "end-recording":
          // The recognizer runs the whole session; the transcript arrives with the utterance.
          break;
        case "prompt":
          hostRef.current.sendPrompt(effect.text, VOICE_PROMPT_CONTEXT);
          break;
        case "abort-turn":
          hostRef.current.abortTurn();
          break;
        case "speak": {
          const gen = playGen.current;
          void say(effect.text, gen).finally(() => {
            // A cut-off piece was already cleared.
            if (gen !== playGen.current) return;
            dispatchRef.current({ type: "sentence-done" });
          });
          break;
        }
        case "stop-playback":
          playGen.current += 1;
          echo.current.clear();
          sounding.current = null;
          playChain.current = Promise.resolve();
          lastPlayed.current = Promise.resolve();
          lastDone.current = { at: 0 };
          VoiceSession?.stopSpeaking();
          break;
        case "respond-approval":
          // Cards on the phone only ever take a spoken no (see asks.ts).
          if (!effect.approved) hostRef.current.cancelConfirm();
          break;
      }
    },
    [say],
  );

  const dispatch = useCallback(
    (event: VoiceEvent) => {
      const result = stepVoice(machine.current, event, { cardAction: "tap" });
      if (machine.current.phase === "speaking" && result.state.phase !== "speaking") spokeUntil.current = Date.now();
      machine.current = result.state;
      setPhase(result.state.phase);
      for (const effect of result.effects) apply(effect);
    },
    [apply],
  );
  useEffect(() => {
    dispatchRef.current = dispatch;
  }, [dispatch]);

  // ── Listening ───────────────────────────────────────────────────────────────

  // The machine holds "hearing" until the utterance ends. When the words we were
  // tracking are thrown away (mute, the recognizer restarting), close it with an
  // empty utterance so it goes back to listening.
  const dropHearing = useCallback(() => {
    if (machine.current.phase !== "hearing") return;
    dispatchRef.current({ type: "speech-end" });
    dispatchRef.current({ type: "transcript", text: "" });
  }, []);

  // A finished utterance. One that began while Cairn was still asking about a card was not
  // taken, so it isn't sent as a new request; "stop" on its own always counts.
  const heardUtterance = useCallback((text: string) => {
    const ignored = unheard.current && !isStopCommand(text);
    unheard.current = false;
    if (ignored) return;
    dispatchRef.current({ type: "speech-end" });
    dispatchRef.current({ type: "transcript", text });
  }, []);

  const startRecognizer = useCallback(async () => {
    if (!speechNative || !active.current || pausedRef.current) return;
    // Starting a recognizer that is already running resets it, and the reset ends it, which
    // would start it again: start only when it has stopped.
    if (recognizing.current || starting.current) return;
    starting.current = true;
    const lang = deviceLocale();
    const onDevice = await wantOnDevice(lang).finally(() => {
      starting.current = false;
    });
    if (!active.current || pausedRef.current || recognizing.current) return;
    dropHearing();
    tracker.current.reset();
    restarting.current = false;
    try {
      speechNative.start({
        lang,
        interimResults: true,
        continuous: true,
        addsPunctuation: true,
        requiresOnDeviceRecognition: onDevice,
        contextualStrings: dictationVocabulary(),
        iosTaskHint: "dictation",
        volumeChangeEventOptions: { enabled: true, intervalMillis: 100 },
        // Share the voice session's setup rather than replacing it.
        iosCategory: { category: "playAndRecord", categoryOptions: ["defaultToSpeaker", "allowBluetooth"], mode: "voiceChat" },
        iosVoiceProcessingEnabled: true,
      });
      recognizing.current = true;
    } catch {
      recognizing.current = false;
      setError("Cairn couldn't start listening. End voice and try again.");
    }
  }, [dropHearing]);

  const restartRecognizer = useCallback(() => {
    restarting.current = true;
    tracker.current.reset();
    if (restartTimer.current) clearTimeout(restartTimer.current);
    // Its "end" event starts it again. If none comes (it had already stopped), start it here.
    restartTimer.current = setTimeout(() => {
      restartTimer.current = null;
      if (!restarting.current || !active.current) return;
      recognizing.current = false;
      void startRecognizer();
    }, 1500);
    try {
      // Abort, not stop: stop would deliver the same words again as a final result.
      speechNative?.abort();
    } catch {
      recognizing.current = false;
      void startRecognizer();
    }
  }, [startRecognizer]);

  useEffect(() => {
    if (!speechNative) return;
    const native = speechNative;
    const subs = [
      // -2 to 10, and anything below 0 is inaudible.
      native.addListener("volumechange", (ev) => {
        micLevel.current = active.current && !mutedRef.current ? Math.max(0, Math.min(1, ev.value / 8)) : 0;
      }),
      native.addListener("result", (ev) => {
        if (!active.current || restarting.current || pausedRef.current) return;
        // Muted or not, a result means the recognizer is working.
        retry.current.reset();
        if (mutedRef.current) {
          tracker.current.reset();
          dropHearing();
          return;
        }
        const transcript = ev.results[0]?.transcript ?? "";
        const now = Date.now();
        const speaking = machine.current.phase === "speaking";
        const signals = tracker.current.result(transcript, ev.isFinal, now, {
          speaking,
          spoken: echo.current.text,
          // Just after Cairn stops, a result that is only its last sentence is still its own voice.
          trailing: !speaking && now - spokeUntil.current < ECHO_TAIL_MS ? echo.current.text : undefined,
        });
        for (const s of signals) {
          if (s.type === "speech-start") {
            holdOutput.current = false;
            dispatchRef.current({ type: "speech-start" });
            unheard.current = machine.current.phase !== "hearing";
          } else {
            heardUtterance(s.text);
            restartRecognizer();
          }
        }
      }),
      native.addListener("end", () => {
        recognizing.current = false;
        // The recognizer ends after each utterance (we abort it) and on its own after long silences.
        if (!active.current || pausedRef.current) return;
        const wait = retry.current.delay();
        if (wait === null) {
          setError("Speech recognition isn't working right now. End voice and try again.");
        } else if (wait === 0) {
          void startRecognizer();
        } else {
          if (retryTimer.current) clearTimeout(retryTimer.current);
          retryTimer.current = setTimeout(() => {
            retryTimer.current = null;
            void startRecognizer();
          }, wait);
        }
      }),
      native.addListener("error", (ev) => {
        if (!active.current) return;
        retry.current.error(ev.error);
        if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
          notifyDenied();
          setError("Allow microphone and speech recognition to talk to Cairn.");
        }
        // Every error is followed by "end", which restarts it unless it keeps failing.
      }),
    ];
    return () => subs.forEach((s) => s.remove());
  }, [dropHearing, heardUtterance, restartRecognizer, startRecognizer]);

  // Complete an utterance once the words stop changing.
  useEffect(() => {
    if (phase === "off") return;
    const id = setInterval(() => {
      // Paused for a call: whatever was half-heard before it is not a request.
      if (!active.current || mutedRef.current || pausedRef.current) return;
      for (const s of tracker.current.tick(Date.now())) {
        if (s.type !== "utterance") continue;
        heardUtterance(s.text);
        restartRecognizer();
      }
    }, TICK_MS);
    return () => clearInterval(id);
  }, [phase, heardUtterance, restartRecognizer]);

  // ── Lock screen ─────────────────────────────────────────────────────────────

  const props = useMemo(
    () => activityProps({ phase, muted, turnRunning, steps, stepLine, pause: paused, finishing }),
    [phase, muted, turnRunning, steps, stepLine, paused, finishing],
  );
  const propsRef = useRef(props);
  useEffect(() => {
    propsRef.current = props;
    if (!activity.current) return;
    void activity.current.update(withActivityLook(props)).catch(() => {});
  }, [props]);

  // The card is told whether the phone is light or dark, so tell it again when that changes,
  // and on coming back to Cairn in case a change went by while it was in the background.
  useEffect(() => {
    const refresh = () => void activity.current?.update(withActivityLook(propsRef.current)).catch(() => {});
    const appearance = Appearance.addChangeListener(refresh);
    const foreground = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      appearance.remove();
      foreground.remove();
    };
  }, []);

  const endActivity = useCallback((final: VoiceActivityProps) => {
    const current = activity.current;
    activity.current = null;
    if (!current) return;
    // A paused task stays on the lock screen as the reminder to open Cairn; otherwise it goes at once.
    void current.end(final.ended && turnRunningRef.current ? "default" : "immediate", withActivityLook(final)).catch(() => {});
  }, []);

  /** End every voice Live Activity except the live one, including a paused one left by an earlier launch. */
  const endOtherActivities = useCallback(() => {
    let others: LiveActivity<VoiceActivityWidgetProps>[] = [];
    try {
      others = voiceActivity.getInstances();
    } catch {
      return;
    }
    for (const a of others) {
      if (a === activity.current) continue;
      void a.end("immediate").catch(() => {});
    }
  }, []);

  // ── The confirmation card ───────────────────────────────────────────────────

  const askedCard = useRef<number | null>(null);
  const confirmRef = useRef(pendingConfirm);
  /** Tell the machine about the open card, so a spoken no reaches it. */
  const askCard = useCallback(() => {
    const card = confirmRef.current;
    // During a call nothing can be said or heard: the card is read out when voice resumes.
    if (!card || !active.current || pausedRef.current) return;
    const { ask, action, prompt } = spokenAskFor(card);
    dispatchRef.current({ type: "approval-asked", ask, action, prompt });
  }, []);
  useEffect(() => {
    confirmRef.current = pendingConfirm;
    if (pendingConfirm && askedCard.current !== pendingConfirm.id) {
      askedCard.current = pendingConfirm.id;
      askCard();
    } else if (!pendingConfirm && askedCard.current !== null) {
      dispatchRef.current({ type: "approval-resolved", callId: confirmCallId(askedCard.current) });
      askedCard.current = null;
    }
  }, [pendingConfirm, askCard]);

  // ── Session ─────────────────────────────────────────────────────────────────

  const clearEndTimer = () => {
    if (endTimer.current) clearTimeout(endTimer.current);
    endTimer.current = null;
  };

  const releaseBackgroundTime = () => {
    releaseTime.current?.();
    releaseTime.current = null;
  };

  const shutDown = useCallback(() => {
    active.current = false;
    setConversationRunning(false);
    restarting.current = false;
    if (restartTimer.current) clearTimeout(restartTimer.current);
    restartTimer.current = null;
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
    tracker.current.reset();
    dispatchRef.current({ type: "stop" });
    playGen.current += 1;
    echo.current.clear();
    try {
      speechNative?.abort();
    } catch {
      /* not running */
    }
    try {
      VoiceSession?.deactivate();
    } catch {
      /* already inactive */
    }
    unloadNaturalVoice();
  }, []);

  const end = useCallback(() => {
    if (!active.current) return;
    shutDown();
    mutedRef.current = false;
    setMuted(false);
    if (!turnRunningRef.current) {
      pausedRef.current = null;
      setPaused(null);
      endActivity(activityProps({ phase: "off", muted: false, turnRunning: false, steps: 0, stepLine: null, pause: "ended" }));
      return;
    }
    // The task keeps going. iOS gives an app about 30 seconds once it has no audio; after that
    // the lock screen says where it paused, and the saved checkpoint resumes it when Cairn opens.
    pausedRef.current = "ended";
    setPaused("ended");
    setFinishing(true);
    releaseBackgroundTime();
    releaseTime.current = holdBackgroundTime("voice-session-end");
    clearEndTimer();
    endTimer.current = setTimeout(() => {
      endTimer.current = null;
      setFinishing(false);
      endActivity(activityProps({ phase: "off", muted: false, turnRunning: turnRunningRef.current, steps: stepsRef.current, stepLine: null, pause: "ended" }));
      releaseBackgroundTime();
    }, END_GRACE_MS);
  }, [endActivity, shutDown]);

  const start = useCallback(async () => {
    if (active.current || startingSession.current) return;
    setError(null);
    // The voice bar isn't up yet, so a failure to start has to say so itself.
    const fail = (message: string) => {
      setError(message);
      toast.warning(message);
    };
    if (!VoiceSession || !speechNative) {
      fail("Voice conversations need a newer build of Cairn.");
      return;
    }
    startingSession.current = true;
    try {
      let perm = await speechNative.getPermissionsAsync();
      if (!perm.granted) perm = await speechNative.requestPermissionsAsync();
      // The chat closed while iOS was asking.
      if (unmounted.current) return;
      if (!perm.granted) {
        notifyDenied();
        setError("Allow microphone and speech recognition to talk to Cairn.");
        return;
      }
      VoiceSession.activate();
    } catch {
      fail("The microphone is busy. Finish the call or recording, then try again.");
      return;
    } finally {
      startingSession.current = false;
    }
    clearEndTimer();
    releaseBackgroundTime();
    // A paused activity from an earlier session (or an earlier launch) is replaced by this one.
    const earlier = activity.current;
    activity.current = null;
    void earlier?.end("immediate").catch(() => {});
    endOtherActivities();
    setFinishing(false);
    active.current = true;
    setConversationRunning(true);
    mutedRef.current = false;
    pausedRef.current = null;
    holdOutput.current = false;
    setMuted(false);
    setPaused(null);
    tracker.current = new UtteranceTracker();
    retry.current.reset();
    dispatchRef.current({ type: "start", mode: "hands-free", turnRunning: turnRunningRef.current });
    askCard();
    try {
      activity.current = voiceActivity.start(
        withActivityLook(activityProps({ phase: "listening", muted: false, turnRunning: turnRunningRef.current, steps: stepsRef.current, stepLine: null })),
        "cairn://chat",
      );
    } catch {
      // Live Activities off in Settings, or an older build: the session still works.
      activity.current = null;
    }
    await startRecognizer();
  }, [askCard, endOtherActivities, startRecognizer]);

  const toggleMute = useCallback(() => {
    if (!active.current) return;
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    tracker.current.reset();
    if (!next) {
      // The recognizer's task still holds what was said while muted: start a fresh one.
      restartRecognizer();
    } else if (machine.current.phase === "hearing") {
      dropHearing();
      restartRecognizer();
    }
  }, [dropHearing, restartRecognizer]);

  // Mute and End on the lock screen and in the Dynamic Island.
  useEffect(() => {
    const sub = addUserInteractionListener((ev) => {
      if (ev.target === VOICE_ACTIVITY_MUTE) toggleMute();
      else if (ev.target === VOICE_ACTIVITY_END) end();
    });
    return () => sub.remove();
  }, [end, toggleMute]);

  // Phone calls, AirPods coming and going, and audio resets.
  useEffect(() => {
    if (!VoiceSession) return;
    const native = VoiceSession;
    const subs = [
      native.addListener("onInterruption", (e) => {
        if (!active.current) return;
        if (e.phase === "began") {
          pausedRef.current = "call";
          setPaused("call");
          tracker.current.reset();
          dispatchRef.current({ type: "stop" });
          dispatchRef.current({ type: "start", mode: "hands-free", turnRunning: turnRunningRef.current });
          try {
            speechNative?.abort();
          } catch {
            /* stopped by the call already */
          }
          return;
        }
        // Try once to take the audio back; iOS often refuses in the background until Cairn is opened.
        if (native.reactivate()) {
          pausedRef.current = null;
          setPaused(null);
          askCard();
          void startRecognizer();
        }
      }),
      native.addListener("onRouteChange", (e) => {
        if (!active.current) return;
        if (e.headsetLost) {
          // Speech already stopped natively. Run the machine through a heard-nothing
          // utterance, which is how it drops the rest of a reply (it stays in the thread).
          holdOutput.current = true;
          // Words already being tracked belong to the reply that just stopped, not to the user.
          tracker.current.reset();
          dispatchRef.current({ type: "speech-start" });
          dispatchRef.current({ type: "speech-end" });
          dispatchRef.current({ type: "transcript", text: "" });
        } else if (e.headset) {
          holdOutput.current = false;
        }
      }),
      native.addListener("onMediaReset", () => {
        if (!active.current) return;
        try {
          native.activate();
          // The reset may have left the recognizer running on the old audio setup: restart it.
          restartRecognizer();
        } catch {
          end();
        }
      }),
    ];
    return () => subs.forEach((s) => s.remove());
  }, [askCard, end, restartRecognizer, startRecognizer]);

  // Opening Cairn after a call: take the audio back.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => {
      if (st !== "active" || !active.current || pausedRef.current !== "call" || !VoiceSession) return;
      if (VoiceSession.reactivate()) {
        pausedRef.current = null;
        setPaused(null);
        askCard();
        void startRecognizer();
      }
    });
    return () => sub.remove();
  }, [askCard, startRecognizer]);

  // Leaving the chat screen ends the session.
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      clearEndTimer();
      releaseBackgroundTime();
      if (active.current) shutDown();
      endActivity(propsRef.current);
    };
  }, [endActivity, shutDown]);

  // ── The running turn ────────────────────────────────────────────────────────

  const turnStarted = useCallback(() => {
    voiceTurn.current = active.current;
    turnRunningRef.current = true;
    stepsRef.current = 0;
    setTurnRunning(true);
    setSteps(0);
    setStepLine(null);
    forgetNames();
    speech.current = new SpeechStream({ nameForId });
    keepUp.current = new KeepUp();
    throttle.current.reset();
    dispatchRef.current({ type: "turn-start" });
  }, []);

  const agentEvent = useCallback((e: AgentEvent) => {
    // During a call the task carries on, but nothing is said: the reply stays in the thread.
    const quiet = pausedRef.current === "call";
    if (e.type === "text-delta" && e.delta) {
      for (const text of speech.current.push(e.delta)) if (!quiet) dispatchRef.current({ type: "reply-sentence", text });
    } else if (e.type === "tool") {
      // It may have created or renamed something the reply is about to mention.
      forgetNames();
    } else if (e.type === "tool-start" && e.tool) {
      const line = stepLineFor(e.tool, e.args);
      setStepLine(line);
      const spoken = throttle.current.offer(line, Date.now());
      if (spoken && !quiet) dispatchRef.current({ type: "tool-status", text: spoken });
    } else if (e.type === "step" && typeof e.step === "number" && !e.partial) {
      stepsRef.current = e.step;
      setSteps(e.step);
    }
  }, []);

  const turnEnded = useCallback(
    (ok: boolean) => {
      const quiet = pausedRef.current === "call";
      for (const text of speech.current.flush()) if (!quiet) dispatchRef.current({ type: "reply-sentence", text });
      if (__DEV__) {
        // Once the last sentence has played, so its gap (if any) is counted.
        const stats = keepUp.current;
        void lastPlayed.current.then(() => {
          const summary = stats.summary();
          if (summary) console.log(keepUpLine(summary));
        });
      }
      turnRunningRef.current = false;
      voiceTurn.current = false;
      setTurnRunning(false);
      dispatchRef.current({ type: "turn-end", ok });
      // Ended while the task finished its last steps, or a paused task finished after Cairn opened:
      // nothing is paused any more.
      if (!active.current) {
        clearEndTimer();
        pausedRef.current = null;
        setPaused(null);
        setFinishing(false);
        endActivity(activityProps({ phase: "off", muted: false, turnRunning: false, steps: 0, stepLine: null, pause: "ended" }));
        endOtherActivities();
        releaseBackgroundTime();
      }
    },
    [endActivity, endOtherActivities],
  );

  const clearPaused = useCallback(() => {
    if (active.current || turnRunningRef.current) return;
    endOtherActivities();
  }, [endOtherActivities]);

  const isVoiceTurn = useCallback(() => voiceTurn.current, []);

  const interrupt = useCallback(() => {
    if (machine.current.phase !== "speaking") return;
    dispatchRef.current({ type: "interrupt" });
    // Drop whatever the microphone caught of the sentence just cut off.
    restartRecognizer();
  }, [restartRecognizer]);

  const level = useCallback(() => {
    if (machine.current.phase !== "speaking") return micLevel.current;
    const s = sounding.current;
    if (!s) return 0;
    const now = Date.now();
    return s.samples ? loudnessAt(s.samples, NATURAL_SAMPLE_RATE, (now - s.at) / 1000) : pretendLoudness(now / 1000);
  }, []);

  return {
    active: phase !== "off",
    display: props,
    phase,
    muted,
    paused,
    error,
    start,
    end,
    toggleMute,
    interrupt,
    level,
    isVoiceTurn,
    turnStarted,
    agentEvent,
    turnEnded,
    clearPaused,
  };
}
