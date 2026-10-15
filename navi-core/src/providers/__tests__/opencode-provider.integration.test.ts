import { describe, it, expect, afterEach } from "vitest"
import http from "node:http"
import { generateText } from "ai"
import { OpencodeProvider } from "../opencode-provider.js"

function createCompletionResponse() {
    return JSON.stringify({
        id: "chatcmpl-1",
        object: "chat.completion",
        created: 0,
        model: "test-model",
        choices: [
            { index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    })
}

describe("OpencodeProvider (integration)", () => {
    let server: http.Server | undefined

    afterEach(async () => {
        if (server) {
            const closing = server
            server = undefined
            await new Promise<void>((resolve) => closing.close(() => resolve()))
        }
    })

    async function startServer(onRequest: (headers: http.IncomingHttpHeaders) => void) {
        server = http.createServer((req, res) => {
            onRequest(req.headers)
            res.setHeader("content-type", "application/json")
            res.end(createCompletionResponse())
        })
        await new Promise<void>((resolve) => server!.listen(0, resolve))
        return (server.address() as { port: number }).port
    }

    it("sends the OpenCode Go identification headers over the wire", async () => {
        let captured: http.IncomingHttpHeaders = {}
        const port = await startServer((headers) => {
            captured = headers
        })

        const provider = new OpencodeProvider("sk-test", `http://127.0.0.1:${port}/v1`)

        await generateText({
            model: provider.getModel("test-model"),
            prompt: "hola",
            headers: provider.getConversationHeaders?.("conv-123"),
        })

        expect(captured["user-agent"]).toBe("navi-core/0.1.0")
        expect(captured["x-opencode-session"]).toBe("conv-123")
        expect(captured["x-opencode-session-id"]).toBe("conv-123")
        expect(captured["x-opencode-client"]).toBe("navi-core")
    })

    it("falls back to the configured session ID when no conversation is given", async () => {
        let captured: http.IncomingHttpHeaders = {}
        const port = await startServer((headers) => {
            captured = headers
        })

        const provider = new OpencodeProvider(
            "sk-test",
            `http://127.0.0.1:${port}/v1`,
            "fallback-session",
        )

        await generateText({
            model: provider.getModel("test-model"),
            prompt: "hola",
        })

        expect(captured["x-opencode-session"]).toBe("fallback-session")
        expect(captured["user-agent"]).toBe("navi-core/0.1.0")
    })
})
