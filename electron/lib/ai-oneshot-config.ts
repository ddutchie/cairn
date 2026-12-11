/**
 * The saved "AI & Chat" connection as a one-shot `LLMConfig`, for main-process
 * features that make a single model call on their own (people autofill, quick
 * capture). Returns null when AI isn't set up: a remote endpoint with no key.
 * The key is resolved from the keychain for this request only.
 */
import { getCachedConfig } from "./config-cache";
import { isLocalEndpoint, normaliseBaseUrl, type LLMConfig } from "./llm";
import { DEFAULT_LLM } from "./llm-config";
import { resolveLlmApiKey } from "./secure-store";

export function savedAiOneShotConfig(): LLMConfig | null {
  const cached = getCachedConfig().aiConfig;
  const baseUrl = normaliseBaseUrl(cached?.baseUrl || DEFAULT_LLM.baseUrl);
  const model = cached?.model || DEFAULT_LLM.model;
  const keyRef = cached?.apiKey || "";
  if (!keyRef && !isLocalEndpoint(baseUrl)) return null;
  const apiMode = cached?.savedProviders?.find((p) => p.id === cached?.activeProviderId)?.apiMode as
    ("responses" | "completions" | "anthropic-messages" | undefined);
  return { baseUrl, model, apiKey: resolveLlmApiKey(keyRef), apiMode };
}
