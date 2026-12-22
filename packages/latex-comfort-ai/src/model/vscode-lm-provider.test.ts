import { describe, expect, it, vi } from "vitest";
import {
  createVscodeLmProvider,
  type CancellationTokenSourceLike,
} from "./vscode-lm-provider";

const baseConfig = {
  kind: "vscode-lm" as const,
  model: "gpt",
  maxChars: 12000,
  temperature: 0.2,
};

function fakeTokenSource() {
  const token = { isCancellationRequested: false };
  const cancel = vi.fn(() => {
    token.isCancellationRequested = true;
  });
  const dispose = vi.fn();
  const source: CancellationTokenSourceLike = { token, cancel, dispose };
  return { source, token, cancel, dispose };
}

describe("VS Code language model provider", () => {
  it("uses the selected model, forwards a cancellation token, and disposes it", async () => {
    const { source, token, cancel, dispose } = fakeTokenSource();
    const sendRequest = vi.fn(async () => ({
      text: (async function* () {
        yield "Better ";
        yield "text.";
      })(),
    }));
    const model = {
      id: "gpt-test",
      family: "gpt",
      vendor: "copilot",
      name: "Test Model",
      maxInputTokens: 1000,
      sendRequest,
    };
    const provider = createVscodeLmProvider(baseConfig, {
      selectChatModels: async () => [model],
      createUserMessage: (content: string) => content,
      createCancellationTokenSource: () => source,
    });
    const abort = new AbortController();

    const result = await provider.complete({
      system: "system",
      user: "user",
      signal: abort.signal,
      sessionId: "session-1",
    });

    expect(result).toEqual({ text: "Better text.", label: "Test Model" });
    expect(sendRequest).toHaveBeenCalledOnce();
    expect(sendRequest).toHaveBeenCalledWith(["system\n\nuser"], undefined, token);
    expect(cancel).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledOnce();

    // Listener must be removed after completion so later aborts do not touch the source.
    abort.abort();
    expect(cancel).not.toHaveBeenCalled();
  });

  it("fails clearly when no model is available", async () => {
    const provider = createVscodeLmProvider(
      {
        ...baseConfig,
        model: "",
      },
      {
        selectChatModels: async () => [],
        createUserMessage: (content: string) => content,
      },
    );

    await expect(
      provider.complete({
        system: "system",
        user: "user",
        signal: new AbortController().signal,
        sessionId: "session-1",
      }),
    ).rejects.toThrow("language model");
  });

  it("aborts immediately without invoking the model when the signal is already aborted", async () => {
    const selectChatModels = vi.fn(async () => []);
    const createCancellationTokenSource = vi.fn(() => fakeTokenSource().source);
    const provider = createVscodeLmProvider(baseConfig, {
      selectChatModels,
      createUserMessage: (content: string) => content,
      createCancellationTokenSource,
    });
    const abort = new AbortController();
    abort.abort();

    await expect(
      provider.complete({
        system: "system",
        user: "user",
        signal: abort.signal,
        sessionId: "session-1",
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(selectChatModels).not.toHaveBeenCalled();
    expect(createCancellationTokenSource).not.toHaveBeenCalled();
  });

  it("aborts before sendRequest if cancelled while selecting chat models", async () => {
    const abort = new AbortController();
    const sendRequest = vi.fn();
    const model = {
      id: "gpt-test",
      family: "gpt",
      vendor: "copilot",
      name: "Test Model",
      sendRequest,
    };
    const provider = createVscodeLmProvider(baseConfig, {
      selectChatModels: async () => {
        abort.abort();
        return [model];
      },
      createUserMessage: (content: string) => content,
    });

    await expect(
      provider.complete({
        system: "system",
        user: "user",
        signal: abort.signal,
        sessionId: "session-1",
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(sendRequest).not.toHaveBeenCalled();
  });

  it("cancels the VS Code token source and disposes it when aborted during sendRequest", async () => {
    const abort = new AbortController();
    const { source, cancel, dispose } = fakeTokenSource();
    const sendRequest = vi.fn(
      (_messages: unknown[], _options?: unknown, passedToken?: unknown) =>
        new Promise<{ text: AsyncIterable<string> }>((_resolve, reject) => {
          expect(passedToken).toBe(source.token);
          abort.abort();
          reject(new Error("Canceled"));
        }),
    );
    const provider = createVscodeLmProvider(baseConfig, {
      selectChatModels: async () => [
        {
          id: "gpt-test",
          family: "gpt",
          vendor: "copilot",
          name: "Test Model",
          sendRequest,
        },
      ],
      createUserMessage: (content: string) => content,
      createCancellationTokenSource: () => source,
    });

    await expect(
      provider.complete({
        system: "system",
        user: "user",
        signal: abort.signal,
        sessionId: "session-1",
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(cancel).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("stops consuming streamed chunks and cancels the token source on mid-stream abort", async () => {
    const abort = new AbortController();
    const { source, cancel, dispose } = fakeTokenSource();
    let yieldedAfterAbort = false;

    const sendRequest = vi.fn(async () => ({
      text: (async function* () {
        yield "First ";
        abort.abort();
        yield "second ";
        yieldedAfterAbort = true;
        yield "third.";
      })(),
    }));
    const provider = createVscodeLmProvider(baseConfig, {
      selectChatModels: async () => [
        {
          id: "gpt-test",
          family: "gpt",
          vendor: "copilot",
          name: "Test Model",
          sendRequest,
        },
      ],
      createUserMessage: (content: string) => content,
      createCancellationTokenSource: () => source,
    });

    await expect(
      provider.complete({
        system: "system",
        user: "user",
        signal: abort.signal,
        sessionId: "session-1",
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(cancel).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
    expect(yieldedAfterAbort).toBe(false);
  });

  it("rejects with AbortError when the stream ends early due to cancellation", async () => {
    const abort = new AbortController();
    const { source, token, cancel, dispose } = fakeTokenSource();

    const sendRequest = vi.fn(async () => ({
      text: (async function* () {
        yield "Partial";
        abort.abort();
        if (token.isCancellationRequested) return;
        yield " remainder";
      })(),
    }));
    const provider = createVscodeLmProvider(baseConfig, {
      selectChatModels: async () => [
        {
          id: "gpt-test",
          family: "gpt",
          vendor: "copilot",
          name: "Test Model",
          sendRequest,
        },
      ],
      createUserMessage: (content: string) => content,
      createCancellationTokenSource: () => source,
    });

    await expect(
      provider.complete({
        system: "system",
        user: "user",
        signal: abort.signal,
        sessionId: "session-1",
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(cancel).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
  });
});
