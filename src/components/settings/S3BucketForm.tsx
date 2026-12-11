"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { syncClient } from "@/lib/ipc/sync";
import { S3_PROVIDERS, presetEndpoint } from "../../../shared/sync/s3-store";
import type { S3ProviderId } from "../../../shared/types/sync";

/**
 * Add an S3-compatible bucket on this computer. The app tests the bucket
 * (list, write, delete a check file) before it keeps the keys.
 */
export function S3BucketForm({ onSaved, onCancel }: { onSaved: () => void; onCancel: () => void }) {
  const [provider, setProvider] = useState<S3ProviderId>("r2");
  const preset = S3_PROVIDERS.find((p) => p.id === provider)!;
  const [account, setAccount] = useState("");
  const [region, setRegion] = useState(preset.defaultRegion);
  const [customEndpoint, setCustomEndpoint] = useState("");
  const [bucket, setBucket] = useState("");
  const [prefix, setPrefix] = useState("cairn");
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const needsEndpoint = provider === "minio" || provider === "other";
  const endpoint = needsEndpoint ? customEndpoint.trim() : presetEndpoint(provider, region, account) ?? "";
  const ready = !!endpoint && !!region.trim() && !!bucket.trim() && !!accessKeyId.trim() && !!secretAccessKey.trim();

  const choose = (next: S3ProviderId) => {
    setProvider(next);
    setRegion(S3_PROVIDERS.find((p) => p.id === next)!.defaultRegion);
    setError(null);
  };

  const onSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const result = await syncClient.s3Save({ provider, endpoint, region, bucket, prefix, accessKeyId, secretAccessKey });
      if (result.status === "error") setError(result.error);
      else onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const field = (label: string, input: React.ReactNode, hint?: string) => (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-[var(--text-secondary)]">{label}</span>
      {input}
      {hint && <span className="block text-xs text-[var(--text-tertiary)]">{hint}</span>}
    </label>
  );

  return (
    <div className="mt-2 p-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] space-y-3 animate-fade-in">
      {field(
        "Service",
        <Select<S3ProviderId>
          ariaLabel="Service"
          value={provider}
          options={S3_PROVIDERS.map((p) => ({ value: p.id, label: p.label }))}
          onChange={choose}
        />,
      )}
      {preset.accountHint &&
        field(preset.accountHint, <Input value={account} onChange={(e) => setAccount(e.target.value)} className="text-xs" />)}
      {needsEndpoint &&
        field(
          "Endpoint",
          <Input
            value={customEndpoint}
            onChange={(e) => setCustomEndpoint(e.target.value)}
            placeholder="https://s3.example.com"
            className="text-xs"
          />,
          "Must start with https://, unless the server runs on this computer.",
        )}
      {field("Region", <Input value={region} onChange={(e) => setRegion(e.target.value)} className="text-xs" />)}
      {field("Bucket", <Input value={bucket} onChange={(e) => setBucket(e.target.value)} className="text-xs" />)}
      {field(
        "Folder in the bucket",
        <Input value={prefix} onChange={(e) => setPrefix(e.target.value)} className="text-xs" />,
        "Cairn keeps its files here. Use the same folder on every device.",
      )}
      {field(
        "Access key ID",
        <Input value={accessKeyId} onChange={(e) => setAccessKeyId(e.target.value)} autoComplete="off" spellCheck={false} className="text-xs" />,
      )}
      {field(
        "Secret access key",
        <Input
          type="password"
          value={secretAccessKey}
          onChange={(e) => setSecretAccessKey(e.target.value)}
          autoComplete="off"
          className="text-xs"
        />,
        "Kept in this computer's keychain. A key limited to this one bucket is safest.",
      )}
      {!needsEndpoint && endpoint && <p className="text-xs text-[var(--text-tertiary)] break-all">Endpoint: {endpoint}</p>}
      {error && (
        <p role="alert" className="text-xs text-[var(--danger)]">
          {error}
        </p>
      )}
      <div className="flex gap-2 justify-end">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button variant="default" size="sm" onClick={onSave} disabled={!ready || saving}>
          {saving ? "Checking the bucket…" : "Check and save"}
        </Button>
      </div>
    </div>
  );
}
