import { randomUUID } from "node:crypto";
import type {
  AgentUiAttachment,
  AgentUiAuthMethod,
  AgentUiChangeFile,
  AgentUiConfigOption,
  AgentUiContext,
  AgentUiEntry,
  AgentUiPromptCapabilities,
  AgentUiSnapshot,
  AgentUiThreadSummary,
  AgentUiTurnSummary,
} from "@latex-comfort/shared";
import { getAgentDefinition } from "./definitions";
import { decidePermission } from "./approval-policy";
import { permissionDiffs } from "./permission-preview";
import {
  addPermission,
  appendUserMessage,
  createAgentPanelState,
  finishTurn,
  nextUserIdFromEntries,
  reduceAgentEvent,
  resolvePermission,
  setApprovalMode,
  setPhase,
  settleStreaming,
  type AgentPanelState,
} from "./panel-state";
import type {
  AgentRemoteSession,
  AgentThreadRepository,
  AgentTurnCheckpointService,
  AgentWorkspaceSnapshot,
  StoredAgentThread,
} from "./history-types";
import type {
  AgentApprovalMode,
  AgentAuthDecision,
  AgentAuthRequest,
  AgentCommand,
  AgentConfigOption,
  AgentDefinition,
  AgentEvent,
  AgentId,
  AgentPermissionRequest,
  AgentProposedDiff,
  AgentSettings,
} from "./types";

export interface AgentRuntime {
  start(): Promise<{
    sessionId: string;
    configOptions: AgentConfigOption[];
    availableCommands: AgentCommand[];
    promptCapabilities: AgentUiPromptCapabilities;
    authMethods: AgentUiAuthMethod[];
    resumed: boolean;
    capabilities: {
      list: boolean;
      load: boolean;
      resume: boolean;
      delete: boolean;
      close: boolean;
    };
  }>;
  prompt(prompt: string, attachments?: AgentUiAttachment[]): Promise<void>;
  cancel(): Promise<void>;
  setConfigOption(
    configId: string,
    value: string,
  ): Promise<AgentConfigOption[]>;
  dispose(): Promise<void>;
  listSessions?(): Promise<AgentRemoteSession[]>;
  deleteSession?(sessionId: string): Promise<void>;
}

export interface AgentRuntimeDependencies {
  definition: AgentDefinition;
  cwd: string;
  preferredModel?: string;
  resumeSessionId?: string;
  replayHistory?: boolean;
  onEvent(event: AgentEvent): void;
  requestPermission(request: AgentPermissionRequest): Promise<string | undefined>;
  authenticate(request: AgentAuthRequest): Promise<AgentAuthDecision>;
}

