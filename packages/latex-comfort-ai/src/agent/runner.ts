import type * as acp from "@agentclientprotocol/sdk";
import type { AgentUiAttachment } from "@latex-comfort/shared";
import { abortError, isAbortError } from "./abort";
import { InteractiveAcpSession } from "./interactive-session";
import { spawnAcpProcess } from "./process";
import type {
  AgentAuthDecision,
  AgentAuthRequest,
  AgentConfigOption,
  AgentEvent,
  AgentId,
  AgentModelSelection,
  AgentPermissionRequest,
  AgentRunRequest,
} from "./types";

export interface OneShotAcpSessionOptions {
  target: acp.Stream | acp.AgentApp;
  agentId: AgentId;
  cwd: string;
  prompt: string;
  attachments?: AgentUiAttachment[];
  onEvent(event: AgentEvent): void;
  requestPermission(request: AgentPermissionRequest): Promise<string | undefined>;
  selectModel?(selection: AgentModelSelection): Promise<string | undefined>;
  authenticate?(request: AgentAuthRequest): Promise<AgentAuthDecision>;
  signal?: AbortSignal;
}

function findModelConfig(
  configOptions: readonly AgentConfigOption[],
): { configId: string; selection: AgentModelSelection } | undefined {
  const model = configOptions.find(
    (option) =>
      (option.id === "model" || option.category === "model") &&
      option.options.length > 0,
  );
  if (!model) return undefined;
  return {
    configId: model.id,
    selection: {
      ...(model.currentValue !== undefined
        ? { current: model.currentValue }
        : {}),
      options: model.options,
    },
  };
}

export async function runOneShotAcpSession(
  options: OneShotAcpSessionOptions,
): Promise<void> {
  if (options.signal?.aborted) throw abortError();

  const session = new InteractiveAcpSession({
    target: options.target,
    agentId: options.agentId,
    cwd: options.cwd,
    onEvent: options.onEvent,
    requestPermission: options.requestPermission,
    ...(options.authenticate ? { authenticate: options.authenticate } : {}),
  });

  const cancel = () => {
    void session.cancel();
  };
  options.signal?.addEventListener("abort", cancel, { once: true });

  try {
    const started = await session.start();
    if (options.signal?.aborted) throw abortError();

    const model = findModelConfig(started.configOptions);
    if (model && options.selectModel) {
      const selected = await options.selectModel(model.selection);
      if (!selected) throw abortError();
      if (options.signal?.aborted) throw abortError();
      if (selected !== model.selection.current) {
        await session.setConfigOption(model.configId, selected);
        if (options.signal?.aborted) throw abortError();
      }
    }

    await session.prompt(options.prompt, options.attachments);
    if (options.signal?.aborted) throw abortError();
  } catch (error) {
    if (options.signal?.aborted || isAbortError(error)) throw abortError();
    throw error;
  } finally {
    options.signal?.removeEventListener("abort", cancel);
    await session.dispose().catch(() => undefined);
  }
}

export async function runAcpAgent(request: AgentRunRequest): Promise<void> {
  if (request.signal?.aborted) throw abortError();

  const process = await spawnAcpProcess(request.definition, request.cwd);
  const cancel = () => {
    void process.stop();
  };
  request.signal?.addEventListener("abort", cancel, { once: true });

  try {
    await runOneShotAcpSession({
      target: process.target,
      agentId: request.definition.id,
      cwd: request.cwd,
      prompt: request.prompt,
      ...(request.attachments ? { attachments: request.attachments } : {}),
      onEvent: request.onEvent,
      requestPermission: request.requestPermission,
      ...(request.selectModel ? { selectModel: request.selectModel } : {}),
      ...(request.authenticate ? { authenticate: request.authenticate } : {}),
      ...(request.signal ? { signal: request.signal } : {}),
    });
  } catch (error) {
    if (request.signal?.aborted || isAbortError(error)) throw abortError();
    throw process.failure(error);
  } finally {
    request.signal?.removeEventListener("abort", cancel);
    await process.stop();
  }
}
