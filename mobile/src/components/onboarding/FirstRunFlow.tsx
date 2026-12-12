import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { Box, Cloud, CloudOff, Database, FolderCheck, Lock, MessageCircle, Monitor, PenLine } from "lucide-react-native";

import { ChoiceCard } from "@/components/onboarding/ChoiceCard";
import { InfoRow } from "@/components/onboarding/InfoRow";
import { OnboardingFrame } from "@/components/onboarding/OnboardingFrame";
import { BucketSettingsForm } from "@/components/BucketSettingsForm";
import { DropboxSettingsCard } from "@/components/DropboxSettingsCard";
import { setActiveSource } from "@/db";
import { openDemoWorkspace, DEMO_WORKSPACE_ID } from "@/dev/demo-seed";
import { haptics } from "@/haptics";
import { onboardingSteps, syncMethods, type SyncMethod } from "@/lib/first-run-setup";
import { syncFolderLabel } from "@/sync/folder";
import { scanSources } from "@/sync/sources";
import type { FoundSource } from "@/sync/switcher-sources";
import { useTheme, type as typeScale, type Theme } from "@/theme";
import { voiceConversationsSupported } from "@/voice/voice-settings";
import { resolveDropboxAppKey } from "@cairn/shared/sync/dropbox-config";

/**
 * Where the desktop app connects its half of the sync. Kept in one place so the
 * copy stays in lockstep with the desktop UI labels (Settings › Device Sync ›
 * "Choose folder…", see src/components/settings/SyncSettings.tsx).
 */
const DESKTOP_PATH = "Settings › Device Sync › Choose folder…";
/** How often to look again while waiting for the computer to publish. */
const POLL_MS = 6000;

type View_ = "welcome" | "choose" | SyncMethod;

interface Scan {
  /** Still on the first look. */
  checking: boolean;
  icloudReady: boolean;
  sources: FoundSource[];
}

const VIA_LABEL: Record<FoundSource["via"], string> = { icloud: "iCloud Drive", s3: "Your own bucket", dropbox: "Dropbox" };

/**
 * The first half of the iPhone first-run flow, shown before any workspace is
 * open on this phone (so outside the navigator): a welcome, then how this phone
 * reaches the workspace Cairn on the computer syncs (iCloud Drive, Dropbox or
 * the user's own bucket), with what to do on the computer for each and a live
 * list of workspaces as they appear. Sample data opens a local workspace that
 * never syncs. After a workspace opens, the rest of setup (AI, tools, voice)
 * carries on at `app/onboarding.tsx`, with the same progress stack.
 *
 * Scanning reuses `scanSources`, which also creates `iCloud Drive › Cairn › sync`
 * for the computer to find, and looks again every few seconds while waiting.
 */