export interface AgentPanelControllerOptions {
  settings: AgentSettings;
  workspaceDirectory(): string | undefined;
  activeFileDirectory(): string | undefined;
  createRuntime(dependencies: AgentRuntimeDependencies): Promise<AgentRuntime>;
  onSnapshot(snapshot: AgentUiSnapshot): void;
  authenticateTerminal?(
    agentId: AgentId,
    method: AgentUiAuthMethod,
  ): Promise<void>;
  now?: () => number;
  initialAgentId?: AgentId;
  initialApprovalMode?: AgentApprovalMode;
  initialModels?: Partial<Record<AgentId, string>>;
  initialVisibleModels?: Partial<Record<AgentId, string[] | null>>;
  onApprovalModeChanged?(mode: AgentApprovalMode): Promise<void> | void;
  onVisibleModelsChanged?(
    agentId: AgentId,
    values: string[] | null,
  ): Promise<void> | void;
  threadStore?: AgentThreadRepository;
  checkpoints?: AgentTurnCheckpointService;
  onTurnChanges?(turn: AgentUiTurnSummary): void;
  newThreadId?: () => string;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toUiConfigOptions(options: AgentConfigOption[]): AgentUiConfigOption[] {
  return options;
}

function contextPrompt(context: AgentUiContext | undefined): string {
  if (!context?.selectedText) return "";
  return [
    `Editor context from ${context.label}:`,
    "```text",
    context.selectedText,
    "```",
    "",
    "Task:",
  ].join("\n");
}

function errorEntry(state: AgentPanelState, text: string): AgentUiEntry {
  return {
    type: "error",
    id: `error-${state.revision + 1}`,
    at: state.now(),
    text,
  };
}

function persistableEntries(entries: AgentUiEntry[]): AgentUiEntry[] {
  return settleStreaming(entries).map((entry) =>
    entry.type === "permission" && entry.diffs
      ? { ...entry, diffs: undefined }
      : entry,
  );
}

const AGENT_IDS: readonly AgentId[] = ["opencode", "codex"];

function configuredModel(settings: AgentSettings, agentId: AgentId): string {
  const value =
    agentId === "opencode" ? settings.opencodeModel : settings.codexModel;
  return value?.trim() ?? "";
}

function sameEnv(
  previous: Record<string, string> | undefined,
  next: Record<string, string> | undefined,
): boolean {
  const prevEntries = Object.entries(previous ?? {});
  const nextEntries = Object.entries(next ?? {});
  if (prevEntries.length !== nextEntries.length) return false;
  return prevEntries.every(([key, value]) => next?.[key] === value);
}

function sameAgentExecutable(
  agentId: AgentId,
  previous: AgentSettings,
  next: AgentSettings,
): boolean {
  const prevDef = getAgentDefinition(agentId, previous);
  const nextDef = getAgentDefinition(agentId, next);
  return prevDef.command === nextDef.command && sameEnv(prevDef.env, nextDef.env);
}

function findModelOption(
  options: readonly AgentUiConfigOption[],
): AgentUiConfigOption | undefined {
  return options.find(
    (option) => option.id === "model" || option.category === "model",
  );
}

function isBusyPhase(phase: AgentUiSnapshot["phase"]): boolean {
  return (
    phase === "running" ||
    phase === "waiting_permission" ||
    phase === "authentication_required"
  );
}

export class AgentPanelController {
  private settings: AgentSettings;
  private modelUpdateSequence = 0;
  private agentId: AgentId;
  private approvalMode: AgentApprovalMode;
  private state: AgentPanelState;
  private runtime: AgentRuntime | undefined;
  private starting: Promise<AgentRuntime> | undefined;
  private readonly selectedModels = new Map<AgentId, string>();
  private readonly visibleModels = new Map<AgentId, Set<string>>();
  private threadId: string;
  private threadCreatedAt: number;
  private threadSessionId: string | undefined;
  private localThreads: AgentUiThreadSummary[] = [];
  private remoteSessions: AgentRemoteSession[] = [];
  private threads: AgentUiThreadSummary[] = [];
  private turns: AgentUiTurnSummary[] = [];
  private replayHistoryOnStart = false;
  private threadsLoaded = false;
  private pendingTurn:
    | {
        id: string;
        prompt: string;
        createdAt: number;
        before?: AgentWorkspaceSnapshot;
      }
    | undefined;
  private permissionSequence = 0;
  private readonly pendingPermissions = new Map<
    string,
    (optionId: string | undefined) => void
  >();
  private readonly permissionRequests = new Map<
    string,
    { request: AgentPermissionRequest; diffs: AgentProposedDiff[] }
  >();
  private sawEditPermission = false;
  private warnedUnreviewedEdits = false;
  private pendingAuthentication:
    | {
        resolve(decision: AgentAuthDecision): void;
      }
    | undefined;
  private phaseBeforeAuthentication: AgentUiSnapshot["phase"] = "running";

  constructor(private readonly options: AgentPanelControllerOptions) {
    this.settings = { ...options.settings };
    this.agentId = options.initialAgentId ?? "opencode";
    this.approvalMode = options.initialApprovalMode ?? "approval-required";
    this.threadId = options.newThreadId?.() ?? randomUUID();
    this.threadCreatedAt = options.now?.() ?? Date.now();
    for (const [agentId, model] of Object.entries(options.initialModels ?? {})) {
      if (model) this.selectedModels.set(agentId as AgentId, model);
    }
    for (const [agentId, models] of Object.entries(
      options.initialVisibleModels ?? {},
    )) {
      if (models && models.length > 0) {
        this.visibleModels.set(agentId as AgentId, new Set(models));
      }
    }
    this.state = this.freshState(this.agentId);
  }

