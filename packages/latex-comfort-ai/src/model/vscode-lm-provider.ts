import type { ProviderConfig } from "./config";
import type { EditProvider } from "./provider";
import { cleanModelReply } from "./prompt";

export interface LanguageModelLike {
  id: string;
  family: string;
  vendor: string;
  name: string;
  sendRequest(
    messages: unknown[],
    options?: unknown,
    token?: unknown,
  ): PromiseLike<{ text: AsyncIterable<string> }>;
}

export interface CancellationTokenSourceLike {
  readonly token: unknown;
  cancel(): void;
  dispose(): void;
}

export interface VscodeLmDependencies {
  selectChatModels(): PromiseLike<LanguageModelLike[]>;
  createUserMessage(content: string): unknown;
  createCancellationTokenSource?(): CancellationTokenSourceLike;
}

function abortError(): Error {
  const error = new Error("The AI edit request was cancelled.");
  error.name = "AbortError";
  return error;
}

/** Adapter for models contributed through the stable `vscode.lm` API. */
export function createVscodeLmProvider(
  config: ProviderConfig,
  dependencies: VscodeLmDependencies,
): EditProvider {
  if (config.kind !== "vscode-lm") {
    throw new Error("The VS Code language model provider received another provider config.");
  }
  return {
    async complete(request) {
      const { signal } = request;
      if (signal?.aborted) throw abortError();

      const models = await dependencies.selectChatModels();
      if (signal?.aborted) throw abortError();
      if (!models.length) {
        throw new Error(
          "No VS Code language model is available. Install a chat model provider or configure an OpenAI-compatible provider.",
        );
      }
      const model =
        (config.model
          ? models.find(
              (candidate) =>
                candidate.id === config.model || candidate.family === config.model,
            )
          : undefined) ?? models[0]!;

      const message = dependencies.createUserMessage(
        `${request.system}\n\n${request.user}`,
      );
      const tokenSource = dependencies.createCancellationTokenSource?.();
      const onAbort = () => {
        tokenSource?.cancel();
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      try {
        if (signal?.aborted) {
          tokenSource?.cancel();
          throw abortError();
        }
        const response = await model.sendRequest(
          [message],
          undefined,
          tokenSource?.token,
        );
        if (signal?.aborted) throw abortError();

        let raw = "";
        for await (const chunk of response.text) {
          if (signal?.aborted) throw abortError();
          raw += chunk;
        }
        if (signal?.aborted) throw abortError();

        const text = cleanModelReply(raw);
        if (!text) throw new Error("AI provider returned an empty replacement.");
        return { text, label: model.name };
      } catch (error) {
        if (signal?.aborted) throw abortError();
        throw error;
      } finally {
        signal?.removeEventListener("abort", onAbort);
        tokenSource?.dispose();
      }
    },
  };
}
