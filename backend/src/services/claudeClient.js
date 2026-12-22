import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config.js";

// L'SDK riprova da solo, con attesa crescente, su 429, 5xx (529 compreso) ed errori di rete.
export const claude = new Anthropic({
  apiKey: config.anthropicApiKey,
  maxRetries: config.claudeMaxRetries,
  timeout: config.claudeTimeoutMs,
});