  snapshot(): AgentUiSnapshot {
    const {
      nextUserId: _nextUserId,
      fallbackAssistantId: _fallbackAssistantId,
      now: _now,
      ...snapshot
    } = this.state;
    return {
      ...snapshot,
      threadId: this.threadId,
      threads: this.threads,
      turns: this.turns,
    };
  }

  setContext(context: AgentUiContext | undefined): void {
    this.state = {
      ...this.state,
      revision: this.state.revision + 1,
      ...(context ? { context } : { context: undefined }),
    };
    this.emit();
  }

  async selectAgent(agentId: AgentId): Promise<void> {
    if (agentId === this.agentId) return;
    if (this.state.entries.length > 0) {
      throw new Error("Start a new thread before switching agents.");
    }
    await this.stopRuntime();
    this.remoteSessions = [];
    this.resetThread(agentId);
    this.emit();
    void this.prepare();
  }

  async prepare(): Promise<void> {
    await this.loadThreads();
    if (this.runtime || this.starting) return;
    try {
      await this.ensureRuntime();
    } catch (error) {
      if (!isAbortError(error)) this.fail(error, false);
    }
  }

  async submit(
    text: string,
    attachments: AgentUiAttachment[] = [],
  ): Promise<void> {
    const prompt = text.trim();
    if (!prompt && attachments.length === 0) return;
    if (
      this.state.phase === "running" ||
      this.state.phase === "waiting_permission" ||
      this.state.phase === "authentication_required"
    ) {
      throw new Error("The agent is already running.");
    }

    const context = this.state.context;
    this.sawEditPermission = false;
    if (this.state.title === "New thread") {
      this.state = {
        ...this.state,
        title: (prompt || attachments[0]?.name || "New thread").replace(/\s+/g, " ").slice(0, 72),
        revision: this.state.revision + 1,
      };
    }
    this.state = appendUserMessage(
      this.state,
      prompt,
      context?.label,
      attachments,
    );
    this.state = setPhase(this.state, "running");
    this.emit();
    void this.persistThread();

    const turnId = randomUUID();
    const turnCreatedAt = this.options.now?.() ?? Date.now();
    const root = this.options.workspaceDirectory();
    let before: AgentWorkspaceSnapshot | undefined;
    if (root && this.options.checkpoints) {
      before = await this.options.checkpoints
        .capture(root)
        .catch(() => undefined);
    }
    this.pendingTurn = {
      id: turnId,
      prompt,
      createdAt: turnCreatedAt,
      ...(before ? { before } : {}),
    };

    try {
      const runtime = await this.ensureRuntime();
      this.state = setPhase(this.state, "running");
      this.emit();
      const promptText = `${contextPrompt(context)}${prompt}`;
      if (attachments.length > 0) {
        await runtime.prompt(promptText, attachments);
      } else {
        await runtime.prompt(promptText);
      }
      this.state = finishTurn(this.state);
      this.emit();
      await this.recordPendingTurn();
    } catch (error) {
      if (this.state.phase === "failed") {
        await this.recordPendingTurn();
        return;
      }
      if (isAbortError(error)) {
        this.state = reduceAgentEvent(this.state, {
          type: "notice",
          message: "Stopped.",
        });
        this.state = finishTurn(this.state);
        this.emit();
        await this.recordPendingTurn();
        return;
      }
      this.fail(error);
      await this.recordPendingTurn();
    }
  }

  async cancel(): Promise<void> {
    for (const resolve of this.pendingPermissions.values()) resolve(undefined);
    this.pendingPermissions.clear();
    this.pendingAuthentication?.resolve({ type: "cancelled" });
    this.pendingAuthentication = undefined;
    await this.runtime?.cancel().catch(() => undefined);
  }

  resolvePermission(permissionId: string, optionId?: string): void {
    const pending = this.pendingPermissions.get(permissionId);
    if (!pending) return;
    this.pendingPermissions.delete(permissionId);
    this.state = resolvePermission(this.state, permissionId, optionId);
    this.emit();
    pending(optionId);
  }

  async setApprovalMode(mode: AgentApprovalMode): Promise<void> {
    if (this.approvalMode === mode) return;
    this.syncApprovalMode(mode);
    await this.options.onApprovalModeChanged?.(mode);
  }

  syncApprovalMode(mode: AgentApprovalMode): void {
    if (this.approvalMode === mode) return;
    this.approvalMode = mode;
    this.state = setApprovalMode(this.state, mode);
    this.emit();
  }