export function FirstRunFlow({
  startAt,
  onConnected,
}: {
  /** "workspace" skips the welcome, e.g. when the last workspace was removed. */
  startAt: "welcome" | "workspace";
  onConnected: (workspaceId: string) => void;
}) {
  const t = useTheme();
  const s = useMemo(() => makeStyles(t), [t]);
  const steps = useMemo(() => onboardingSteps({ voice: voiceConversationsSupported }), []);
  const methods = useMemo(() => syncMethods({ dropbox: !!resolveDropboxAppKey() }), []);
  const [view, setView] = useState<View_>(startAt === "welcome" ? "welcome" : "choose");
  const [method, setMethod] = useState<SyncMethod>("icloud");
  const [scan, setScan] = useState<Scan>({ checking: true, icloudReady: false, sources: [] });
  const [scanning, setScanning] = useState(false);

  const look = useCallback(async () => {
    setScanning(true);
    try {
      const found = await scanSources();
      setScan({ checking: false, icloudReady: found.icloudReady, sources: found.sources });
    } catch {
      // The folder may just not be there yet; the next look tries again.
      setScan((prev) => ({ ...prev, checking: false }));
    } finally {
      setScanning(false);
    }
  }, []);

  // A first look straight away (it also creates the iCloud folder), then again
  // every few seconds while choosing or connecting, until a workspace appears.
  useEffect(() => {
    const id = setTimeout(() => void look(), 0);
    return () => clearTimeout(id);
  }, [look]);
  const waiting = view !== "welcome" && scan.sources.length === 0;
  useEffect(() => {
    if (!waiting) return;
    const iv = setInterval(() => void look(), POLL_MS);
    return () => clearInterval(iv);
  }, [waiting, look]);

  const connect = useCallback(
    (workspaceId: string) => {
      haptics.success();
      setActiveSource(workspaceId);
      onConnected(workspaceId);
    },
    [onConnected],
  );
  const sample = {
    label: "Explore with sample data",
    accessibilityHint: "Opens sample data that stays on this phone",
    onPress: () => {
      openDemoWorkspace();
      onConnected(DEMO_WORKSPACE_ID);
    },
  };

  const found =
    scan.sources.length > 0 ? (
      <View style={s.group}>
        <Text style={[s.overline, { color: t.textTertiary }]}>Ready to open</Text>
        {scan.sources.map((src) => (
          <ChoiceCard
            key={src.workspaceId}
            icon={<FolderCheck size={20} color={t.success} />}
            title={src.name ?? "Workspace"}
            detail={VIA_LABEL[src.via]}
            onPress={() => connect(src.workspaceId)}
            accessibilityHint="Opens this workspace on this phone"
          />
        ))}
      </View>
    ) : null;

  const waitingRow = (
    <View style={s.waitingRow}>
      {scanning || scan.checking ? <ActivityIndicator size="small" color={t.textTertiary} /> : <View style={[s.dot, { backgroundColor: t.textTertiary }]} />}
      <Text style={[s.caption, { color: t.textTertiary }]}>
        Waiting for your computer. This checks again every few seconds, and the workspace shows up here once it&apos;s there.
      </Text>
    </View>
  );

  const checkAgain = { label: scanning ? "Checking…" : "Check again", busy: scanning, onPress: () => void look() };

  if (view === "welcome") {
    return (
      <OnboardingFrame
        steps={steps}
        step="welcome"
        screenKey="welcome"
        title="Welcome to Cairn"
        subtitle="Notes, tasks and an AI that knows your work, kept on your own devices."
        primary={{ label: "Get started", onPress: () => setView("choose") }}
        secondary={sample}
      >
        <InfoRow icon={<PenLine size={20} color={t.accent} />} title="Your notes and boards" detail="In step with Cairn on your computer" />
        <InfoRow icon={<MessageCircle size={20} color={t.accent} />} title="Chat with your notes" detail="Ask, draft, edit and file, with the AI you choose" />
        <InfoRow icon={<Lock size={20} color={t.accent} />} title="Yours" detail="You choose where it syncs and which AI it uses" />
      </OnboardingFrame>
    );
  }

  if (view === "choose") {
    return (
      <OnboardingFrame
        steps={steps}
        step="workspace"
        screenKey="choose"
        title="Bring your workspace"
        subtitle="Your phone opens the workspace Cairn on your computer syncs. Pick how they reach each other."
        onBack={startAt === "welcome" ? () => setView("welcome") : undefined}
        primary={{ label: "Continue", onPress: () => setView(method) }}
        secondary={sample}
      >
        {found}
        <View style={s.group} accessibilityRole="radiogroup" accessibilityLabel="How this phone syncs">
          {scan.sources.length > 0 ? <Text style={[s.overline, { color: t.textTertiary }]}>Or connect another</Text> : null}
          {methods.map((m) => (
            <ChoiceCard
              key={m}
              role="radio"
              selected={method === m}
              onPress={() => setMethod(m)}
              {...METHOD_COPY[m]}
              icon={methodIcon(m, t)}
            />
          ))}
        </View>
      </OnboardingFrame>
    );
  }

  const back = () => setView("choose");

  if (view === "icloud") {
    const noICloud = !scan.checking && !scan.icloudReady;
    return (
      <OnboardingFrame
        steps={steps}
        step="workspace"
        screenKey="icloud"
        title="Connect with iCloud Drive"
        subtitle="Point Cairn on your Mac or PC at the folder this phone just made."
        onBack={back}
        primary={checkAgain}
        secondary={sample}
      >
        {found}
        {noICloud ? (
          <InfoRow
            icon={<CloudOff size={20} color={t.danger} />}
            title="iCloud isn't signed in"
            detail="Open the Settings app, sign in to iCloud with iCloud Drive on, then come back."
          />
        ) : (
          <>
            <InfoRow
              icon={<Cloud size={20} color={scan.icloudReady ? t.success : t.accent} />}
              title={scan.icloudReady ? "This phone is ready" : "Getting the folder ready…"}
              detail={syncFolderLabel()}
            />
            <InfoRow icon={<Monitor size={20} color={t.accent} />} title="On your computer, open Cairn" detail={DESKTOP_PATH} />
            <Text style={[s.caption, { color: t.textSecondary }]}>
              Choose {syncFolderLabel()}. Your workspace publishes there, then appears on this screen.
            </Text>
            {found ? null : waitingRow}
          </>
        )}
      </OnboardingFrame>
    );
  }

  return (
    <OnboardingFrame
      steps={steps}
      step="workspace"
      screenKey={view}
      title={view === "dropbox" ? "Connect with Dropbox" : "Connect your own bucket"}
      subtitle={
        view === "dropbox"
          ? "Sign in to the Dropbox account Cairn on your computer syncs through."
          : "Enter the same S3-compatible bucket and keys Cairn on your computer uses."
      }
      onBack={back}
      primary={checkAgain}
      secondary={sample}
    >
      {found}
      <View style={[s.card, { backgroundColor: t.surface, borderColor: t.border }]}>
        {view === "dropbox" ? <DropboxSettingsCard onChanged={() => void look()} /> : <BucketSettingsForm onChanged={() => void look()} />}
      </View>
      {found ? null : waitingRow}
    </OnboardingFrame>
  );
}

const METHOD_COPY: Record<SyncMethod, { title: string; detail: string; badge?: string }> = {
  icloud: { title: "iCloud Drive", detail: "The simplest way with Cairn on a Mac or PC", badge: "Recommended" },
  dropbox: { title: "Dropbox", detail: "Sign in to the account your computer uses" },
  bucket: { title: "Your own bucket", detail: "S3-compatible storage, with the same keys" },
};

function methodIcon(m: SyncMethod, t: Theme) {
  const color = t.accent;
  if (m === "icloud") return <Cloud size={20} color={color} />;
  if (m === "dropbox") return <Box size={20} color={color} />;
  return <Database size={20} color={color} />;
}

function makeStyles(_t: Theme) {
  return StyleSheet.create({
    group: { gap: 10 },
    overline: { ...typeScale.overline, marginTop: 4 },
    caption: { ...typeScale.caption, flex: 1 },
    waitingRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 4 },
    dot: { width: 8, height: 8, borderRadius: 4 },
    card: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 16 },
  });
}
