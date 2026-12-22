import * as acp from "@agentclientprotocol/sdk";
import { describe, expect, it, vi } from "vitest";
import { runOneShotAcpSession } from "./runner";
import type { AgentEvent } from "./types";

describe("runOneShotAcpSession", () => {
  it("initializes, prompts, maps updates, resolves a permission request, and closes the session", async () => {
    const events: AgentEvent[] = [];
    const permissions: string[] = [];
    const closedSessions: string[] = [];

    const fakeAgent = acp
      .agent({ name: "fake-agent" })
      .onRequest(acp.methods.agent.initialize, () => ({
        protocolVersion: acp.PROTOCOL_VERSION,
        agentCapabilities: {},
        agentInfo: { name: "fake-agent", version: "1.0.0" },
      }))
      .onRequest(acp.methods.agent.session.new, () => ({
        sessionId: "session-1",
      }))
      .onRequest(acp.methods.agent.session.prompt, async ({ client, params }) => {
        await client.notify(acp.methods.client.session.update, {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "Hello" },
          },
        });
        const answer = await client.request(
          acp.methods.client.session.requestPermission,
          {
            sessionId: params.sessionId,
            toolCall: {
              toolCallId: "tool-1",
              title: "Run a test",
              status: "pending",
            },
            options: [
              {
                optionId: "allow",
                name: "Allow once",
                kind: "allow_once",
              },
            ],
          },
        );
        if (answer.outcome.outcome !== "selected") {
          throw new Error("permission was unexpectedly cancelled");
        }
        await client.notify(acp.methods.client.session.update, {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "tool-1",
            title: "Run a test",
            status: "completed",
          },
        });
        return { stopReason: "end_turn" };
      })
      .onRequest(acp.methods.agent.session.close, ({ params }) => {
        closedSessions.push(params.sessionId);
        return {};
      });

    await runOneShotAcpSession({
      target: fakeAgent,
      agentId: "opencode",
      cwd: "/workspace",
      prompt: "Do the task",
      onEvent: (event) => events.push(event),
      requestPermission: async (request) => {
        permissions.push(request.title);
        return request.options[0]?.id;
      },
    });

    expect(permissions).toEqual(["Run a test"]);
    expect(closedSessions).toEqual(["session-1"]);
    expect(events).toEqual([
      { type: "text", text: "Hello" },
      {
        type: "tool",
        toolCallId: "tool-1",
        title: "Run a test",
        status: "completed",
      },
    ]);
  });

  it("selects a model from grouped options before prompting", async () => {
    let selectedModel: string | undefined;
    let prompted = false;
    const configOptions: Array<Extract<acp.SessionConfigOption, { type: "select" }>> = [
      {
        id: "model",
        name: "Model",
        category: "model",
        type: "select",
        currentValue: "provider/bad-model",
        options: [
          {
            group: "legacy",
            name: "Legacy",
            options: [{ value: "provider/bad-model", name: "Bad model" }],
          },
          {
            group: "recommended",
            name: "Recommended",
            options: [{ value: "provider/good-model", name: "Good model" }],
          },
        ],
      },
    ];

    const fakeAgent = acp
      .agent({ name: "model-agent" })
      .onRequest(acp.methods.agent.initialize, () => ({
        protocolVersion: acp.PROTOCOL_VERSION,
      }))
      .onRequest(acp.methods.agent.session.new, () => ({
        sessionId: "session-model",
        configOptions,
      }))
      .onRequest(acp.methods.agent.session.setConfigOption, ({ params }) => {
        selectedModel = String(params.value);
        return {
          configOptions: configOptions.map((option) => ({
            ...option,
            currentValue: selectedModel ?? option.currentValue,
          })),
        };
      })
      .onRequest(acp.methods.agent.session.prompt, () => {
        prompted = true;
        return { stopReason: "end_turn" };
      });

    await runOneShotAcpSession({
      target: fakeAgent,
      agentId: "opencode",
      cwd: "/workspace",
      prompt: "Use the good model",
      selectModel: async (selection) => {
        expect(selection.current).toBe("provider/bad-model");
        expect(selection.options).toEqual([
          { value: "provider/bad-model", label: "Bad model" },
          { value: "provider/good-model", label: "Good model" },
        ]);
        return "provider/good-model";
      },
      onEvent: () => undefined,
      requestPermission: async () => undefined,
    });

    expect(selectedModel).toBe("provider/good-model");
    expect(prompted).toBe(true);
  });

  it("skips setConfigOption when the current model is selected and aborts when dismissed", async () => {
    const setConfigOption = vi.fn(() => ({ configOptions: [] }));
    const closedSessions: string[] = [];

    const makeAgent = () =>
      acp
        .agent({ name: "model-noop-agent" })
        .onRequest(acp.methods.agent.initialize, () => ({
          protocolVersion: acp.PROTOCOL_VERSION,
        }))
        .onRequest(acp.methods.agent.session.new, () => ({
          sessionId: "session-model-noop",
          configOptions: [
            {
              id: "model",
              name: "Model",
              category: "model",
              type: "select",
              currentValue: "provider/default",
              options: [
                { value: "provider/default", name: "Default" },
                { value: "provider/alt", name: "Alt" },
              ],
            },
          ],
        }))
        .onRequest(acp.methods.agent.session.setConfigOption, setConfigOption)
        .onRequest(acp.methods.agent.session.prompt, () => ({
          stopReason: "end_turn",
        }))
        .onRequest(acp.methods.agent.session.close, ({ params }) => {
          closedSessions.push(params.sessionId);
          return {};
        });

    await runOneShotAcpSession({
      target: makeAgent(),
      agentId: "opencode",
      cwd: "/workspace",
      prompt: "Keep default",
      selectModel: async () => "provider/default",
      onEvent: () => undefined,
      requestPermission: async () => undefined,
    });
    expect(setConfigOption).not.toHaveBeenCalled();

    await expect(
      runOneShotAcpSession({
        target: makeAgent(),
        agentId: "opencode",
        cwd: "/workspace",
        prompt: "Cancelled selection",
        selectModel: async () => undefined,
        onEvent: () => undefined,
        requestPermission: async () => undefined,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(closedSessions).toEqual(["session-model-noop", "session-model-noop"]);
  });

  it("authenticates and retries the prompt once when auth is required", async () => {
    let authenticated = false;
    const events: AgentEvent[] = [];

    const fakeAgent = acp
      .agent({ name: "auth-agent" })
      .onRequest(acp.methods.agent.initialize, () => ({
        protocolVersion: acp.PROTOCOL_VERSION,
        authMethods: [
          {
            id: "fake-login",
            name: "Fake login",
            description: "Authenticate the test agent",
          },
        ],
      }))
      .onRequest(acp.methods.agent.authenticate, () => {
        authenticated = true;
        return {};
      })
      .onRequest(acp.methods.agent.session.new, () => ({
        sessionId: "session-auth",
      }))
      .onRequest(acp.methods.agent.session.prompt, async ({ client, params }) => {
        if (!authenticated) {
          throw new acp.RequestError(
            -32000,
            "Authentication required: provider authentication required",
          );
        }
        await client.notify(acp.methods.client.session.update, {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "Authenticated" },
          },
        });
        return { stopReason: "end_turn" };
      });

    await runOneShotAcpSession({
      target: fakeAgent,
      agentId: "opencode",
      cwd: "/workspace",
      prompt: "Run after login",
      authenticate: async ({ methods }) => {
        expect(methods).toEqual([
          {
            id: "fake-login",
            label: "Fake login",
            description: "Authenticate the test agent",
            type: "agent",
          },
        ]);
        return { type: "agent", methodId: "fake-login" };
      },
      onEvent: (event) => events.push(event),
      requestPermission: async () => undefined,
    });

    expect(authenticated).toBe(true);
    expect(events).toEqual([{ type: "text", text: "Authenticated" }]);
  });

  it("forwards AbortSignal to session.cancel and closes the session in finally", async () => {
    const abort = new AbortController();
    let cancelReceived = false;
    let releasePrompt: (() => void) | undefined;
    const closedSessions: string[] = [];

    const fakeAgent = acp
      .agent({ name: "cancellable-agent" })
      .onRequest(acp.methods.agent.initialize, () => ({
        protocolVersion: acp.PROTOCOL_VERSION,
      }))
      .onRequest(acp.methods.agent.session.new, () => ({
        sessionId: "session-cancel",
      }))
      .onNotification(acp.methods.agent.session.cancel, () => {
        cancelReceived = true;
        releasePrompt?.();
      })
      .onRequest(acp.methods.agent.session.prompt, async ({ client, params }) => {
        await client.notify(acp.methods.client.session.update, {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "Working..." },
          },
        });
        await new Promise<void>((resolve) => {
          releasePrompt = resolve;
          if (cancelReceived) resolve();
        });
        return { stopReason: "cancelled" };
      })
      .onRequest(acp.methods.agent.session.close, ({ params }) => {
        closedSessions.push(params.sessionId);
        return {};
      });

    await expect(
      runOneShotAcpSession({
        target: fakeAgent,
        agentId: "codex",
        cwd: "/workspace",
        prompt: "Long task",
        signal: abort.signal,
        onEvent: (event) => {
          if (event.type === "text") abort.abort();
        },
        requestPermission: async () => undefined,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });

    expect(cancelReceived).toBe(true);
    expect(closedSessions).toEqual(["session-cancel"]);
  });

  it("rejects immediately when the signal is already aborted", async () => {
    const abort = new AbortController();
    abort.abort();
    const initialize = vi.fn(() => ({ protocolVersion: acp.PROTOCOL_VERSION }));
    const fakeAgent = acp
      .agent({ name: "unused-agent" })
      .onRequest(acp.methods.agent.initialize, initialize);

    await expect(
      runOneShotAcpSession({
        target: fakeAgent,
        agentId: "opencode",
        cwd: "/workspace",
        prompt: "Never runs",
        signal: abort.signal,
        onEvent: () => undefined,
        requestPermission: async () => undefined,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });

    expect(initialize).not.toHaveBeenCalled();
  });

  it("authenticates and retries session.new when auth is required before session creation", async () => {
    let authenticated = false;
    let prompted = false;

    const fakeAgent = acp
      .agent({ name: "session-auth-agent" })
      .onRequest(acp.methods.agent.initialize, () => ({
        protocolVersion: acp.PROTOCOL_VERSION,
        authMethods: [{ id: "cli-login", name: "CLI login" }],
      }))
      .onRequest(acp.methods.agent.authenticate, () => {
        authenticated = true;
        return {};
      })
      .onRequest(acp.methods.agent.session.new, () => {
        if (!authenticated) {
          throw new acp.RequestError(-32000, "Authentication required");
        }
        return { sessionId: "session-after-auth" };
      })
      .onRequest(acp.methods.agent.session.prompt, () => {
        prompted = true;
        return { stopReason: "end_turn" };
      });

    await runOneShotAcpSession({
      target: fakeAgent,
      agentId: "codex",
      cwd: "/workspace",
      prompt: "Run after session.new auth",
      authenticate: async () => ({ type: "agent", methodId: "cli-login" }),
      onEvent: () => undefined,
      requestPermission: async () => undefined,
    });

    expect(authenticated).toBe(true);
    expect(prompted).toBe(true);
  });

  it("closes the session in finally even when prompting fails", async () => {
    const closedSessions: string[] = [];

    const fakeAgent = acp
      .agent({ name: "failing-agent" })
      .onRequest(acp.methods.agent.initialize, () => ({
        protocolVersion: acp.PROTOCOL_VERSION,
      }))
      .onRequest(acp.methods.agent.session.new, () => ({
        sessionId: "session-failing",
      }))
      .onRequest(acp.methods.agent.session.prompt, () => {
        throw new acp.RequestError(-32000, "Provider exploded");
      })
      .onRequest(acp.methods.agent.session.close, ({ params }) => {
        closedSessions.push(params.sessionId);
        return {};
      });

    await expect(
      runOneShotAcpSession({
        target: fakeAgent,
        agentId: "opencode",
        cwd: "/workspace",
        prompt: "Trigger error",
        onEvent: () => undefined,
        requestPermission: async () => undefined,
      }),
    ).rejects.toThrow("Provider exploded");

    expect(closedSessions).toEqual(["session-failing"]);
  });

  it("rejects when the agent negotiates an unsupported protocol version", async () => {
    const fakeAgent = acp
      .agent({ name: "future-agent" })
      .onRequest(acp.methods.agent.initialize, () => ({
        protocolVersion: acp.PROTOCOL_VERSION + 1,
      }));

    await expect(
      runOneShotAcpSession({
        target: fakeAgent,
        agentId: "opencode",
        cwd: "/workspace",
        prompt: "Do the task",
        onEvent: () => undefined,
        requestPermission: async () => undefined,
      }),
    ).rejects.toThrow("protocol version");
  });
});