  async updateSettings(nextSettings: AgentSettings): Promise<void> {
    const targetAgentId = this.agentId;
    const previous = this.settings;
    this.settings = { ...nextSettings };

    let activeModelChanged = false;
    let activeModelToken = 0;
    let nextActiveModel = "";
    for (const agentId of AGENT_IDS) {
      const previousModel = configuredModel(previous, agentId);
      const nextModel = configuredModel(this.settings, agentId);
      if (previousModel === nextModel) continue;

      if (nextModel) {
        this.selectedModels.set(agentId, nextModel);
      } else if (this.selectedModels.get(agentId) === previousModel) {
        this.selectedModels.delete(agentId);
      }
      if (agentId === targetAgentId) {
        activeModelChanged = true;
        activeModelToken = ++this.modelUpdateSequence;
        nextActiveModel = nextModel;
      }
    }

    const activePathChanged = !sameAgentExecutable(
      targetAgentId,
      previous,
      this.settings,
    );
    const canResetRuntime =
      this.state.phase === "failed" ||
      (this.state.entries.length === 0 && !isBusyPhase(this.state.phase));

    let shouldEmit = false;
    let emitted = false;

    if (activePathChanged && canResetRuntime) {
      const hadRuntime = Boolean(this.runtime || this.starting);
      if (hadRuntime) {
        await this.stopRuntime();
      }
      if (
        this.agentId === targetAgentId &&
        this.state.entries.length === 0 &&
        !this.replayHistoryOnStart &&
        !this.runtime &&
        !this.starting
      ) {
        this.threadSessionId = undefined;
      }
      if (
        this.agentId === targetAgentId &&
        (hadRuntime ||
          this.state.phase === "failed" ||
          Boolean(this.state.error)) &&
        !this.runtime &&
        !this.starting &&
        !isBusyPhase(this.state.phase)
      ) {
        this.state = setPhase(this.state, "idle");
        shouldEmit = true;
      }
    }

    if (
      activeModelChanged &&
      activeModelToken === this.modelUpdateSequence &&
      this.agentId === targetAgentId
    ) {
      if (nextActiveModel) {
        if (
          this.runtime &&
          (this.state.phase === "ready" || this.state.phase === "idle")
        ) {
          const modelOption = findModelOption(this.state.configOptions);
          const hasModel = modelOption?.options.some(
            (option) => option.value === nextActiveModel,
          );
          if (
            modelOption &&
            hasModel &&
            modelOption.currentValue !== nextActiveModel
          ) {
            try {
              await this.selectConfig(modelOption.id, nextActiveModel);
              emitted = true;
            } catch {
              // Keep selectedModels updated for the next session if live switching fails.
            }
          }
        } else if (!this.runtime && !this.starting) {
          if (this.state.currentModel !== nextActiveModel) {
            this.state = {
              ...this.state,
              revision: this.state.revision + 1,
              currentModel: nextActiveModel,
            };
            shouldEmit = true;
          }
        }
      } else if (
        !this.runtime &&
        !this.starting &&
        !this.selectedModels.has(targetAgentId) &&
        this.state.currentModel !== undefined
      ) {
        const { currentModel: _removed, ...rest } = this.state;
        this.state = {
          ...rest,
          revision: this.state.revision + 1,
        };
        shouldEmit = true;
      }
    }

    if (shouldEmit && !emitted) {
      this.emit();
    }
  }

  permissionDiff(
    permissionId: string,
    index: number,
  ): AgentProposedDiff | undefined {
    return this.permissionRequests.get(permissionId)?.diffs[index];
  }

  async authenticate(methodId?: string): Promise<void> {
    const pending = this.pendingAuthentication;
    if (!pending) return;
    const method = this.state.authMethods.find(
      (candidate) => candidate.id === methodId,
    );
    if (!method) return;

    this.pendingAuthentication = undefined;
    if (method.type === "terminal") {
      if (!this.options.authenticateTerminal) {
        this.fail(
          new Error(
            "This agent needs terminal authentication, but the terminal integration is unavailable.",
          ),
        );
        pending.resolve({ type: "cancelled" });
        return;
      }
      this.state = setPhase(this.state, "starting");
      this.emit();
      try {
        await this.options.authenticateTerminal(this.agentId, method);
        this.state = setPhase(this.state, this.phaseBeforeAuthentication);
        this.emit();
        pending.resolve({ type: "completed" });
      } catch (error) {
        this.fail(error);
        pending.resolve({ type: "cancelled" });
      }
      return;
    }

    this.state = setPhase(this.state, this.phaseBeforeAuthentication);
    this.emit();
    pending.resolve({ type: "agent", methodId: method.id });
  }

