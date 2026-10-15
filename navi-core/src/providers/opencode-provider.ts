import { randomUUID } from "node:crypto"
import { PROVIDER_OPENCODE, type ProviderName } from "../config/provider.js"
import { OpenAIProvider } from "./openai-provider.js"

export const DEFAULT_OPENCODE_USER_AGENT = "navi-core/0.1.0"
export const DEFAULT_OPENCODE_CLIENT = "navi-core"

/**
 * OpenCode Go requires clients to identify themselves on every request:
 *
 * - A non-generic `User-Agent` (default: `navi-core/0.1.0`). Without it the
 *   gateway sees a generic SDK/HTTP-library name and may reject the traffic.
 * - A stable session ID in the `x-opencode-session` header, used to optimize
 *   routing and prompt caching. Generated once per provider instance (random
 *   UUID by default) and overridable via `OPENCODE_SESSION_ID`.
 * - The client name in the `x-opencode-client` header.
 *
 * `getConversationHeaders` overrides the default session ID per request so each
 * conversation gets its own stable routing/caching affinity.
 */
export class OpencodeProvider extends OpenAIProvider {
    readonly name: ProviderName = PROVIDER_OPENCODE

    constructor(
        apiKey: string,
        baseUrl?: string,
        sessionId: string = randomUUID(),
        userAgent: string = DEFAULT_OPENCODE_USER_AGENT,
        client: string = DEFAULT_OPENCODE_CLIENT,
    ) {
        super(
            apiKey,
            baseUrl,
            {
                "x-opencode-session": sessionId,
                "x-opencode-client": client,
            },
            userAgent,
        )
    }

    getConversationHeaders(sessionId: string): Record<string, string> {
        return {
            "x-opencode-session": sessionId,
            "x-opencode-session-id": sessionId,
        }
    }
}
