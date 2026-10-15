import { describe, it, expect, vi, beforeEach } from "vitest"
import { createOpenAI } from "@ai-sdk/openai"

vi.mock("@ai-sdk/openai", () => ({
    createOpenAI: vi.fn().mockReturnValue({ chat: vi.fn() }),
}))

import {
    OpencodeProvider,
    DEFAULT_OPENCODE_CLIENT,
} from "../opencode-provider.js"

const mockedCreateOpenAI = vi.mocked(createOpenAI)

describe("OpencodeProvider", () => {
    beforeEach(() => {
        mockedCreateOpenAI.mockClear()
    })

    it("always sends an x-opencode-session header", () => {
        new OpencodeProvider("sk-test")
        const [call] = mockedCreateOpenAI.mock.calls
        const headers = call?.[0]?.headers
        expect(headers?.["x-opencode-session"]).toBeDefined()
    })

    it("generates a stable session ID by default", () => {
        const provider = new OpencodeProvider("sk-test")
        expect(provider.name).toBe("opencode")
        const [call] = mockedCreateOpenAI.mock.calls
        expect(call?.[0]?.headers?.["x-opencode-session"]).toMatch(/^[0-9a-f-]{36}$/)
    })

    it("identifies itself with the x-opencode-client header", () => {
        new OpencodeProvider("sk-test")
        const [call] = mockedCreateOpenAI.mock.calls
        expect(call?.[0]?.headers?.["x-opencode-client"]).toBe(DEFAULT_OPENCODE_CLIENT)
    })

    it("overrides the outgoing user-agent via a custom fetch", async () => {
        new OpencodeProvider("sk-test")
        const [call] = mockedCreateOpenAI.mock.calls
        const customFetch = call?.[0]?.fetch as typeof fetch
        expect(typeof customFetch).toBe("function")

        const globalFetch = vi
            .spyOn(globalThis, "fetch")
            .mockResolvedValue(new Response("ok"))
        await customFetch("https://example.com", {
            headers: { "user-agent": "ai-sdk/openai/4.0.0" },
        })
        const init = globalFetch.mock.calls[0]?.[1] as RequestInit
        const headers = new Headers(init.headers)
        expect(headers.get("user-agent")).not.toContain("ai-sdk")
        expect(headers.get("user-agent")).toMatch(/^navi-core\//)
        globalFetch.mockRestore()
    })

    it("uses the provided session ID, user agent and client", () => {
        new OpencodeProvider("sk-test", "https://opencode.example.com", "mi-session", "navi/1.0", "navi")
        expect(mockedCreateOpenAI).toHaveBeenCalledWith(
            expect.objectContaining({
                apiKey: "sk-test",
                baseURL: "https://opencode.example.com",
                headers: {
                    "x-opencode-session": "mi-session",
                    "x-opencode-client": "navi",
                },
            }),
        )
    })

    it("scopes requests to a conversation via getConversationHeaders", () => {
        const provider = new OpencodeProvider("sk-test")
        expect(provider.getConversationHeaders?.("session-42")).toEqual({
            "x-opencode-session": "session-42",
            "x-opencode-session-id": "session-42",
        })
    })
})