  async setVisibleModels(values: string[] | null): Promise<void> {
    if (values === null) {
      this.visibleModels.delete(this.agentId);
    } else {
      const unique = [...new Set(values)];
      if (unique.length === 0) return;
      this.visibleModels.set(this.agentId, new Set(unique));
    }

    const model = this.state.configOptions.find(
      (option) => option.id === "model" || option.category === "model",
    );
    const visible = this.visibleModels.get(this.agentId);
    const current = model?.currentValue;
    let next = current;
    if (model && visible && current && !visible.has(current)) {
      next = model.options.find((option) => visible.has(option.value))?.value;
    }

    if (model && next && next !== current && this.runtime) {
      const options = await this.runtime.setConfigOption(model.id, next);
      this.selectedModels.set(this.agentId, next);
      this.state = reduceAgentEvent(this.state, {
        type: "config",
        options,
      });
    }

    this.state = {
      ...this.state,
      revision: this.state.revision + 1,
      ...(visible ? { visibleModels: [...visible] } : { visibleModels: undefined }),
      ...(next ? { currentModel: next } : {}),
    };
    this.emit();
    await this.options.onVisibleModelsChanged?.(
      this.agentId,
      visible ? [...visible] : null,
    );
  }

  async selectConfig(configId: string, value: string): Promise<void> {
    const runtime = this.runtime;
    if (!runtime) return;
    const options = await runtime.setConfigOption(configId, value);
    const model = options.find(
      (option) => option.id === "model" || option.category === "model",
    );
    if (model?.currentValue) {
      this.selectedModels.set(this.agentId, model.currentValue);
    }
    this.state = reduceAgentEvent(this.state, {
      type: "config",
      options,
    });
    this.emit();
  }

  async newThread(): Promise<void> {
    await this.stopRuntime();
    this.resetThread(this.agentId);
    this.emit();
    void this.prepare();
  }

  async openThread(threadId: string): Promise<void> {
    if (threadId === this.threadId) return;
    const remote = threadId.startsWith("remote:")
      ? this.remoteSessions.find(
          (session) => session.sessionId === threadId.slice(7),
        )
      : undefined;
    if (remote && remote.sessionId === this.threadSessionId) return;
    const thread = remote
      ? undefined
      : await this.options.threadStore?.load(threadId);
    if (!remote && !thread) return;
    await this.stopRuntime();
    if (thread) {
      const entries = settleStreaming(thread.entries);
      const nextUserId = nextUserIdFromEntries(entries);
      this.agentId = thread.agentId;
      this.threadId = thread.id;
      this.threadCreatedAt = thread.createdAt;
      this.threadSessionId = thread.sessionId;
      this.turns = thread.turns;
      this.state = {
        ...this.freshState(thread.agentId),
        title: thread.title,
        entries,
        nextUserId,
        fallbackAssistantId: `assistant-${nextUserId}`,
        ...(thread.model ? { currentModel: thread.model } : {}),
      };
    } else if (remote) {
      const updatedAt = remote.updatedAt
        ? Date.parse(remote.updatedAt) || Date.now()
        : Date.now();
      const existingLocal = this.localThreads.find(
        (candidate) => candidate.sessionId === remote.sessionId,
      );
      this.threadId =
        existingLocal?.id ?? this.options.newThreadId?.() ?? randomUUID();
      this.threadCreatedAt = existingLocal?.createdAt ?? updatedAt;
      this.threadSessionId = remote.sessionId;
      this.turns = [];
      this.state = {
        ...this.freshState(this.agentId),
        title: remote.title?.trim() || "Remote agent session",
        entries: [],
      };
      this.replayHistoryOnStart = true;
    }
    this.emit();
    void this.prepare();
  }

