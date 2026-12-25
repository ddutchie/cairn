import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { createRouteStream } from "./provider";
import { isOffline } from "./reachability";

const NOT_FOUND = "Connection error.: getaddrinfo ENOTFOUND";
const up = () => true, down = () => false;

describe("isOffline", () => {
  it("takes an unknown host for a wrong address, unless this machine has no network", () => {
    expect(isOffline(NOT_FOUND, "https://typo.example/v1", up)).toBe(false);
    expect(isOffline(NOT_FOUND, "https://typo.example/v1", down)).toBe(true);
    expect(isOffline("connect ENETUNREACH", "https://typo.example/v1", up)).toBe(true);
    expect(isOffline("connect ECONNREFUSED", "http://127.0.0.1:1/v1", down)).toBe(false);
  });

  it.each(["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"] as const)("remembers a host that answered, even with an error (%s)", async (api) => {
    const server = http.createServer((_req, res) => { res.writeHead(429, { "retry-after": "7", "content-type": "application/json" }); res.end('{"error":{"message":"slow down"}}'); });
    await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
    try {
      const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
      expect(isOffline(NOT_FOUND, baseUrl, up)).toBe(false);
      const { model, streamFn } = createRouteStream({ api, baseUrl, model: "m", apiKey: "k" });
      let after: string | undefined;
      await streamFn(model, { systemPrompt: "", messages: [{ role: "user", content: "hi", timestamp: 1 }] }, { onResponse: (r) => { after = r.headers["retry-after"]; } }).result();
      expect(isOffline(NOT_FOUND, baseUrl, up)).toBe(true);
      // Google's client drops the headers; its wait is read from the error body instead.
      expect(after).toBe(api === "google-generative-ai" ? undefined : "7");
    } finally { server.close(); }
  });

  it("remembers a Gemini host from a reply that worked", async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "hi" }] }, finishReason: "STOP" }] })}\n\n`);
    });
    await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
    try {
      const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
      const { model, streamFn } = createRouteStream({ api: "google-generative-ai", baseUrl, model: "m", apiKey: "k" });
      const reply = await streamFn(model, { systemPrompt: "", messages: [{ role: "user", content: "hi", timestamp: 1 }] }).result();
      expect(reply.stopReason).toBe("stop");
      expect(isOffline(NOT_FOUND, baseUrl, up)).toBe(true);
    } finally { server.close(); }
  });
});
