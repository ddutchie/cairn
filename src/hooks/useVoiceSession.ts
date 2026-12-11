/**
 * Voice mode for one chat thread: microphone in, spoken replies out.
 *
 * Wires the pure session machine (shared/voice/session-machine.ts) to the
 * microphone, the voice activity detector, the sentence player and the chat
 * session's events. What is said goes into the same thread as typed messages,
 * with a little model-only context asking for a short, spoken-style answer.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { sessionClient } from "@/lib/ipc/session";
import { voiceClient } from "@/lib/ipc/voice";
import { errorMessage } from "@/lib/ipc/client";
import { humanizedText } from "@/lib/humanize-tool";
import { cairnNameForId, cairnNameLookup } from "@/lib/cairn-name-lookup";
import { MicCapture, MIC_RATE } from "@/lib/voice/mic";
import { SentencePlayer } from "@/lib/voice/player";
import { getVoiceSettings } from "@/lib/voice/settings";
import { stopReadingAloud } from "@/lib/voice/read-aloud";
import { createSessionEventFold } from "../../shared/agent/session-event-fold";
import { isBenignTurnEnd } from "../../shared/agent/turn-end-reason";
import type { RiskClass } from "../../shared/agent/risk";
import { spokenToolLine } from "../../shared/voice/ids";
import { actionForApproval, approvalPrompt, type VoiceAsk } from "../../shared/voice/approvals";
import { trimSilence } from "../../shared/voice/pcm";
import { SpeechStream } from "../../shared/voice/sentences";
import {
  initialVoiceState,
  stepVoice,
  type VoiceEffect,
  type VoiceEvent,
  type VoicePhase,
  type VoiceState,
} from "../../shared/voice/session-machine";
import { StatusLineThrottle } from "../../shared/voice/status-lines";
import { addOverlayLine, type VoiceOverlayLine } from "../../shared/voice/overlay";
import { loudness } from "../../shared/voice/pill";
import { EnergyVad } from "../../shared/voice/vad";

export interface UseVoiceSessionOptions {
  /** The chat session to listen to (`chat-<threadId>`). */
  sessionId: string | null;
  /** Send what the user said into the thread. */
  send: (text: string) => void;
}

export interface VoiceSessionApi {
  phase: VoicePhase;
  /** A problem worth showing (mic refused, model missing). */
  error: string | null;
  start: () => Promise<void>;
  stop: () => void;
  /** Push-to-talk: press and release. */
  pressTalk: () => void;
  releaseTalk: () => void;
  /** Cut Cairn off mid-sentence; the reply carries on in the thread. */
  interrupt: () => void;
  /** How loud it is right now (0..1): Cairn's voice while it speaks, the microphone otherwise. */
  level: () => number;
  /** The latest things said, by either side, for the floating window. */
  lines: () => VoiceOverlayLine[];
}

const RISKS: ReadonlySet<string> = new Set(["READ", "WRITE_CAIRN", "WRITE_LOCAL", "EXEC", "EXTERNAL"]);

