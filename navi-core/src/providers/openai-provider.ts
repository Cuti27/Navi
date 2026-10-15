import type { LanguageModel } from "ai"
import { createOpenAI, type OpenAIProvider as OpenAIProviderConfig } from "@ai-sdk/openai"
import { PROVIDER_OPENAI, type ProviderName } from "../config/provider.js"
import type { AIProvider } from "./ai-provider.js"

/**
 * Wraps the global `fetch` so outgoing requests identify the client with a
 * custom `User-Agent`. The AI SDK appends its own SDK/runtime suffixes, so the
 * header must be rewritten on the final request instead of via `headers`.
 */
function fetchWithUserAgent(userAgent: string): typeof fetch {
    return (input, init) => {
        const headers = new Headers(init?.headers)
        headers.set("user-agent", userAgent)
        return fetch(input, { ...init, headers })
    }
}

export class OpenAIProvider implements AIProvider {
    readonly name: ProviderName = PROVIDER_OPENAI
    private readonly client: OpenAIProviderConfig

    constructor(
        apiKey: string,
        baseUrl?: string,
        headers?: Record<string, string>,
        userAgent?: string,
    ) {
        this.client = createOpenAI({
            apiKey,
            baseURL: baseUrl,
            headers,
            fetch: userAgent ? fetchWithUserAgent(userAgent) : undefined,
        })
    }

    getModel(modelId: string): LanguageModel {
        // Force the chat completions API, which is the OpenAI-compatible
        // endpoint supported by OpenCode and most OpenAI-compatible proxies.
        return this.client.chat(modelId)
    }
}
