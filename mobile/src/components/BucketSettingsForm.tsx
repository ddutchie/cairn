/**
 * Add the user's own S3-compatible bucket on this phone (Cloudflare R2,
 * Backblaze B2, Supabase Storage, Amazon S3, MinIO), so workspaces the
 * desktop syncs through a bucket can open here too. Used in Settings → Sync
 * and in first-run onboarding, which has no navigator, so this is a plain
 * component and not a screen.
 *
 * Nothing is kept until the bucket passes a check (list, write and delete a
 * small file). The keys then live in the iOS keychain; the secret is never
 * shown again.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator } from "react-native";
import { S3_PROVIDERS, presetEndpoint, type S3Provider } from "@cairn/shared/sync/s3-store";
import { bucketLabel, bucketSummary, forgetBucket, saveBucket, type BucketSummary } from "@/sync/bucket";
import { useTheme, type as typeScale, withAlpha, type Theme } from "@/theme";
import { haptics } from "@/haptics";

export function BucketSettingsForm({ onChanged }: { onChanged?: () => void }) {
  const t = useTheme();
  const s = useMemo(() => makeStyles(t), [t]);
  const [saved, setSaved] = useState<BucketSummary | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [provider, setProvider] = useState<S3Provider>("r2");
  const [account, setAccount] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [region, setRegion] = useState("auto");
  const [bucket, setBucket] = useState("");
  const [prefix, setPrefix] = useState("cairn");
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    bucketSummary()
      .then(setSaved)
      .catch(() => setSaved(null));
  }, []);
  useEffect(load, [load]);

  const preset = S3_PROVIDERS.find((p) => p.id === provider) ?? S3_PROVIDERS[0];
  const derived = presetEndpoint(provider, region, account);
  const needsEndpoint = provider === "minio" || provider === "other";

  const pickProvider = (id: S3Provider) => {
    haptics.selection();
    setProvider(id);
    setRegion(S3_PROVIDERS.find((p) => p.id === id)?.defaultRegion ?? "us-east-1");
    setError(null);
  };

  const save = async () => {
    const ep = needsEndpoint ? endpoint.trim() : (derived ?? "");
    if (!ep) {
      setError(preset.accountHint ? `Fill in the ${preset.accountHint.toLowerCase()}.` : "Fill in the region.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const problem = await saveBucket({ provider, endpoint: ep, region, bucket, prefix, accessKeyId, secretAccessKey: secret });
      if (problem) {
        setError(problem);
        haptics.error();
        return;
      }
      haptics.success();
      setSecret("");
      setEditing(false);
      load();
      onChanged?.();
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await forgetBucket();
      load();
      onChanged?.();
    } finally {
      setBusy(false);
    }
  };

  if (saved === undefined) return <ActivityIndicator color={t.textTertiary} />;

  if (saved && !editing) {
    const label = S3_PROVIDERS.find((p) => p.id === saved.provider)?.label ?? "S3";
    return (
      <View>
        <View style={s.statusRow}>
          <View style={[s.dot, { backgroundColor: t.success }]} />
          <Text style={s.value}>{bucketLabel(saved)}</Text>
        </View>
        <Text style={s.help}>
          {label} · key ending {saved.accessKeyHint}. Workspaces your computer syncs through this bucket show up in the
          workspace list.
        </Text>
        <View style={s.row}>
          <Pressable style={s.secondary} onPress={() => setEditing(true)} disabled={busy} accessibilityRole="button">
            <Text style={s.secondaryText}>Change</Text>
          </Pressable>
          <Pressable style={s.secondary} onPress={() => void remove()} disabled={busy} accessibilityRole="button">
            <Text style={[s.secondaryText, { color: t.danger }]}>Remove from this phone</Text>
          </Pressable>
        </View>
        <Text style={s.help}>Removing it only forgets the keys here. Nothing in the bucket is deleted.</Text>
      </View>
    );
  }

  if (!saved && !editing) {
    return (
      <View>
        <Text style={s.help}>
          If your computer syncs through your own S3-compatible bucket (Cloudflare R2, Backblaze B2, Supabase Storage,
          Amazon S3 or MinIO), add the same bucket here.
        </Text>
        <Pressable style={s.secondary} onPress={() => setEditing(true)} accessibilityRole="button">
          <Text style={s.secondaryText}>Add a bucket</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View>
      <Text style={s.label}>Service</Text>
      <View style={s.chips}>
        {S3_PROVIDERS.map((p) => (
          <Pressable
            key={p.id}
            onPress={() => pickProvider(p.id)}
            style={[s.chip, provider === p.id && s.chipOn]}
            accessibilityRole="button"
            accessibilityState={{ selected: provider === p.id }}
          >
            <Text style={[s.chipText, provider === p.id && s.chipTextOn]}>{p.label}</Text>
          </Pressable>
        ))}
      </View>

      {preset.accountHint && <Field s={s} t={t} label={preset.accountHint} value={account} onChange={setAccount} />}
      {needsEndpoint && (
        <Field s={s} t={t} label="Endpoint" value={endpoint} onChange={setEndpoint} placeholder="https://s3.example.com" keyboard="url" />
      )}
      <Field s={s} t={t} label="Region" value={region} onChange={setRegion} />
      <Field s={s} t={t} label="Bucket" value={bucket} onChange={setBucket} />
      <Field s={s} t={t} label="Folder in the bucket" value={prefix} onChange={setPrefix} />
      <Field s={s} t={t} label="Access key ID" value={accessKeyId} onChange={setAccessKeyId} />
      <Field s={s} t={t} label="Secret access key" value={secret} onChange={setSecret} secure />
      <Text style={s.help}>Use the same bucket and folder as your computer. The keys stay in this phone&apos;s keychain.</Text>

      {error && (
        <Text style={s.error} accessibilityRole="alert">
          {error}
        </Text>
      )}

      <View style={s.row}>
        <Pressable style={[s.primary, busy && s.disabled]} onPress={() => void save()} disabled={busy} accessibilityRole="button">
          {busy ? <ActivityIndicator color={t.accentFg} /> : <Text style={s.primaryText}>Check and save</Text>}
        </Pressable>
        <Pressable
          style={s.secondary}
          onPress={() => {
            setEditing(false);
            setError(null);
            setSecret("");
          }}
          disabled={busy}
          accessibilityRole="button"
        >
          <Text style={s.secondaryText}>Cancel</Text>
        </Pressable>
      </View>
    </View>
  );
}

function Field({
  s,
  t,
  label,
  value,
  onChange,
  placeholder,
  secure,
  keyboard,
}: {
  s: ReturnType<typeof makeStyles>;
  t: Theme;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  secure?: boolean;
  keyboard?: "url";
}) {
  return (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        style={s.input}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={t.textTertiary}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry={secure}
        textContentType={secure ? "password" : "none"}
        keyboardType={keyboard === "url" ? "url" : "default"}
        accessibilityLabel={label}
      />
    </View>
  );
}

function makeStyles(t: Theme) {
  return StyleSheet.create({
    statusRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10 },
    dot: { width: 9, height: 9, borderRadius: 5 },
    value: { ...typeScale.control, color: t.textPrimary, flex: 1 },
    help: { ...typeScale.caption, color: t.textTertiary, marginTop: 10, lineHeight: 18 },
    label: { ...typeScale.label, color: t.textSecondary, marginTop: 12, marginBottom: 6 },
    field: {},
    input: {
      ...typeScale.body,
      color: t.textPrimary,
      backgroundColor: t.surface,
      borderWidth: 1,
      borderColor: t.border,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: t.border },
    chipOn: { borderColor: t.accent, backgroundColor: withAlpha(t.accent, 0.12) },
    chipText: { ...typeScale.caption, color: t.textSecondary },
    chipTextOn: { color: t.accent, fontWeight: "600" },
    error: { ...typeScale.caption, color: t.danger, marginTop: 12, lineHeight: 18 },
    row: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 14 },
    primary: { backgroundColor: t.accent, paddingVertical: 12, paddingHorizontal: 18, borderRadius: 12, alignItems: "center", minWidth: 140 },
    primaryText: { ...typeScale.control, color: t.accentFg },
    secondary: { paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: t.border, marginTop: 4 },
    secondaryText: { ...typeScale.control, color: t.accent },
    disabled: { opacity: 0.6 },
  });
}
