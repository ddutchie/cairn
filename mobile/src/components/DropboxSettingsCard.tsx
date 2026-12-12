/**
 * Sign in to Dropbox on this phone, so workspaces the desktop syncs through
 * Dropbox open here too. Used in Settings → Sync and in first-run onboarding,
 * which has no navigator, so this is a plain component and not a screen.
 *
 * Cairn only sees its own app folder in the user's Dropbox (Apps/<app name>/).
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from "react-native";
import { getDropboxStatus, signInWithDropbox, signOutOfDropbox, type DropboxStatus } from "@/sync/dropbox";
import { useTheme, type as typeScale, type Theme } from "@/theme";
import { haptics } from "@/haptics";

export function DropboxSettingsCard({ onChanged }: { onChanged?: () => void }) {
  const t = useTheme();
  const s = useMemo(() => makeStyles(t), [t]);
  const [status, setStatus] = useState<DropboxStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    getDropboxStatus()
      .then(setStatus)
      .catch(() => setStatus({ available: false, signedIn: false, email: null, displayName: null }));
  }, []);
  useEffect(load, [load]);

  const signIn = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await signInWithDropbox();
      if (result.status === "error") {
        setError(result.error);
        haptics.error();
        return;
      }
      if (result.status === "signed-in") {
        haptics.success();
        load();
        onChanged?.();
      }
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    setBusy(true);
    try {
      await signOutOfDropbox();
      load();
      onChanged?.();
    } finally {
      setBusy(false);
    }
  };

  if (!status) return <ActivityIndicator color={t.textTertiary} />;

  if (!status.available) {
    return <Text style={s.help}>Dropbox sign-in isn&apos;t set up in this version of Cairn yet.</Text>;
  }

  if (status.signedIn) {
    const who = status.email || status.displayName || "your Dropbox account";
    return (
      <View>
        <View style={s.statusRow}>
          <View style={[s.dot, { backgroundColor: t.success }]} />
          <Text style={s.value} numberOfLines={1}>
            {who}
          </Text>
        </View>
        <Text style={s.help}>Workspaces your computer syncs through Dropbox show up in the workspace list.</Text>
        <Pressable style={[s.secondary, busy && s.disabled]} onPress={() => void signOut()} disabled={busy} accessibilityRole="button">
          <Text style={[s.secondaryText, { color: t.danger }]}>Sign out on this phone</Text>
        </Pressable>
        <Text style={s.help}>Signing out only forgets the sign-in here. Nothing in your Dropbox is deleted.</Text>
      </View>
    );
  }

  return (
    <View>
      <Text style={s.help}>
        If your computer syncs through Dropbox, sign in to the same Dropbox account here. Cairn only sees its own app
        folder in your Dropbox.
      </Text>
      <Pressable
        style={[s.primary, busy && s.disabled]}
        onPress={() => void signIn()}
        disabled={busy}
        accessibilityRole="button"
      >
        {busy ? <ActivityIndicator color={t.accentFg} /> : <Text style={s.primaryText}>Sign in with Dropbox</Text>}
      </Pressable>
      {error && <Text style={s.error}>{error}</Text>}
    </View>
  );
}

function makeStyles(t: Theme) {
  return StyleSheet.create({
    statusRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10 },
    dot: { width: 9, height: 9, borderRadius: 5 },
    value: { ...typeScale.control, color: t.textPrimary, flex: 1 },
    help: { ...typeScale.caption, color: t.textTertiary, marginTop: 10, lineHeight: 18 },
    error: { ...typeScale.caption, color: t.danger, marginTop: 12, lineHeight: 18 },
    primary: { backgroundColor: t.accent, paddingVertical: 12, paddingHorizontal: 18, borderRadius: 12, alignItems: "center", marginTop: 14 },
    primaryText: { ...typeScale.control, color: t.accentFg },
    secondary: { paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: t.border, marginTop: 14, alignSelf: "flex-start" },
    secondaryText: { ...typeScale.control, color: t.accent },
    disabled: { opacity: 0.6 },
  });
}
