import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  Alert,
  AppState,
  useWindowDimensions,
  Platform,
} from "react-native";
import { KeyboardController, KeyboardChatScrollView, KeyboardGestureArea, useKeyboardState, useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { LinearGradient } from "expo-linear-gradient";
import { Stack, useRouter, useFocusEffect, type Href } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useSyncStatus } from "@/sync/useSyncStatus";
import { Check, Cpu, Repeat, Server, Settings, Settings2, Sparkles, Star, Thermometer, Trash2, Wrench } from "lucide-react-native";
import { TabScreen } from "@/components/TabScreen";
import { ICON_DELETE } from "@/components/toolbar-icons";
import { EmptyState } from "@/components/EmptyState";
import { railToolbar, useTightSideRail } from "@/components/screen-chrome";
import { useTheme, withAlpha, type as typeScale, type Theme, KEYBOARD_OPEN_GAP } from "@/theme";
import { runAgent, userMessage, type AgentEvent, type Attachment } from "@/chat/agent";
import { stepLineFor, useVoiceSession, type VoiceHost, type VoiceSessionApi } from "@/voice/useVoiceSession";
import { useVoiceConversations } from "@/voice/voice-settings";
import { takeVoiceStart, useVoiceStartPending } from "@/voice/start-request";
import { callsAfterCheckpoint, checkpointFits, makeCheckpoint, resumeConversation, withRanNote, type TurnCheckpoint } from "@/voice/checkpoint";
import {
  beginNewTask,
  clearCheckpoint,
  isCheckpointTurnLive,
  loadCheckpoint,
  loadStartedCalls,
  recordStartedCall,
  saveCheckpoint,
  setCheckpointTurnLive,
} from "@/voice/checkpoint-store";
import { ResumeTaskCard, VoiceBar } from "@/components/chat/VoiceBar";
import { VoiceComposer } from "@/components/chat/VoiceComposer";
import { toast } from "@/components/Toast";
import { skipQuestions, usePendingQuestions } from "@/chat/questions-store";
import { QuestionCard } from "@/components/chat/QuestionCard";
import { cancelConfirm, clearSessionAllows, usePendingConfirm } from "@/chat/confirm-store";
import { ConfirmCard } from "@/components/chat/ConfirmCard";
import { dismissTaskPreview, taskPreviewVoiceCard, usePendingTaskPreview } from "@/chat/task-preview-store";
import { TaskPreviewCard } from "@/components/chat/TaskPreviewCard";
import { haptics, toolbarPress } from "@/haptics";
import { saveChatMessage, clearChatHistory, loadLastChatUsage, saveLastChatUsage, recordChatUsage, type ToolCall } from "@/db/chat-store";
import { redactValue } from "@cairn/shared/chat/redaction";
import { hasProvider, resolveProvider } from "@/chat/providers";
import { resetAppleSession } from "@/chat/providers/apple";
import {
  getOpenAIModel,
  getProviderPref,
  getActiveProvider,
  getChatPersonalityId,
  setChatPersonalityId,
  getChatTemperature,
  setChatTemperature,
  getChatMaxSteps,
  setChatMaxSteps,
} from "@/chat/ai-config";
import { fetchPersonalitiesManifest, getCachedPersonalitiesManifest } from "@/chat/personalities-registry";
import { getModelInfo, getModelCatalogVersion, subscribeModelCatalog } from "@/chat/models-dev";
import { supportsImageInput } from "@cairn/shared/models/model-catalog";
import { type UIMessage, type ChatUsage, msgId } from "@/chat/providers/types";
import { ContextRing } from "@/components/ContextRing";
import { Glass } from "@/components/chat/attachment-panel/glass";
import { toolRef } from "@cairn/shared/chat/tool-ref";
import { extractExternalRef } from "@cairn/shared/chat/external-ref";
import { loadInitialChat, nextMessageId, type UiMessage } from "@/chat/history";
import { useChatScroll } from "@/chat/useChatScroll";
import { MessageBubble } from "@/components/chat/MessageBubble";
import { DictationMic } from "@/components/DictationMic";
import { useDictation } from "@/dictation/useDictation";
import { ListeningOrb } from "@/components/animations/ListeningOrb";
import { useListeningOrb } from "@/lib/dev-flags";
import { ModelChip, modelToolbarMenu, useModelMenuState } from "@/components/chat/ModelMenu";
import type { MenuGroup } from "@/components/chat/attachment-panel/attachment-menu";
import { ScrollToBottomButton } from "@/components/chat/ScrollToBottomButton";
import { MentionStrip } from "@/components/chat/MentionStrip";
import { mentionContext } from "@/chat/mentions";
import { chosenInText, matchPeople, trailingMention } from "@cairn/shared/people/mentions";
import { loadPeople, peopleWorkspaceId } from "@/db/people";
import { foldName } from "@cairn/shared/people/parse";
import { streamingPhase } from "@cairn/shared/conversation/work-phase";
import { createStreamingStore, StreamingStoreContext } from "@/chat/streaming-store";
import { CairnMorphComposer } from "@/components/chat/CairnMorphComposer";
import { CairnAttachmentHost, type CairnAttachmentHostHandle } from "@/components/chat/attachment-panel/CairnAttachmentHost";
import { ChatPatternOverlay } from "@/components/chat/ChatPatternOverlay";
import { safeToolOutput } from "@/chat/tool-output";
import { fetchManifest } from "@/chat/registry";
import { useSharedValue, withSpring, useDerivedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { COMPOSER, SPRING } from "@/components/chat/attachment-panel/constants";
import { SidePreviewLayout, useSidePreview } from "@/components/SidePreview";
import { useFold, useTopHalf } from "@/lib/use-fold";

// Resolve the provider/model label for the chat-usage history (Usage screen).
/** A run that ended through `runAgent`'s error path, which reports failures as an event plus a returned message instead of throwing. */
class RunFailure extends Error {}

/** Resolves once the app is in the foreground (immediately if it already is), or the turn is stopped. */
function waitForForeground(signal: AbortSignal): Promise<void> {
  if (signal.aborted || AppState.currentState === "active") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      sub.remove();
      signal.removeEventListener("abort", done);
      resolve();
    };
    const sub = AppState.addEventListener("change", (st) => {
      if (st === "active") done();
    });
    signal.addEventListener("abort", done);
  });
}

function usageProviderLabel(): string {
  const pref = getProviderPref();
  if (pref === "apple") return "Apple";
  return getActiveProvider()?.name ?? "OpenAI";
}
function usageModelLabel(): string {
  const pref = getProviderPref();
  return pref === "openai" ? getOpenAIModel() || "—" : pref;
}

/** Add two ChatUsage records (for accumulating spend across tool rounds). */
function sumUsage(a: ChatUsage, b: ChatUsage): ChatUsage {
  return {
    promptTokens: a.promptTokens + b.promptTokens,
    contextLimit: b.contextLimit,
    completionTokens: (a.completionTokens ?? 0) + (b.completionTokens ?? 0),
    reasoningTokens: (a.reasoningTokens ?? 0) + (b.reasoningTokens ?? 0),
    cacheReadTokens: (a.cacheReadTokens ?? 0) + (b.cacheReadTokens ?? 0),
    cacheCreationTokens: (a.cacheCreationTokens ?? 0) + (b.cacheCreationTokens ?? 0),
    costUsd: (a.costUsd ?? 0) + (b.costUsd ?? 0) || undefined,
    estimated: a.estimated === true || b.estimated === true,
  };
}

/** Messages mounted at once; older ones load a page at a time on request. */
const CHAT_PAGE_SIZE = 40;