  async deleteThread(threadId: string): Promise<void> {
    if (threadId.startsWith("remote:")) {
      const sessionId = threadId.slice(7);
      await this.runtime?.deleteSession?.(sessionId).catch(() => undefined);
      this.remoteSessions = this.remoteSessions.filter(
        (session) => session.sessionId !== sessionId,
      );
      if (sessionId === this.threadSessionId) {
        await this.newThread();
        return;
      }
      this.rebuildThreads();
      this.emit();
      return;
    }
    await this.options.threadStore?.delete(threadId);
    if (threadId === this.threadId) {
      await this.newThread();
    }
    await this.loadThreads(true);
    this.emit();
  }

  async openDiff(turnId: string, filePath: string): Promise<void> {
    await this.options.checkpoints?.openDiff(turnId, filePath);
  }

  async openTurnDiffs(turnId: string): Promise<void> {
    const turn = this.turns.find((candidate) => candidate.id === turnId);
    if (!turn) return;
    for (const file of turn.changes.slice(0, 10)) {
      await this.options.checkpoints?.openDiff(turnId, file.path);
    }
  }

  async restoreTurn(turnId: string) {
    return (
      (await this.options.checkpoints?.restoreTurn(turnId)) ?? {
        restored: 0,
        skipped: [],
      }
    );
  }

  async releaseIdleSession(): Promise<void> {
    if (
      this.state.entries.length > 0 ||
      this.state.phase === "running" ||
      this.state.phase === "waiting_permission"
    ) {
      return;
    }
    await this.stopRuntime();
  }

  async dispose(): Promise<void> {
    await this.stopRuntime();
  }

  private async recordPendingTurn(): Promise<void> {
    const pending = this.pendingTurn;
    this.pendingTurn = undefined;
    if (!pending) {
      await this.persistThread();
      return;
    }
    let changes: AgentUiChangeFile[] = [];
    if (pending.before && this.options.checkpoints) {
      changes = await this.options.checkpoints
        .complete(pending.id, pending.before)
        .catch(() => []);
    }
    const turn: AgentUiTurnSummary = {
      id: pending.id,
      threadId: this.threadId,
      threadTitle: this.state.title,
      createdAt: pending.createdAt,
      prompt: pending.prompt,
      changes,
    };
    if (
      changes.length > 0 &&
      this.agentId === "opencode" &&
      this.approvalMode !== "full-access" &&
      !this.sawEditPermission &&
      !this.warnedUnreviewedEdits
    ) {
      this.warnedUnreviewedEdits = true;
      this.state = reduceAgentEvent(this.state, {
        type: "notice",
        message:
          "OpenCode applied edits without asking. Use the permissions menu → Configure per-edit review… to review each edit before it is written.",
      });
    }
    this.turns = [turn, ...this.turns.filter((item) => item.id !== turn.id)];
    this.emit();
    await this.persistThread();
    if (changes.length > 0) this.options.onTurnChanges?.(turn);
  }

  private async persistThread(): Promise<void> {
    const store = this.options.threadStore;
    const workspacePath = this.options.workspaceDirectory();
    if (!store || !workspacePath || this.state.entries.length === 0) return;
    const now = this.options.now?.() ?? Date.now();
    const thread: StoredAgentThread = {
      id: this.threadId,
      agentId: this.agentId,
      workspacePath,
      ...(this.threadSessionId ? { sessionId: this.threadSessionId } : {}),
      title: this.state.title,
      createdAt: this.threadCreatedAt,
      updatedAt: now,
      ...(this.state.currentModel ? { model: this.state.currentModel } : {}),
      entries: persistableEntries(this.state.entries),
      turns: this.turns,
    };
    await store.save(thread);
    await this.loadThreads(true);
    this.emit();
  }

  private async loadThreads(force = false): Promise<void> {
    if ((this.threadsLoaded && !force) || !this.options.threadStore) return;
    const cwd =
      this.options.workspaceDirectory() ?? this.options.activeFileDirectory();
    if (!cwd) return;
    this.localThreads = await this.options.threadStore.list(cwd);
    this.rebuildThreads();
    this.threadsLoaded = true;
  }