function str(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

/** The step in words, with names where the arguments hold ids. */
function spokenStep(tool: string, args: Record<string, unknown> | undefined): string {
  return spokenToolLine(humanizedText(tool, args, cairnNameLookup), args, cairnNameForId);
}

export function useVoiceSession({ sessionId, send }: UseVoiceSessionOptions): VoiceSessionApi {
  const [phase, setPhase] = useState<VoicePhase>("off");
  const [error, setError] = useState<string | null>(null);
  const state = useRef<VoiceState>(initialVoiceState());
  const sessionRef = useRef(sessionId);
  const sendRef = useRef(send);
  const micRef = useRef<MicCapture | null>(null);
  const micLevel = useRef(0);
  const said = useRef<VoiceOverlayLine[]>([]);
  const lineId = useRef(0);
  const vadRef = useRef<EnergyVad | null>(null);
  const playerRef = useRef<SentencePlayer | null>(null);
  const dispatchRef = useRef<(e: VoiceEvent) => void>(() => {});
  /** Bumped by every start and stop, so work that finishes after a stop does nothing. */
  const generation = useRef(0);

  useEffect(() => {
    sendRef.current = send;
  }, [send]);

  const addLine = useCallback((from: VoiceOverlayLine["from"], text: string) => {
    said.current = addOverlayLine(said.current, { id: ++lineId.current, from, text });
  }, []);

  const player = useCallback((): SentencePlayer => {
    if (!playerRef.current) {
      playerRef.current = new SentencePlayer(
        getVoiceSettings,
        (playing) => {
          if (vadRef.current) vadRef.current.strict = playing;
        },
        (text) => addLine("cairn", text),
      );
    }
    return playerRef.current;
  }, [addLine]);

  const transcribe = useCallback(async (pcm: Float32Array | null) => {
    // A result that comes back after Stop, a restart or a thread switch belongs to nobody.
    const gen = generation.current;
    const sid = sessionRef.current;
    const stillCurrent = () => gen === generation.current && sid === sessionRef.current;
    const audio = pcm ? trimSilence(pcm, MIC_RATE) : new Float32Array(0);
    try {
      const text = audio.length > MIC_RATE / 4 ? await voiceClient.transcribe(audio) : "";
      if (stillCurrent()) dispatchRef.current({ type: "transcript", text });
    } catch (e) {
      if (!stillCurrent()) return;
      setError(errorMessage(e));
      dispatchRef.current({ type: "transcript", text: "" });
    }
  }, []);

  const apply = useCallback(
    (effect: VoiceEffect) => {
      const sid = sessionRef.current;
      switch (effect.type) {
        case "begin-recording":
          // A new recording replaces any earlier notice.
          setError(null);
          micRef.current?.beginRecording();
          break;
        case "end-recording": {
          const pcm = micRef.current?.endRecording() ?? null;
          if (effect.transcribe) void transcribe(pcm);
          break;
        }
        case "prompt":
          addLine("you", effect.text);
          sendRef.current(effect.text);
          break;
        case "abort-turn":
          if (sid) void sessionClient.abort(sid).catch(() => {});
          break;
        case "speak":
          player().enqueue(effect.text, () => dispatchRef.current({ type: "sentence-done" }));
          break;
        case "stop-playback":
          playerRef.current?.stop();
          break;
        case "respond-approval":
          if (sid) void sessionClient.respondTool(sid, effect.callId, effect.approved, undefined, undefined, effect.nonce).catch(() => {});
          break;
      }
    },
    [addLine, player, transcribe],
  );

  const dispatch = useCallback(
    (event: VoiceEvent) => {
      const result = stepVoice(state.current, event);
      state.current = result.state;
      setPhase(result.state.phase);
      for (const effect of result.effects) apply(effect);
    },
    [apply],
  );
  useEffect(() => {
    dispatchRef.current = dispatch;
  }, [dispatch]);

  // Follow the chat session: reply text, tool steps, approvals and turn ends.
  useEffect(() => {
    if (sessionRef.current !== sessionId) dispatchRef.current({ type: "session-changed" });
    sessionRef.current = sessionId;
    if (!sessionId) return;
    let speech = new SpeechStream({ nameForId: cairnNameForId });
    const throttle = new StatusLineThrottle();
    const callArgs = new Map<string, Record<string, unknown> | undefined>();
    const speakAll = (sentences: string[]) => {
      for (const text of sentences) dispatchRef.current({ type: "reply-sentence", text });
    };
    const fold = createSessionEventFold({
      onTurnStart: () => {
        speech = new SpeechStream({ nameForId: cairnNameForId });
        throttle.reset();
        dispatchRef.current({ type: "turn-start" });
      },
      onText: (delta) => speakAll(speech.push(delta)),
      onToolCall: (call) => {
        if (call.callId) callArgs.set(call.callId, call.args);
        if (!getVoiceSettings().statusLines) return;
        const line = throttle.offer(spokenStep(call.name, call.args), Date.now());
        if (line) dispatchRef.current({ type: "tool-status", text: line });
      },
      onTurnEnd: (reason) => {
        speakAll(speech.flush());
        dispatchRef.current({ type: "turn-end", ok: isBenignTurnEnd(reason) });
      },
    });
    const offEvent = sessionClient.onEvent((e) => {
      if (e.sessionId === sessionId) fold(e.event);
    });
    const offProjection = sessionClient.onProjection((p) => {
      if (p.sessionId !== sessionId || p.kind !== "approval") return;
      const data = p.data as Record<string, unknown>;
      const callId = str(data.callId);
      if (!callId) return;
      if (data.status === "resolved") {
        dispatchRef.current({ type: "approval-resolved", callId });
        return;
      }
      if (data.status !== "required") return;
      const tool = str(data.name) ?? "tool";
      const risk = RISKS.has(String(data.risk)) ? (data.risk as RiskClass) : "EXTERNAL";
      const ask: VoiceAsk = {
        callId,
        nonce: str(data.nonce) ?? "",
        tool,
        risk,
        title: str(data.label) ?? tool,
        preview: str(data.preview),
        source: str(data.by),
        escalation: data.escalation === true,
        args: callArgs.get(callId),
      };
      const action = actionForApproval(spokenStep(tool, ask.args));
      dispatchRef.current({ type: "approval-asked", ask, action, prompt: approvalPrompt(ask, action) });
    });
    return () => {
      offEvent();
      offProjection();
    };
  }, [sessionId]);

  const stop = useCallback(() => {
    generation.current += 1;
    dispatchRef.current({ type: "stop" });
    micRef.current?.stop();
    micRef.current = null;
    vadRef.current = null;
    micLevel.current = 0;
    said.current = [];
    playerRef.current?.stop();
  }, []);

  const start = useCallback(async () => {
    const gen = ++generation.current;
    const current = () => gen === generation.current;
    setError(null);
    // A reply being read aloud would talk over voice mode and be heard as speech.
    stopReadingAloud();
    const settings = getVoiceSettings();
    let mic: MicCapture | null = null;
    try {
      const status = await voiceClient.status();
      if (!current()) return;
      const listening = status.packs.find((p) => p.id === "listening");
      if (listening && listening.state !== "ready") {
        setError("Download listening in Settings, Voice, to talk to Cairn.");
        return;
      }
      const granted = await voiceClient.requestMic();
      if (!current()) return;
      if (!granted) {
        setError("Cairn can't use the microphone. Allow it in System Settings, Privacy & Security, Microphone.");
        return;
      }
      const vad = new EnergyVad({ sampleRate: MIC_RATE });
      mic = new MicCapture(
        (frame) => {
          micLevel.current = loudness(frame);
          if (getVoiceSettings().mode !== "hands-free") return;
          const event = vad.process(frame);
          if (event) dispatchRef.current({ type: event });
        },
        () => {
          stop();
          setError("The microphone stopped. Check it's connected, then start voice again.");
        },
        // The longest utterance kept: end it here, say so, and write down what was said.
        () => {
          setError("Recordings stop at two minutes, so Cairn sent what you said up to then.");
          dispatchRef.current({ type: "speech-end", limit: true });
        },
      );
      micRef.current?.stop();
      micRef.current = mic;
      vadRef.current = vad;
      await mic.start();
      // Stopped (or started again) while the microphone was opening.
      if (!current()) {
        mic.stop();
        return;
      }
      // Voice may start while this thread's reply is still on its way.
      const sid = sessionRef.current;
      const running = sid ? await sessionClient.isRunning(sid).then((r) => r?.running === true, () => false) : false;
      if (!current()) {
        mic.stop();
        return;
      }
      dispatchRef.current({ type: "start", mode: settings.mode, turnRunning: running });
    } catch (e) {
      mic?.stop();
      if (micRef.current === mic) micRef.current = null;
      if (current()) setError(errorMessage(e));
    }
  }, [stop]);

  const pressTalk = useCallback(() => {
    if (state.current.phase === "off") return;
    dispatchRef.current({ type: "speech-start" });
  }, []);

  const releaseTalk = useCallback(() => {
    dispatchRef.current({ type: "speech-end" });
  }, []);

  const interrupt = useCallback(() => {
    dispatchRef.current({ type: "interrupt" });
  }, []);

  const level = useCallback(() => (state.current.phase === "speaking" ? (playerRef.current?.level() ?? 0) : micLevel.current), []);

  const lines = useCallback(() => said.current, []);

  // Turn everything off when the panel goes away.
  useEffect(
    () => () => {
      generation.current += 1;
      micRef.current?.stop();
      micRef.current = null;
      playerRef.current?.dispose();
      playerRef.current = null;
    },
    [],
  );

  return { phase, error, start, stop, pressTalk, releaseTalk, interrupt, level, lines };
}