export default function ChatScreen() {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  // An ask_questions card the running turn is waiting on (rendered at the end of the transcript).
  const pendingQuestions = usePendingQuestions();
  // A card left open when the chat screen goes away is skipped, so the turn can finish.
  // A delete the running turn is waiting on the user to confirm.
  const pendingConfirm = usePendingConfirm();
  // Tasks the assistant proposed, waiting for Create or Dismiss.
  const pendingTasks = usePendingTaskPreview();
  useEffect(() => () => { skipQuestions(); cancelConfirm(); dismissTaskPreview(); }, []);
  const router = useRouter();
  const tightRail = useTightSideRail();

  // Restore local (on-device) chat history once, synchronously, when the screen
  // first mounts — seeding both the UI bubbles (messages) and the persistent
  // agent conversation (ref) from a SINGLE history read. A lazy useState
  // initializer is guaranteed to run exactly once (unlike useMemo, which React
  // may discard and recompute), so the DB read happens once and both seeds below
  // share the same result.
  const [initial] = useState(() => loadInitialChat());
  const [messages, setMessages] = useState<UiMessage[]>(initial.uiMessages);
  // Only the most recent messages are mounted: each bubble is a native markdown
  // view, and a long thread kept every one alive (memory, composer jank on older
  // phones). "Show earlier messages" reveals another page.
  const [visibleCount, setVisibleCount] = useState(CHAT_PAGE_SIZE);
  const hiddenCount = Math.max(0, messages.length - visibleCount);
  const visibleMessages = hiddenCount > 0 ? messages.slice(hiddenCount) : messages;
  // Revealing earlier messages grows the content ABOVE the reader. Remember the
  // content height and offset at the tap, then shift by the growth so the
  // message they were looking at stays put.
  const contentH = useRef(0);
  const scrollY = useRef(0);
  const prependAnchor = useRef<{ h: number; y: number } | null>(null);
  const showEarlier = () => {
    prependAnchor.current = { h: contentH.current, y: scrollY.current };
    setVisibleCount((n) => n + CHAT_PAGE_SIZE);
  };
  // Live text of the in-flight reply. Tokens go here (throttled) instead of
  // through `setMessages`, so only the streaming bubble re-renders per flush.
  const [streamStore] = useState(() => createStreamingStore());
  const conversation = useRef<UIMessage[]>(null as unknown as UIMessage[]);
  if (conversation.current === null) {
    conversation.current = initial.conversation;
  }

  const [input, setInput] = useState("");
  const dictation = useDictation({ text: input, setText: setInput });
  const orbOn = useListeningOrb();
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  // The in-flight turn's phase, from the same signals the message loader reads. The boolean
  // snapshot only changes when the first text arrives, so this re-renders twice a turn at most.
  const streamHasText = useSyncExternalStore(streamStore.subscribe, () => streamStore.get().length > 0, () => false);
  const turnPhase = useMemo(() => {
    if (!busy) return null;
    const live = [...messages].reverse().find((m) => m.streaming);
    return streamingPhase({
      hasContent: streamHasText,
      hasReasoning: !!(live?.reasoning || live?.reasoningSummary),
      toolRunning: !!live?.tools?.some((x) => x.running),
    });
  }, [busy, messages, streamHasText]);
  // Messages the user queued while a turn was running — sent (FIFO) when the
  // current reply finishes. Attachments are stored alongside so staged
  // images/PDFs are never silently dropped. Session-scoped.
  // `context` is model-only text sent with the message (a voice prompt carries the voice context).
  const [queued, setQueued] = useState<{ id: string; content: string; attachments?: Attachment[]; picks?: ReadonlyMap<string, string>; context?: string }[]>([]);
  const queuedRef = useRef<typeof queued>([]);
  useEffect(() => { queuedRef.current = queued; }, [queued]);
  // Content + attachments for the next queued send — read by `send` when the
  // queue drains.
  // `resume` carries on a voice task from its saved checkpoint instead of sending a new message.
  const pendingSendRef = useRef<{ content: string; attachments?: Attachment[]; picks?: ReadonlyMap<string, string>; context?: string; resume?: TurnCheckpoint } | null>(null);
  // Stops the running turn ("stop" said in a voice conversation).
  const abortRef = useRef<AbortController | null>(null);
  // The voice conversation, for `send` (the hook is set up below, after `send`).
  const voiceRef = useRef<VoiceSessionApi | null>(null);
  // A voice task that stopped before finishing, offered once when the chat opens.
  const [leftover, setLeftover] = useState<TurnCheckpoint | null>(() => {
    const cp = loadCheckpoint();
    if (!cp || checkpointFits(cp, initial.conversation)) return cp;
    // The chat moved on after the task stopped: the saved steps no longer fit.
    clearCheckpoint();
    return null;
  });
  const [configured, setConfigured] = useState(true);
  // Context-window usage for the ring (Apple provider reports it per turn).
  // Seeded from the last persisted value so the ring survives closing/reopening
  // the Chat tab (it's session state otherwise, lost on unmount).
  const [usage, setUsage] = useState<ChatUsage | null>(() => loadLastChatUsage());
  const [, setRegistryRevision] = useState(0);

  // All keyboard/scroll choreography (resume repaint, follow-end, composer
  // height → transcript padding).
  const {
    scrollRef,
    resumeKey,
    nearBottom,
    offset,
    extraContentPadding,
    closedLift,
    onEndVisible,
    showScrollButton,
    setComposerH,
    followEnd,
    scrollToEndSoon,
    scrollToEndIfFollowing,
  } = useChatScroll(messages.length);
  // Bring a new questions or delete card into view.
  const pendingQuestionsId = pendingQuestions?.id;
  useEffect(() => {
    if (pendingQuestionsId != null) scrollToEndSoon();
  }, [pendingQuestionsId, scrollToEndSoon]);
  const pendingConfirmId = pendingConfirm?.id;
  const pendingTasksId = pendingTasks?.id;
  useEffect(() => {
    if (pendingTasksId != null) scrollToEndSoon();
  }, [pendingTasksId, scrollToEndSoon]);
  // Clear chat stays available mid-turn only when the turn is stuck waiting on a card.
  const clearDisabled = busy && pendingQuestionsId == null && pendingConfirmId == null && pendingTasksId == null;
  useEffect(() => {
    if (pendingConfirmId != null) scrollToEndSoon();
  }, [pendingConfirmId, scrollToEndSoon]);

  // Morph composer springs (strip + plusOut) + attachment host
  const strip = useSharedValue(0);
  const plusOut = useSharedValue(0);
  // Composer height below its attachment strip: one row at rest, two while typing.
  const composerRows = useSharedValue<number>(COMPOSER.rowHeight);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  // Wide windows open touched notes/tasks in a column beside the chat (folding a
  // Duo with a preview open keeps it: the pane fills the window, its ✕ returns
  // to the conversation). Shared with Graph/Calendar — see SidePreview.
  const sp = useSidePreview({ title: "Chat", titleWhenWide: false });
  const headerHeight = useHeaderHeight();
  const { conflicts } = useSyncStatus();
  // Laptop pose (portrait half-fold): the transcript and empty state stay in the
  // upright top half; the composer and tab pill sit on the flat bottom half.
  const topHalf = useTopHalf();
  // Book pose (vertical crease): the composer's input and send button move wholly to
  // the far half instead of straddling the fold. The transcript still scrolls full
  // width. With a preview open the chat already sits left of the crease, so no shift.
  const fold = useFold();
  const composerLeftInset = fold?.axis === "vertical" && sp.preview == null ? fold.position + fold.gutter / 2 : 0;
  // With a preview stacked above the chat, the keyboard (the whole flat half)
  // belongs to whichever input is focused. Typing in the chat slides the preview
  // away (it stays mounted, drafts intact) so the conversation fills the top half
  // with its composer on the crease; while the note is being edited instead, the
  // composer hides rather than riding up over the editor.
  const keyboardVisible = useKeyboardState((s) => s.isVisible);
  const [inputFocused, setInputFocused] = useState(false);
  const hideComposer = sp.stacked && sp.preview != null && keyboardVisible && !inputFocused;
  // The transcript fills the window (scrolling under the crease is fine) until
  // the chat's own input has the keyboard; then it is confined above the crease,
  // since the composer rises onto it and the keyboard takes the flat half.
  const confined = topHalf.before != null && (inputFocused || keyboardVisible);
  const keyboardHeight = useKeyboardState((s) => s.height);
  // Once the fold layout has stopped moving (focus, pane collapse, keyboard), put the
  // latest message back at the end — if the user was following it.
  const foldLayoutKey = `${confined}|${sp.stacked && inputFocused}|${Math.round(topHalf.before ?? -1)}`;
  useEffect(() => {
    if (!sp.stacked && topHalf.before == null) return;
    const id = setTimeout(() => {
      if (nearBottom.current) scrollToEndSoon(false);
    }, 350);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [foldLayoutKey]);
  // Confined, the transcript needs no tab-bar clearance; it reserves only the part
  // of the composer that overlaps its bottom edge (the composer sits a little
  // above the keyboard, which starts below the crease), nothing otherwise.
  const [composerHeight, setComposerHeight] = useState(0);
  const topHalfPadding = useSharedValue(0);
  useEffect(() => {
    const overlap = Math.max(0, keyboardHeight + KEYBOARD_OPEN_GAP + composerHeight - topHalf.gap);
    // Instant, not eased: an animated inset runs in parallel with the layout
    // switch (pane collapse / confined area) and the scroll-to-end, and the transcript
    // visibly slides out of view before settling.
    topHalfPadding.set(inputFocused ? overlap + 12 : 0);
  }, [inputFocused, keyboardHeight, composerHeight, topHalf.gap, topHalfPadding]);
  const transcriptArea = confined
    ? ({ position: "absolute", top: 0, left: 0, right: 0, height: topHalf.before } as const)
    : StyleSheet.absoluteFill;
  const keyboard = useReanimatedKeyboardAnimation();
  const composerBottom = useDerivedValue(() => height - (Math.max(-keyboard.height.get(), insets.bottom) + COMPOSER.keyboardGap));
  const hostRef = useRef<CairnAttachmentHostHandle>(null);
  const composerInputRef = useRef<import("react-native").TextInputInstance>(null);
  useEffect(() => {
    strip.set(withSpring(attachments.length > 0 ? 1 : 0, SPRING.strip));
  }, [attachments.length, strip]);
  const onAddAttachments = useCallback((atts: Attachment[]) => {
    setAttachments((prev) => [...prev, ...atts].slice(0, 8));
  }, []);

  // Whether any AI provider is usable (Apple Intelligence or a configured
  // OpenAI key). Re-checked whenever the chat screen regains focus — e.g. after the
  // AI settings form-sheet route is dismissed.
  const refreshConfigured = useCallback(() => {
    hasProvider().then(setConfigured).catch(() => setConfigured(false));
  }, []);

  // Image attach is hidden when the ACTIVE provider is an OpenAI-compatible or
  // Responses endpoint and its model is known not to accept images. Apple /
  // unknown models stay permissive. Re-resolved on focus (provider may
  // change in settings).
  const [openAiModelActive, setOpenAiModelActive] = useState<string | null>(null);
  // The header model menu switched provider/model: re-derive what depends on it
  // (image-attach gating) without waiting for the next focus.
  const onModelChanged = useCallback(() => {
    refreshConfigured();
    setOpenAiModelActive(getOpenAIModel());
  }, [refreshConfigured]);
  const modelMenu = useModelMenuState({ disabled: busy, onChanged: onModelChanged });
  // Re-renders on catalog arrival/refresh; the version feeds the memo so
  // gating recomputes when a model's capabilities finally resolve.
  const catalogVersion = useSyncExternalStore(subscribeModelCatalog, getModelCatalogVersion);
  const allowImages = useMemo(
    () =>
      openAiModelActive == null ? true : supportsImageInput(getModelInfo(openAiModelActive)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [openAiModelActive, catalogVersion],
  );

  // Chat personality, picked from the `+` panel (or AI settings, re-read on focus).
  const [personalityId, setPersonalityId] = useState(() => getChatPersonalityId());
  const [, setPersonalityCatalogRev] = useState(0);
  // Tuning shown in the model chip's panel (also set in AI settings, re-read on focus).
  const [temperature, setTemperature] = useState<number | undefined>(() => getChatTemperature());
  const [maxSteps, setMaxSteps] = useState(() => getChatMaxSteps());

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      refreshConfigured();
      setPersonalityId(getChatPersonalityId());
      setTemperature(getChatTemperature());
      setMaxSteps(getChatMaxSteps());
      // Keep the `+` panel's personality list current (a conditional GET; the cache is
      // what the panel reads). A personality the registry dropped is cleared, as AI
      // settings does.
      // Checked against the catalogue cached when it lands (a superseded fetch may
      // return an older snapshot), and only while this focus is current.
      void fetchPersonalitiesManifest().then(() => {
        if (!alive) return;
        const list = getCachedPersonalitiesManifest()?.personalities;
        const id = getChatPersonalityId();
        if (list && id && !list.some((p) => p.id === id)) setChatPersonalityId("");
        setPersonalityId(getChatPersonalityId());
        // The panel reads the cache at render: re-render even when the id is unchanged.
        setPersonalityCatalogRev((rev) => rev + 1);
      });
      void fetchManifest(false).then(() => setRegistryRevision((revision) => revision + 1));
      resolveProvider()
        .then((p) => {
          if (!alive) return;
          // Both wire protocols built from an OpenAI config gate images on the
          // catalog model's capability — "Responses" is makeResponsesProvider().
          setOpenAiModelActive(p.name === "OpenAI-compatible" || p.name === "Responses" ? getOpenAIModel() : null);
        })
        .catch(() => {
          if (alive) setOpenAiModelActive(null);
        });
      // On blur (e.g. switching tabs/apps) make sure the keyboard doesn't linger
      // stuck-open — dismiss via the keyboard-controller API on the way out.
      return () => {
        alive = false;
        KeyboardController.dismiss().catch(() => { });
      };
    }, [refreshConfigured]),
  );

  // `@name` at the end of the draft offers matching people; picking one completes the name.
  const mentionQuery = trailingMention(input)?.query;
  const mentioning = mentionQuery !== undefined;
  // Reloaded when the active workspace changes, so a draft left open across a switch never offers the old workspace's people.
  const mentionWorkspace = mentioning ? peopleWorkspaceId() : null;
  const mentionable = useMemo(() => {
    if (!mentioning) return [];
    try { return loadPeople(); } catch { return []; }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mentionWorkspace is the cache key
  }, [mentioning, mentionWorkspace]);
  // Who the user picked from the chips, by folded name: settles two people with the same name.
  const pickedMentions = useRef(new Map<string, string>());
  const mentionMatches = useMemo(() => (mentionQuery === undefined ? [] : matchPeople(mentionable, mentionQuery)), [mentionable, mentionQuery]);
  // Every edit drops picks whose `@Name` is gone, so deleting a mention and typing it again asks again.
  useEffect(() => {
    if (pickedMentions.current.size > 0) pickedMentions.current = chosenInText(input, pickedMentions.current);
  }, [input]);
  const pickMention = useCallback((p: { id: string; name: string }) => {
    const m = trailingMention(input);
    if (m) {
      pickedMentions.current.set(foldName(p.name), p.id);
      setInput(`${input.slice(0, m.start)}@${p.name} `);
    }
  }, [input]);

  const clearNow = useCallback(() => {
    clearChatHistory();
    // A paused voice task belongs to the conversation being cleared.
    clearCheckpoint();
    setLeftover(null);
    // At the chat boundary, so a grant given during a deferred clear's last turn doesn't carry into the next chat.
    clearSessionAllows();
    conversation.current = [];
    setMessages([]);
    setVisibleCount(CHAT_PAGE_SIZE);
    setUsage(null);
    // Drop the on-device session so a new chat gets a fresh context window.
    resetAppleSession();
  }, []);
  // Clear chosen while a turn was waiting on a card: the turn is closed out first, then this runs.
  const clearAfterTurn = useRef(false);

  const send = useCallback(async () => {
    const queuedSend = pendingSendRef.current;
    pendingSendRef.current = null;
    const resume = queuedSend?.resume;
    const text = (resume ? resume.ask : (queuedSend?.content ?? input)).trim();
    // A queued or spoken message carries only its own files, never what is staged in the composer.
    const atts = resume ? [] : queuedSend ? (queuedSend.attachments ?? []) : attachments;
    if (!resume && !text && atts.length === 0) return;
    // A turn is already running — queue this message instead of interrupting
    // it. The queue drains (FIFO) when the current reply finishes.
    if (busy) {
      // A deferred Clear chat is waiting for this turn to end: don't queue into a chat about to be cleared.
      // The draft stays in the composer to send afterwards.
      if (clearAfterTurn.current) return;
      // The chips picked for this draft travel with it, so a later draft can't change who it means.
      if (resume) return;
      const picks = queuedSend ? queuedSend.picks : pickedMentions.current; // captured now: the updater below runs later
      const context = queuedSend?.context;
      if (!queuedSend) pickedMentions.current = new Map();
      setQueued((prev) => [...prev, { id: msgId(), content: text, attachments: atts, picks, context }]);
      // A spoken message queues without touching the draft in the composer.
      if (!queuedSend) {
        setInput("");
        setAttachments([]);
      }
      return;
    }
    haptics.selection(); // message sent
    // Dismiss via the keyboard-controller API (not RN's Keyboard.dismiss, which
    // can desync with this library and leave the keyboard stuck open until an
    // app switch). Fire-and-forget; don't block the send.
    KeyboardController.dismiss().catch(() => { });
    followEnd(); // sending jumps to the end; follow the reply
    // Only clear the composer when the user submitted their OWN draft — a
    // queue drain must not wipe a newer unsent draft.
    if (!queuedSend) {
      setInput("");
      setAttachments([]);
    }
    // Carry on only while the chat still ends on the task's request; otherwise the steps no longer fit.
    const resumed = resume ? resumeConversation(resume, conversation.current) : null;
    if (resume && !resumed) {
      clearCheckpoint();
      setLeftover(null);
      return;
    }
    setBusy(true);
    setLeftover(null);
    // A new turn replaces any paused task: its checkpoint belongs to a request the chat has moved past.
    if (!resume) beginNewTask();
    const abort = new AbortController();
    abortRef.current = abort;
    const voice = voiceRef.current;
    voice?.turnStarted();
    // A task started by voice saves a checkpoint after every step, so it can resume if voice ends mid-task.
    const checkpointing = resume != null || voice?.isVoiceTurn() === true;
    if (checkpointing) setCheckpointTurnLive(true);

    // UI: add the user bubble + an empty streaming assistant bubble.
    streamStore.reset();
    if (resume) {
      // The user's message is already in the chat; the task carries on from its last finished step.
      // Calls that started after the last saved step may have run: the model is told to check first.
      conversation.current = resumed ? withRanNote(resumed, callsAfterCheckpoint(resume, loadStartedCalls())) : conversation.current;
      setMessages((prev) => [...prev, { id: nextMessageId(), role: "assistant", content: "", tools: resume.tools, streaming: true }]);
    } else {
      setMessages((prev) => [
        ...prev,
        { id: nextMessageId(), role: "user", content: text, images: atts.map((a) => a.url) },
        { id: nextMessageId(), role: "assistant", content: "", tools: [], streaming: true },
      ]);
      const mentions = mentionContext(text, chosenInText(text, queuedSend ? queuedSend.picks ?? new Map() : pickedMentions.current));
      const context = [mentions, queuedSend?.context].filter(Boolean).join("\n\n") || undefined;
      conversation.current.push(userMessage(text, atts, context));
      if (!queuedSend) pickedMentions.current = new Map();
      // Persist the user turn locally (on-device only — chat never syncs).
      saveChatMessage({ role: "user", content: text, images: atts.map((a) => a.url) });
    }
    let acc = "";
    let reasoningAcc = "";
    let reasoningSummaryAcc = "";
    const toolTrail: ToolCall[] = resume ? [...resume.tools] : [];
    // The last finished step: the conversation and text up to it, to carry on from if iOS stops the turn.
    // A resumed task starts with one: the checkpoint it came from.
    let lastStep: { conversation: UIMessage[]; acc: string; steps: number } | null = resume
      ? { conversation: conversation.current.slice(), acc: "", steps: resume.steps }
      : null;
    // Steps of this turn finished before the current run (a resumed task, or one carried on after iOS stopped it).
    let stepsDone = resume?.steps ?? 0;
    let stepLine: string | null = resume?.stepLine ?? null;
    // Sum of per-round usage across the run (tool-calling turns emit one usage
    // event per round; the ring uses the final round, the history uses this sum).
    let usageTotal: ChatUsage | undefined = undefined;

    const patchAssistant = (patch: Partial<UiMessage>) => {
      setMessages((prev) => {
        const copy = [...prev];
        for (let i = copy.length - 1; i >= 0; i--) {
          if (copy[i].role === "assistant" && copy[i].streaming) {
            copy[i] = { ...copy[i], ...patch };
            break;
          }
        }
        return copy;
      });
    };

    try {
      let runError: string | null = null;
      const onEvent = (e: AgentEvent) => {
        voiceRef.current?.agentEvent(e);
        if (e.type === "step" && e.step != null) {
          const steps = e.step;
          lastStep = { conversation: conversation.current.slice(), acc, steps };
          if (checkpointing) {
            saveCheckpoint(makeCheckpoint({ savedAt: Date.now(), steps, stepLine, ask: text, conversation: conversation.current, tools: toolTrail }));
          }
        } else if (e.type === "text-delta" && e.delta) {
          acc += e.delta;
          streamStore.push(acc);
        } else if (e.type === "reasoning-delta" && e.delta) {
          reasoningAcc += e.delta;
          patchAssistant({ reasoning: reasoningAcc });
        } else if (e.type === "reasoning-summary-delta" && e.delta) {
          reasoningSummaryAcc += e.delta;
          patchAssistant({ reasoningSummary: reasoningSummaryAcc });
        } else if (e.type === "tool-start" && e.tool) {
          // Show a "running" chip immediately so slow tools (MCP / web search)
          // aren't invisible until they finish.
          toolTrail.push({ tool: e.tool, ok: true, id: e.toolCallId, running: true });
          stepLine = stepLineFor(e.tool, e.args);
          // Recorded before the call runs, apart from the checkpoint (which is saved only at the step's end).
          if (checkpointing && e.toolCallId) recordStartedCall(text, { id: e.toolCallId, line: stepLine });
          patchAssistant({ tools: [...toolTrail] });
          haptics.impact(); // agent started a tool
        } else if (e.type === "tool" && e.tool) {
          const ok = !(e.result && typeof e.result === "object" && "error" in (e.result as object));
          // A note/card ref opens in-app; otherwise try for a linkable external
          // URL (web-search hit, docs page, …) the chip can open in the browser.
          const ref = toolRef(e.tool, e.args, e.result);
          const externalRef = ref
            ? undefined
            : extractExternalRef(typeof e.result === "string" ? e.result : JSON.stringify(e.result ?? null));
          // Finalize the matching "running" chip in place (by tool-call id);
          // fall back to appending if no start was seen (provider-ran tools).
          const idx = e.toolCallId ? toolTrail.findIndex((c) => c.id === e.toolCallId && c.running) : -1;
           const finalized = {
             tool: e.tool,
             args: e.args && typeof e.args === "object" ? redactValue(e.args) as Record<string, unknown> : undefined,
             output: safeToolOutput(e.result),
             ok,
             id: e.toolCallId,
             running: false,
             ref,
             externalRef,
           };
          if (idx >= 0) toolTrail[idx] = finalized;
          else toolTrail.push(finalized);
          patchAssistant({ tools: [...toolTrail] });
          haptics.impact(); // agent ran a tool
        } else if (e.type === "error") {
          runError = e.text ?? "Something went wrong.";
        } else if (e.type === "usage" && e.usage) {
          // Accumulate the real spend across tool-calling rounds — each round
          // re-sends the whole conversation, so the last round alone under-
          // counts a tool-heavy turn.
          usageTotal = usageTotal ? sumUsage(usageTotal, e.usage) : e.usage;
        } else if (e.type === "final") {
          // Patch the condensed reasoning summary (arrives via reasoning-summary-
          // delta during streaming, or only in the final event on some providers).
          if (e.reasoningSummary) patchAssistant({ reasoningSummary: e.reasoningSummary });
          if (e.usage) {
            // Drive the ring with the FINAL round's context window (a negative
            // prompt count or non-positive limit renders a broken/empty ring).
            const u = e.usage;
            if (u.promptTokens >= 0 && u.contextLimit > 0) {
              setUsage(u);
              saveLastChatUsage(u); // persist so the ring survives tab close/reopen
            }
            // Record the SUMMED spend (falls back to the final round's usage when
            // only one usage event arrived — e.g. a plain single-turn reply).
            const total = usageTotal ?? u;
            if (total.promptTokens >= 0 && (total.completionTokens ?? 0) >= 0) {
              recordChatUsage(total, usageProviderLabel(), usageModelLabel());
            }
          }
        }
        // Only while following: a user who scrolled up to read stays put (and the
        // jump-to-latest button can appear mid-reply).
        setTimeout(() => scrollToEndIfFollowing(true), 20);
      };
      // iOS suspends the app (and kills its sockets) when it leaves the
      // foreground mid-reply. If that is what broke the run and no tool had
      // started (so nothing can run twice), quietly run it again once the app is
      // back; otherwise fall through to the error path, which keeps what streamed.
      let answer = "";
      for (let attempt = 0; ; attempt++) {
        // runAgent also inserts a system message and edits in place, so restore the whole array.
        const before = conversation.current.slice();
        runError = null;
        const wasAway = { current: false };
        const sub = AppState.addEventListener("change", (st) => { if (st !== "active") wasAway.current = true; });
        try {
          answer = await runAgent(conversation.current, onEvent, abort.signal, stepsDone);
          if (runError !== null) throw new RunFailure(runError);
          break;
        } catch (err) {
          const away = !abort.signal.aborted && (wasAway.current || AppState.currentState !== "active");
          // Tools already ran: carry on from the last finished step rather than from the start,
          // so nothing runs twice (a voice task that iOS stopped after voice ended).
          const step = lastStep as { conversation: UIMessage[]; acc: string; steps: number } | null;
          if (away && attempt < 3 && toolTrail.length > 0 && step) {
            conversation.current.splice(0, conversation.current.length, ...step.conversation);
            acc = step.acc;
            streamStore.push(acc);
            toolTrail.splice(0, toolTrail.length, ...toolTrail.map((c) => ({ ...c, running: false })));
            patchAssistant({ tools: [...toolTrail] });
            stepsDone = step.steps;
            await waitForForeground(abort.signal);
            continue;
          }
          const retryable = attempt === 0 && away && toolTrail.length === 0;
          if (!retryable) throw err;
          conversation.current.splice(0, conversation.current.length, ...before); // drop the half-run's messages
          acc = "";
          reasoningAcc = "";
          reasoningSummaryAcc = "";
          streamStore.reset();
          patchAssistant({ reasoning: undefined, reasoningSummary: undefined });
          await waitForForeground(abort.signal);
        } finally {
          sub.remove();
        }
      }
      streamStore.flush();
      const finalText = answer || acc;
      patchAssistant({ content: finalText, streaming: false, tools: toolTrail.length ? toolTrail : undefined });
      saveChatMessage({ role: "assistant", content: finalText, tools: toolTrail.length ? toolTrail : undefined });
      voiceRef.current?.turnEnded(true);
      haptics.success(); // response received
    } catch (e) {
      const note = e instanceof RunFailure
        ? e.message // runAgent already phrased it for the user
        : e instanceof Error && /network|fetch|failed/i.test(e.message)
        ? "Chat needs a connection. Reconnect and try again."
        : `Error: ${e instanceof Error ? e.message : String(e)}`;
      // Keep whatever had already streamed; the note goes underneath it.
      const msg = acc.trim() ? `${acc}\n\n_${note}_` : note;
      patchAssistant({ content: msg, streaming: false, tools: toolTrail.length ? toolTrail : undefined });
      saveChatMessage({ role: "assistant", content: msg, tools: toolTrail.length ? toolTrail : undefined });
      // A stop the user asked for isn't a failure to announce.
      voiceRef.current?.turnEnded(abort.signal.aborted);
      haptics.error(); // request failed
    } finally {
      // The turn is over and its reply saved: nothing left to resume.
      if (checkpointing) {
        clearCheckpoint();
        setCheckpointTurnLive(false);
      }
      if (abortRef.current === abort) abortRef.current = null;
      // Clear chat was chosen while this turn waited on a card: now that its reply is saved, clear.
      // Done here, not in an effect, so it still happens if the screen was left mid-turn.
      if (clearAfterTurn.current) {
        clearAfterTurn.current = false;
        clearNow();
      }
      setBusy(false);
      setTimeout(() => scrollToEndIfFollowing(true), 50);
    }
  }, [input, attachments, busy, followEnd, scrollToEndIfFollowing, streamStore, clearNow]);

  // Drain the queue: when a turn finishes (busy went true → false), send the
  // next queued message. Keeps the queue on Stop and drains after errors too.
  const sendRef = useRef<() => void>(() => {});
  useEffect(() => { sendRef.current = send; }, [send]);

  // Voice conversations (iPhone): what the user says is sent like a typed message (queued while a
  // turn runs), and the reply, steps and confirmation cards are spoken.
  const voiceEnabled = useVoiceConversations();
  const voiceHost = useMemo<VoiceHost>(
    () => ({
      sendPrompt: (content, context) => {
        pendingSendRef.current = { content, context };
        sendRef.current();
      },
      // A turn waiting on a card only notices the stop once the card is answered, so close it too.
      abortTurn: () => {
        abortRef.current?.abort();
        cancelConfirm();
        skipQuestions();
        dismissTaskPreview();
      },
      // A spoken no closes whichever card is being read out.
      cancelConfirm: () => { if (!cancelConfirm()) dismissTaskPreview(); },
    }),
    [],
  );
  const voiceCard = useMemo(() => pendingConfirm ?? (pendingTasks ? taskPreviewVoiceCard(pendingTasks) : null), [pendingConfirm, pendingTasks]);
  const voice = useVoiceSession(voiceHost, voiceCard);
  /** Voice stays on, but the composer is back. */
  const [voiceTyping, setVoiceTyping] = useState(false);
  const voicePill = voice.active && !voiceTyping;
  // The composer and the voice pill take turns at the bottom; the transcript makes room for whichever is there.
  const [boxHeight, setBoxHeight] = useState(0);
  const [pillHeight, setPillHeight] = useState(0);
  const showVoicePill = () => {
    composerInputRef.current?.blur();
    setVoiceTyping(false);
  };
  const bottomHeight = voicePill && pillHeight > 0 ? pillHeight : boxHeight;
  useEffect(() => {
    if (bottomHeight <= 0) return;
    setComposerH(bottomHeight);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- copies a measured layout height
    setComposerHeight(bottomHeight);
  }, [bottomHeight, setComposerH]);
  useEffect(() => {
    voiceRef.current = voice;
  }, [voice]);
  // The Talk to Cairn shortcut (Action button, Siri) opened Chat to start a voice conversation.
  const voiceStartPending = useVoiceStartPending();
  const startFromShortcut = useRef<() => void>(() => {});
  useEffect(() => {
    startFromShortcut.current = () => {
      if (!voiceEnabled) {
        toast.info("Turn on Voice conversations in AI settings to talk to Cairn from the Action button.");
        return;
      }
      if (voice.active) {
        // Already talking, maybe with the composer up: bring the pill back.
        showVoicePill();
        return;
      }
      // The Talk button waits for this check too; it can still be running on a cold launch.
      hasProvider()
        .then((ok) => {
          if (!ok) {
            toast.warning("Set up AI first, then try the Action button again.");
            return;
          }
          // As the Talk button does: dictation stops first, then the pill replaces the composer.
          dictation.cancel();
          showVoicePill();
          void voice.start();
        })
        .catch(() => toast.warning("Cairn couldn't start voice. Tap Talk to try again."));
    };
  });
  useEffect(() => {
    if (voiceStartPending && takeVoiceStart()) startFromShortcut.current();
  }, [voiceStartPending]);
  const continueLeftover = useCallback(() => {
    const cp = leftover;
    if (!cp || busy) return;
    setLeftover(null);
    pendingSendRef.current = { content: cp.ask, resume: cp };
    sendRef.current();
  }, [leftover, busy]);
  const dismissLeftover = useCallback(() => {
    if (!clearCheckpoint()) {
      toast.warning("Couldn't dismiss that task. Try again.");
      return;
    }
    setLeftover(null);
    voice.clearPaused();
  }, [voice]);
  // A "Paused at step N" left on the lock screen by an earlier launch goes once there is no task to continue.
  const hadLeftoverAtOpen = useRef(leftover != null);
  const clearPausedOnOpen = voice.clearPaused;
  useEffect(() => {
    if (!hadLeftoverAtOpen.current && !isCheckpointTurnLive()) clearPausedOnOpen();
  }, [clearPausedOnOpen]);
  const prevBusyRef = useRef(busy);
  useEffect(() => {
    const wasBusy = prevBusyRef.current;
    prevBusyRef.current = busy;
    if (wasBusy && !busy && queuedRef.current.length > 0) {
      const [next, ...rest] = queuedRef.current;
      setQueued(rest);
      pendingSendRef.current = { content: next.content, attachments: next.attachments, picks: next.picks, context: next.context };
      sendRef.current();
    }
  }, [busy]);

  const removeQueued = useCallback((qid: string) => {
    setQueued((prev) => prev.filter((q) => q.id !== qid));
  }, []);

  const removeAttachment = useCallback((idx: number) => setAttachments((prev) => prev.filter((_, i) => i !== idx)), []);
  const onPlusPress = useCallback(() => {
    haptics.selection();
    hostRef.current?.toggle();
  }, []);

  const onClear = useCallback(() => {
    // A turn waiting on a question or delete card can't finish by itself, so Clear is allowed then.
    const waitingOnCard = busy && (pendingQuestionsId != null || pendingConfirmId != null || pendingTasksId != null);
    if (messages.length === 0 || (busy && !waitingOnCard)) return;
    Alert.alert("Clear chat?", "This deletes the on-device conversation history. It only affects this device.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Clear",
        style: "destructive",
        onPress: () => {
          haptics.warning();
          if (busy) {
            // Close the card as skipped / cancelled, drop queued messages, and clear once the turn has
            // finished, so it can't write its reply into the cleared conversation.
            clearAfterTurn.current = true;
            setQueued([]);
          }
          skipQuestions();
          cancelConfirm();
          dismissTaskPreview();
          clearSessionAllows();
          if (!busy) clearNow();
        },
      },
    ]);
  }, [messages.length, busy, pendingQuestionsId, pendingConfirmId, pendingTasksId, clearNow]);

  // canSend stays true while busy so sending queues the message instead of
  // being blocked — the queue drains when the current reply finishes.
  const canSend = !!input.trim() || attachments.length > 0;

  // Context-window ring (shared by the header and, with a preview open, the composer).
  const renderContextRing = (popoverArrowEdge: "top" | "bottom") =>
    usage && messages.length > 0 ? (
      <ContextRing
        popoverArrowEdge={popoverArrowEdge}
        promptTokens={usage.promptTokens}
        contextLimit={usage.contextLimit}
        estimated={usage.estimated}
        breakdown={usage.breakdown}
        completionTokens={usage.completionTokens}
        reasoningTokens={usage.reasoningTokens}
        costUsd={usage.costUsd}
        cacheReadTokens={usage.cacheReadTokens}
        cacheCreationTokens={usage.cacheCreationTokens}
      />
    ) : null;
  const contextRing = renderContextRing("top");
  // With a preview open the header's buttons have stepped aside (its bar is the
  // preview's), so the context ring and clear-chat sit left of the input bar. The
  // ring's popover opens upward: the composer is at the bottom of the screen/half.
  // While typing the preview is slid away, so the header is free again: the ring
  // and clear-chat return there as header items instead of sitting by the input.
  const typingCollapsed = sp.stacked && sp.preview != null && inputFocused;
  // Laptop pose (horizontal crease): the header sits in the upright top half, so the
  // chat's tools live in the bottom half instead (capsules either side of the tab
  // bar) whether or not a preview is stacked above. They're out of reach only while
  // the keyboard is up, and return when it goes.
  const laptop = fold?.axis === "horizontal";
  const showHeaderTools = !laptop && (sp.showToolbar || typingCollapsed);
  // iOS: no header bar. The context ring and the actions float as Liquid Glass buttons over the
  // transcript (with its chat theme), which runs to the top of the window. Fold layouts that reserve
  // the top half for a stacked preview and the preview-filled window keep the opaque header.
  const sideRail = insets.left > 0 || insets.right > 0;
  const glassHeader = Platform.OS === "ios" && !laptop && !sp.fills && !sp.stacked;
  // The transcript runs behind the floating buttons, so its content starts below them; the scroll
  // viewport itself stays full-height. While the conflict banner shows,
  // TabScreen pushes the whole body below the header (the banner takes the header-height margin),
  // so the content must not add that inset a second time.
  const headerInset = glassHeader && conflicts === 0 ? headerHeight : 0;
  const androidModelMenu = Platform.OS === "ios" ? null : modelToolbarMenu(modelMenu);
  const modelChip =
    Platform.OS === "ios" && modelMenu ? (
      <ModelChip model={modelMenu} onOpen={(x) => hostRef.current?.openModel(x)} />
    ) : undefined;

  // The model chip's panel: favorites one tap away, provider and the full model list
  // as lists in the panel, then tuning (the same presets as AI settings).
  const formatSteps = (n: number) => (n >= 1000 ? "No limit" : String(n));
  const modelGroups: MenuGroup[] = modelMenu
    ? [
        {
          key: "favorites",
          rows: modelMenu.favorites.map((name) => ({
            key: `fav-${name}`,
            label: name,
            Icon: name === modelMenu.current ? Check : Star,
            onPress: () => {
              haptics.selection();
              modelMenu.pickModel(name);
            },
          })),
        },
        {
          key: "model",
          rows: [
            ...(modelMenu.providers.length > 1
              ? [
                  {
                    key: "provider",
                    label: "Provider",
                    Icon: Server,
                    value: modelMenu.providerName,
                    more: true,
                    choices: modelMenu.providers.map((p) => ({ key: p.id, label: p.name, selected: p.id === modelMenu.activeId })),
                    onChoose: (id: string) => {
                      haptics.selection();
                      modelMenu.pickProvider(id);
                    },
                  },
                ]
              : []),
            {
              key: "model",
              label: "Model",
              Icon: Cpu,
              value: modelMenu.current,
              more: true,
              choices: [...modelMenu.favorites, ...modelMenu.models.filter((m) => !modelMenu.favorites.includes(m))].map((name) => ({
                key: name,
                label: name,
                selected: name === modelMenu.current,
              })),
              onChoose: (name: string) => {
                haptics.selection();
                modelMenu.pickModel(name);
              },
            },
          ],
        },
        {
          key: "tuning",
          rows: [
            {
              key: "temperature",
              label: "Temperature",
              Icon: Thermometer,
              value: temperature == null ? "Auto" : temperature.toFixed(1),
              more: true,
              slider: {
                min: 0,
                max: 1,
                step: 0.1,
                value: temperature,
                placeholder: 0.3,
                format: (v: number) => v.toFixed(1),
                autoLabel: "Auto (model default)",
                onChange: (v: number | undefined) => {
                  haptics.selection();
                  setChatTemperature(v);
                  setTemperature(v);
                },
              },
            },
            {
              key: "max-steps",
              label: "Max steps",
              Icon: Repeat,
              value: formatSteps(maxSteps),
              more: true,
              choices: [10, 20, 30, 50, 1000].map((n) => ({ key: String(n), label: formatSteps(n), selected: maxSteps === n })),
              onChoose: (key: string) => {
                const n = Number(key);
                haptics.selection();
                setChatMaxSteps(n);
                setMaxSteps(n);
              },
            },
            { key: "model-settings", label: "AI settings", Icon: Settings, more: true, opensScreen: true, onPress: () => router.push("/settings/ai") },
          ],
        },
      ]
    : [];

  // The `+` panel's rows under the attach group: personality and tools. AI settings
  // lives in the model chip's panel when there is one.
  const personalities = getCachedPersonalitiesManifest()?.personalities ?? [];
  const personalityName = personalities.find((p) => p.id === personalityId)?.definition.name;
  const menuGroups: MenuGroup[] = [
    {
      key: "session",
      rows: [
        {
          key: "personality",
          label: "Personality",
          Icon: Sparkles,
          value: personalityName ?? "None",
          more: true,
          // Picked inside the `+` panel. No catalogue yet: AI settings fetches and lists them.
          ...(personalities.length > 0
            ? {
                choices: [
                  ...personalities.map((p) => ({ key: p.id, label: p.definition.name, selected: p.id === personalityId })),
                  { key: "", label: "None", selected: !personalityName },
                ],
                onChoose: (id: string) => {
                  haptics.selection();
                  setChatPersonalityId(id);
                  setPersonalityId(id);
                },
              }
            : { opensScreen: true, onPress: () => router.push("/settings/ai") }),
        },
        { key: "tools", label: "Tools & services", Icon: Wrench, more: true, opensScreen: true, onPress: () => router.push("/settings/tools") },
      ],
    },
    // No model chip (Apple on-device, Android): AI settings stays here instead.
    ...(modelChip
      ? []
      : [
          {
            key: "chat",
            rows: [{ key: "ai-settings", label: "AI settings", Icon: Settings, more: true, opensScreen: true, onPress: () => router.push("/settings/ai") }],
          },
        ]),
  ];
  const showToolsPills = laptop && !inputFocused && !keyboardVisible;
  const bottomRing = showToolsPills ? renderContextRing("bottom") : null;
  // Left of the tab bar: a small glass capsule carries the context ring and
  // clear-chat (both need a conversation). The ring's popover opens upward from here.
  const toolsPill =
    showToolsPills && messages.length > 0 ? (
      <View pointerEvents="box-none" style={styles.toolsPillWrap}>
        <Glass radius={24} interactive={false} fallbackTint={withAlpha(t.surface2, 0.92)} style={styles.toolsPill}>
          <View style={styles.composerTools}>
            {/* The ring is a native matchContents host: a fixed-size host pins its
                SwiftUI content top-left, so let the slot centre the measured one. */}
            {bottomRing ? <View style={styles.composerToolSlot}>{bottomRing}</View> : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear chat"
              hitSlop={8}
              disabled={clearDisabled}
              onPress={onClear}
              style={[styles.composerToolBtn, clearDisabled && { opacity: 0.4 }]}
            >
              <Trash2 size={18} color={t.textSecondary} />
            </Pressable>
          </View>
        </Glass>
      </View>
    ) : null;
  // Right of the tab bar: AI settings, which the header would otherwise carry. Always
  // present in laptop pose so it stays reachable with an empty chat or a preview open.
  const settingsPill = showToolsPills ? (
    <View pointerEvents="box-none" style={styles.settingsPillWrap}>
      <Glass radius={24} interactive={false} fallbackTint={withAlpha(t.surface2, 0.92)} style={styles.toolsPill}>
        <View style={styles.composerTools}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="AI settings"
            hitSlop={8}
            // Inline arrow (not a bare toolbarPress(...)) so the react-hooks ref lint stays quiet.
            onPress={() => toolbarPress(() => router.push("/settings/ai"))()}
            style={styles.composerToolBtn}
          >
            <Settings size={18} color={t.textSecondary} />
          </Pressable>
        </View>
      </Glass>
    </View>
  ) : null;

  return (
    <TabScreen bannerTopInset={glassHeader ? headerHeight : 0}>
      <Stack.Screen
        options={{
          // Options are merged into the screen's previous ones, not replaced, so a key a variant
          // below no longer sets would keep its old value (rotating from portrait to landscape kept
          // the portrait header's glass background). Reset them, then let the variant set its own.
          headerBackground: undefined,
          headerBlurEffect: undefined,
          scrollEdgeEffects: undefined,
          ...sp.screenOptions,
          // Context-window usage ring in the header-left when the active provider
          // reports usage (Apple real, OpenAI real). Not while a
          // preview is open: its own bar owns the rail, and stacked above the chat
          // the pane's ✕ sits exactly where the ring would, which then swallows taps.
          headerLeft: contextRing && showHeaderTools ? () => contextRing : undefined,
          ...(glassHeader
            ? {
                // No title and no bar: only the ring and the actions, floating.
                title: "",
                headerTransparent: true,
                headerStyle: { backgroundColor: "transparent" },
                scrollEdgeEffects: { top: "hidden", bottom: "automatic", left: "automatic", right: "automatic" },
              }
            : sp.screenOptions.headerStyle
              ? null
              : // Opaque header again (TabStack's colour); it was transparent in the glass layouts.
                { headerStyle: { backgroundColor: sideRail ? t.background : t.surface } }),
        }}
      />
      {/* While a preview is open its own bar is the rail's: the chat's items
          would stack a second column of buttons beside it (and, folded, keep
          the chat's header up over a chat that isn't showing). */}
      {/* Clear chat stays here (and in the Duo's side rail); AI settings lives in the
          composer's `+` panel, and on iOS the model is the composer's chip. Android has no
          SwiftUI menu for the chip: its model menu stays here too. */}
      {showHeaderTools ? (
      <Stack.Toolbar placement="right">
        {railToolbar(
          tightRail,
          <Stack.Toolbar.Button
            key="voice"
            icon={voice.active ? "waveform.slash" : "waveform"}
            hidden={!voiceEnabled}
            disabled={!configured}
            accessibilityLabel={voice.active ? "End voice" : "Talk to Cairn"}
            onPress={() =>
              toolbarPress(
                voice.active
                  ? voice.end
                  : () => {
                      // Voice and dictation share the speech recognizer: dictation stops first,
                      // including one still waiting to start. Does nothing when there's none.
                      dictation.cancel();
                      showVoicePill();
                      void voice.start();
                    },
              )()
            }
          >
            {voice.active ? "End voice" : "Talk"}
          </Stack.Toolbar.Button>,
          <Stack.Toolbar.Button
            key="clear"
            icon={ICON_DELETE}
            hidden={messages.length === 0}
            disabled={clearDisabled}
            accessibilityLabel="Clear chat"
            // Inline arrow (not a bare toolbarPress(onClear)) so the react-hooks
            // ref lint doesn't flag onClear's transitive ref access during render.
            onPress={() => toolbarPress(onClear)()}
          >
            Clear chat
          </Stack.Toolbar.Button>,
          androidModelMenu,
        )}
      </Stack.Toolbar>
      ) : null}
      {/* Every width previews in the pane (not a pushed route): folded it fills
          the window, unfolded it sits beside the chat. Android keeps the route path. */}
      <SidePreviewLayout
        state={sp}
        // paddingTop 0: the chat theme runs under the glass header (the list pads itself below it).
        bodyStyle={glassHeader ? { backgroundColor: t.chatBg, paddingTop: 0 } : { backgroundColor: t.chatBg }}
        collapsePane={inputFocused}
      >
      <View style={{ flex: 1 }} onLayout={topHalf.onLayout}>
        {t.chatBgType === "gradient" && t.chatStops.length >= 2 ? (
          <LinearGradient
            colors={t.chatStops as [string, string, ...string[]]}
            start={{ x: 0.1, y: 0.1 }}
            end={{ x: 0.9, y: 0.9 }}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        {t.chatBgType === "pattern" ? <ChatPatternOverlay pattern={t.chatPattern} /> : null}
        {/* Full-height chat scroll: messages scroll BEHIND the sticky composer
            and the translucent native tab bar. KeyboardChatScrollView manages
            the keyboard lift natively via content inset (keyboardLiftBehavior
            "whenAtEnd" = only follow the bottom when the user is already there,
            ChatGPT-style), so the last message stays visible above the keyboard.
            extraContentPadding keeps the last message clear of the floating
            composer even when the keyboard is closed. Wrapped in
            KeyboardGestureArea (full-region) so keyboardDismissMode="interactive"
            gets proper swipe-to-dismiss gesture handling (per the library's chat
            example) — iOS follow-finger + Android gesture control. */}
        <KeyboardGestureArea interpolator="ios" style={transcriptArea}>
          <KeyboardChatScrollView
            ref={scrollRef}
            style={styles.scroll}
            contentContainerStyle={glassHeader ? [styles.list, { paddingTop: 14 + headerInset }] : styles.list}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            // Laptop pose: the keyboard is exactly the flat half below the crease.
            // The transcript either ends at the crease (nothing to lift clear of —
            // lifting pushed the conversation off the top) or, under a stacked
            // preview, lives entirely behind the keyboard (lifting made it poke up
            // over the crease and the composer).
            keyboardLiftBehavior={confined || sp.stacked ? "never" : "whenAtEnd"}
            offset={confined ? topHalf.gap : offset}
            extraContentPadding={confined ? topHalfPadding : extraContentPadding}
            scrollEventThrottle={16}
            onEndVisible={onEndVisible}
            onScroll={(e) => {
              scrollY.current = e.nativeEvent.contentOffset.y;
            }}
            onContentSizeChange={(_w, h) => {
              const anchor = prependAnchor.current;
              contentH.current = h;
              if (anchor) {
                prependAnchor.current = null;
                scrollRef.current?.scrollTo({ y: anchor.y + (h - anchor.h), animated: false });
                return;
              }
              // Follow new content only when the user is already near the bottom
              // (e.g. streaming) — never when they've scrolled up to read/expand.
              // No animation while the area is being resized for the fold (it chases
              // a moving layout and slides the transcript out of view).
              if (nearBottom.current) scrollToEndSoon(!(confined || sp.stacked));
            }}
          >
            {messages.length === 0 ? null : (
              // Remount ONLY the message content (not the KeyboardChatScrollView)
              // on resume, keyed by resumeKey. This invalidates the stale iOS
              // Liquid-Glass backdrop the composer samples over the transformed
              // content (the "ghost bands" artifact) WITHOUT tearing down the
              // scroll view — remounting the scroll view itself reset its native
              // layout/content-size state (which onContentSizeChange doesn't
              // always re-fire for identical content), leaving the keyboard
              // engine unable to lift content above the keyboard until a cold
              // app relaunch forced a native re-layout.
              <StreamingStoreContext.Provider value={streamStore}>
              <View key={resumeKey}>
                {hiddenCount > 0 ? (
                  <Pressable
                    onPress={showEarlier}
                    accessibilityRole="button"
                    style={styles.earlierButton}
                  >
                    <Text style={styles.earlierText}>
                      Show earlier messages ({hiddenCount})
                    </Text>
                  </Pressable>
                ) : null}
                {visibleMessages.map((m) => <MessageBubble key={m.id} m={m} />)}
                {pendingQuestions ? <QuestionCard key={pendingQuestions.id} pending={pendingQuestions} onFocusAnswer={followEnd} /> : null}
                {pendingConfirm ? <ConfirmCard key={pendingConfirm.id} pending={pendingConfirm} /> : null}
                {pendingTasks ? <TaskPreviewCard key={pendingTasks.id} pending={pendingTasks} /> : null}
                {queued.map((q) => (
                  <View key={q.id} style={styles.queuedRow}>
                    <View style={styles.queuedBubble}>
                      <Text style={styles.queuedText}>
                        {q.content || (q.attachments && q.attachments.length > 0 ? "(attachment)" : "")}
                        {q.attachments && q.attachments.length > 0 && q.content ? ` · ${q.attachments.length} attachment${q.attachments.length === 1 ? "" : "s"}` : ""}
                      </Text>
                    </View>
                    <View style={styles.queuedMeta}>
                      <Text style={styles.queuedLabel}>Queued — sends when the current reply finishes</Text>
                      <Pressable onPress={() => removeQueued(q.id)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Remove queued message">
                        <Text style={styles.queuedRemove}>Remove</Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
                {leftover && !busy ? (
                  <ResumeTaskCard steps={leftover.steps} ask={leftover.ask} onContinue={continueLeftover} onDismiss={dismissLeftover} />
                ) : null}
                {voice.active && voiceTyping ? (
                  <VoiceBar display={voice.display} error={voice.error} onMute={voice.toggleMute} onEnd={voice.end} onShowPill={showVoicePill} />
                ) : null}
              </View>
              </StreamingStoreContext.Provider>
            )}
          </KeyboardChatScrollView>
        </KeyboardGestureArea>

        {/* Empty state is a SIBLING of the scroll view (not a child) and pinned
            as an absolute overlay, so the keyboard-driven content inset that
            KeyboardChatScrollView applies never shifts it around. Rendered AFTER
            (on top of) the absolute-fill KeyboardGestureArea so it paints above
            the scroll view — otherwise the scroll view would cover it and swallow
            taps on the "Set up AI" button. It only shows when there are no
            messages; once a conversation exists the scroll view's content takes
            over. `pointerEvents="box-none"` (in EmptyState) lets taps fall
            through the blank areas to the composer / scroll view beneath, while
            the Cairn icon and "Set up AI" button stay tappable. */}
        {messages.length === 0 ? (
          <View style={[transcriptArea, headerInset > 0 && { paddingTop: headerInset }]} pointerEvents="box-none">
            <EmptyState
              title="Ask Cairn"
              subtitle="Ask about your notes, or tell the assistant to create or edit them. Changes sync to your desktop."
              pinned
            >
              {!configured ? (
                <Pressable style={styles.configureBtn} onPress={() => router.push("/settings/model" as Href)}>
                  <Settings2 size={14} color={t.accentFg} />
                  <Text style={styles.configureBtnText}>Set up AI</Text>
                </Pressable>
              ) : null}
              {voice.active && voiceTyping ? (
                <View style={styles.emptyVoice}>
                  <VoiceBar display={voice.display} error={voice.error} onMute={voice.toggleMute} onEnd={voice.end} onShowPill={showVoicePill} />
                </View>
              ) : null}
            </EmptyState>
          </View>
        ) : null}

        <CairnMorphComposer
          ref={composerInputRef}
          input={input}
          onChangeInput={setInput}
          mic={dictation.available && !voice.active ? <DictationMic dictation={dictation} /> : undefined}
          orb={orbOn ? <ListeningOrb listening={dictation.listening} level={dictation.level} size={36} /> : undefined}
          micActive={dictation.listening}
          attachments={attachments}
          pendingIds={[]}
          strip={strip}
          plusOut={plusOut}
          onPlusPress={onPlusPress}
          onRemove={removeAttachment}
          busy={busy}
          phase={turnPhase}
          canSend={canSend}
          onSend={send}
          onInputFocus={() => {
            setInputFocused(true);
            followEnd();
          }}
          onInputBlur={() => setInputFocused(false)}
          hidden={hideComposer || voicePill}
          leftInset={composerLeftInset}
          closedLift={closedLift}
          onLayoutHeight={setBoxHeight}
          queuedCount={queued.length}
          modelChip={modelChip}
          rowsHeight={composerRows}
        />
        {voicePill ? (
          <VoiceComposer
            phase={voice.phase}
            display={voice.display}
            paused={voice.paused !== null}
            error={voice.error}
            level={voice.level}
            onInterrupt={voice.interrupt}
            onMute={voice.toggleMute}
            onEnd={voice.end}
            onType={() => {
              setVoiceTyping(true);
              requestAnimationFrame(() => composerInputRef.current?.focus());
            }}
            leftInset={composerLeftInset}
            closedLift={closedLift}
            onLayoutHeight={setPillHeight}
          />
        ) : null}
        <MentionStrip people={voicePill ? [] : mentionMatches} composerHeight={composerHeight} closedLift={closedLift} leftInset={composerLeftInset} onPick={pickMention} />
        <ScrollToBottomButton
          visible={showScrollButton && !hideComposer}
          composerHeight={composerHeight}
          closedLift={closedLift}
          onPress={() => { followEnd(); scrollToEndSoon(true); }}
        />
        <CairnAttachmentHost
          ref={hostRef}
          strip={strip}
          plusOut={plusOut}
          composerBottom={composerBottom}
          leftInset={composerLeftInset}
          rowsHeight={composerRows}
          existingCount={attachments.length}
          onAddAttachments={onAddAttachments}
          allowImages={allowImages}
          groups={menuGroups}
          modelGroups={modelGroups}
        />
        {toolsPill}
        {settingsPill}
      </View>
      </SidePreviewLayout>
    </TabScreen>
  );
}

function makeStyles(t: Theme) {
  return StyleSheet.create({
    // flex:1 (not absoluteFill) so the scroll viewport has a deterministic height
    // that tracks the parent box — the library's inner container is flexGrow/
    // flexShrink with no fixed height, so an absolutely-filled outer left the
    // viewport measurement lagging content/keyboard-inset changes (chat "wrong
    // size"). It sits inside the absoluteFill KeyboardGestureArea.
    scroll: { flex: 1 },
    row: { flex: 1, flexDirection: "row", overflow: "hidden" },
    list: { padding: 14, paddingBottom: 20 },
    configureBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginTop: 18,
      backgroundColor: t.accent,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 12,
    },
    configureBtnText: { ...typeScale.control, color: t.accentFg },
    // On the tab pill's row, left of it: raised to the pill's vertical centre (the
    // container's bottom edge sits below it) and inset from the display's corner.
    toolsPillWrap: { position: "absolute", left: 16, bottom: 26 },
    settingsPillWrap: { position: "absolute", right: 16, bottom: 26 },
    toolsPill: { height: 48, paddingHorizontal: 10, justifyContent: "center", overflow: "hidden" },
    composerTools: { flexDirection: "row", alignItems: "center", gap: 4, height: 32 },
    composerToolSlot: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
    composerToolBtn: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
    queuedRow: { alignItems: "flex-end", gap: 3, marginBottom: 14 },
    queuedBubble: {
      maxWidth: "90%",
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 14,
      borderTopRightRadius: 4,
      backgroundColor: t.surface2,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: t.border,
    },
    queuedText: { ...typeScale.body, lineHeight: 21, color: t.textSecondary },
    queuedMeta: { flexDirection: "row", alignItems: "center", gap: 12, paddingRight: 4 },
    queuedLabel: { ...typeScale.caption, color: t.textTertiary, flexShrink: 1 },
    queuedRemove: { ...typeScale.caption, color: t.textTertiary, fontWeight: "600" },
    earlierButton: { alignSelf: "center", paddingVertical: 8, paddingHorizontal: 14, marginBottom: 8 },
    emptyVoice: { alignSelf: "stretch", marginTop: 18, paddingHorizontal: 14 },
    earlierText: { ...typeScale.label, color: t.accent },
  });
}