  private async syncRemoteSessions(runtime: AgentRuntime): Promise<void> {
    if (!runtime.listSessions) return;
    try {
      this.remoteSessions = await runtime.listSessions();
      this.rebuildThreads();
      this.emit();
    } catch {
      // Session listing is an enhancement; local history remains usable.
    }
  }

  private rebuildThreads(): void {
    const sessionIds = new Set(
      [
        ...this.localThreads.map((thread) => thread.sessionId),
        this.threadSessionId,
      ].filter((value): value is string => Boolean(value)),
    );
    const remote: AgentUiThreadSummary[] = this.remoteSessions
      .filter((session) => !sessionIds.has(session.sessionId))
      .map((session) => {
        const updatedAt = session.updatedAt
          ? Date.parse(session.updatedAt) || Date.now()
          : Date.now();
        return {
          id: `remote:${session.sessionId}`,
          title: session.title?.trim() || "Remote agent session",
          agentId: this.agentId,
          createdAt: updatedAt,
          updatedAt,
          sessionId: session.sessionId,
          remoteOnly: true,
        };
      });
    this.threads = [...this.localThreads, ...remote].sort(
      (a, b) => b.updatedAt - a.updatedAt,
    );
  }

  private resetThread(agentId: AgentId): void {
    for (const resolve of this.pendingPermissions.values()) resolve(undefined);
    this.pendingPermissions.clear();
    this.permissionRequests.clear();
    this.pendingTurn = undefined;
    this.sawEditPermission = false;
    this.warnedUnreviewedEdits = false;
    const now = this.options.now?.() ?? Date.now();
    this.threadId = this.options.newThreadId?.() ?? randomUUID();
    this.threadCreatedAt = now;
    this.threadSessionId = undefined;
    this.turns = [];
    this.replayHistoryOnStart = false;
    const sameAgent = agentId === this.agentId;
    this.agentId = agentId;
    const model = this.selectedModels.get(agentId);
    const previousConfig = sameAgent ? this.state.configOptions : [];
    this.state = {
      ...this.freshState(agentId),
      configOptions: previousConfig,
      ...(model ? { currentModel: model } : {}),
    };
  }

  private freshState(agentId: AgentId): AgentPanelState {
    const definition = getAgentDefinition(agentId, this.settings);
    const state = createAgentPanelState({
      agentId,
      agentLabel: definition.label,
      approvalMode: this.approvalMode,
      now: this.options.now,
    });
    const model = this.selectedModels.get(agentId);
    const visible = this.visibleModels.get(agentId);
    return {
      ...state,
      ...(model ? { currentModel: model } : {}),
      ...(visible ? { visibleModels: [...visible] } : {}),
    };
  }

  private emit(): void {
    this.options.onSnapshot(this.snapshot());
  }

  private fail(error: unknown, addEntry = true): void {
    const message = messageOf(error);
    const entries = settleStreaming(this.state.entries);
    this.state = {
      ...setPhase(this.state, "failed", message),
      entries: addEntry ? [...entries, errorEntry(this.state, message)] : entries,
    };
    this.emit();
  }

