import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config.js";

export const claude = new Anthropic({ apiKey: config.anthropicApiKey });