  private async ensureRuntime(): Promise<AgentRuntime> {
    if (this.runtime) return this.runtime;
    if (this.starting) return this.starting;

    this.state = setPhase(this.state, "starting");
    this.emit();
    const cwd =
      this.options.workspaceDirectory() ?? this.options.activeFileDirectory();
    if (!cwd) {
      throw new Error("Open a folder or file before running an agent.");
    }
    const definition = getAgentDefinition(this.agentId, this.settings);
    const preferredModel = this.selectedModels.get(this.agentId);
    this.starting = this.options
      .createRuntime({
        definition,
        cwd,
        ...(preferredModel ? { preferredModel } : {}),
        ...(this.threadSessionId
          ? { resumeSessionId: this.threadSessionId }
          : {}),
        ...(this.replayHistoryOnStart ? { replayHistory: true } : {}),
        onEvent: (event) => {
          this.state = reduceAgentEvent(this.state, event);
          this.emit();
        },
        requestPermission: (request) => this.requestPermission(request),
        authenticate: (request) => this.requestAuthentication(request),
      })
      .then(async (runtime) => {
        const started = await runtime.start();
        this.runtime = runtime;
        this.threadSessionId = started.sessionId;
        this.replayHistoryOnStart = false;
        if (started.configOptions.length > 0) {
          this.state = reduceAgentEvent(this.state, {
            type: "config",
            options: toUiConfigOptions(started.configOptions),
          });
        }
        this.state = reduceAgentEvent(this.state, {
          type: "commands",
          commands: started.availableCommands,
        });
        this.state = {
          ...setPhase(this.state, "ready"),
          promptCapabilities: started.promptCapabilities,
          authMethods: started.authMethods,
        };
        const model = this.state.configOptions.find(
          (option) => option.id === "model" || option.category === "model",
        );
        const visible = this.visibleModels.get(this.agentId);
        if (model?.currentValue && visible && !visible.has(model.currentValue)) {
          const next = model.options.find((option) =>
            visible.has(option.value),
          )?.value;
          if (next) {
            const options = await runtime.setConfigOption(model.id, next);
            this.state = reduceAgentEvent(this.state, {
              type: "config",
              options,
            });
            this.selectedModels.set(this.agentId, next);
          }
        }
        const current = this.state.configOptions.find(
          (option) => option.id === "model" || option.category === "model",
        );
        if (current?.currentValue) {
          this.selectedModels.set(this.agentId, current.currentValue);
        }
        this.emit();
        if (this.state.entries.length > 0) void this.persistThread();
        void this.syncRemoteSessions(runtime);
        return runtime;
      })
      .finally(() => {
        this.starting = undefined;
      });
    return this.starting;
  }

  private requestPermission(
    request: AgentPermissionRequest,
  ): Promise<string | undefined> {
    const permissionId = `permission-${++this.permissionSequence}`;
    const diffs = permissionDiffs(request.diffs);
    if (
      request.diffs?.length ||
      request.toolKind === "edit" ||
      request.toolKind === "delete" ||
      request.toolKind === "move"
    ) {
      this.sawEditPermission = true;
    }
    const decision = decidePermission(
      request,
      this.approvalMode,
      this.options.workspaceDirectory() ?? this.options.activeFileDirectory(),
    );
    this.permissionRequests.set(permissionId, {
      request,
      diffs: request.diffs ?? [],
    });
    if (this.permissionRequests.size > 200) {
      const oldest = this.permissionRequests.keys().next().value;
      if (oldest) this.permissionRequests.delete(oldest);
    }
    const audit =
      decision.type !== "ask" &&
      (Boolean(diffs?.length) ||
        request.toolKind === "edit" ||
        request.toolKind === "delete" ||
        request.toolKind === "move" ||
        request.toolKind === "execute" ||
        request.toolKind === "fetch");
    if (decision.type === "ask" || audit) {
      this.state = addPermission(this.state, {
        permissionId,
        title: request.title,
        ...(request.toolCallId ? { toolCallId: request.toolCallId } : {}),
        ...(request.toolKind ? { toolKind: request.toolKind } : {}),
        ...(request.locations ? { locations: request.locations } : {}),
        ...(diffs ? { diffs } : {}),
        options: request.options,
        ...(decision.type === "ask"
          ? {}
          : {
              resolvedOptionId: decision.optionId,
              autoResolved: true,
            }),
      });
    }
    if (decision.type !== "ask") {
      this.emit();
      return Promise.resolve(decision.optionId);
    }
    const answered = new Promise<string | undefined>((resolve) => {
      this.pendingPermissions.set(permissionId, resolve);
    });
    this.emit();
    return answered;
  }

  private requestAuthentication(
    request: AgentAuthRequest,
  ): Promise<AgentAuthDecision> {
    if (this.pendingAuthentication) {
      throw new Error("The agent requested authentication more than once.");
    }
    this.phaseBeforeAuthentication = this.state.phase;
    this.state = {
      ...setPhase(this.state, "authentication_required"),
      authMethods: request.methods,
    };
    this.emit();
    return new Promise<AgentAuthDecision>((resolve) => {
      this.pendingAuthentication = { resolve };
    });
  }

  private async stopRuntime(): Promise<void> {
    const starting = this.starting;
    await this.cancel();
    await starting?.catch(() => undefined);
    await this.disposeRuntime();
  }

  private async disposeRuntime(): Promise<void> {
    const runtime = this.runtime;
    this.runtime = undefined;
    await runtime?.dispose().catch(() => undefined);
  }
}
