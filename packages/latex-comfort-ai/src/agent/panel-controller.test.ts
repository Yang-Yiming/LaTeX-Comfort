import { describe, expect, it, vi } from "vitest";
import {
  AgentPanelController,
  type AgentRuntime,
  type AgentRuntimeDependencies,
} from "./panel-controller";
import type {
  AgentAuthMethod,
  AgentConfigOption,
  AgentPermissionRequest,
  AgentSettings,
} from "./types";

const SETTINGS: AgentSettings = {
  opencodePath: "opencode",
  codexAcpPath: "codex-acp",
  codexPath: "codex",
};

function runtime(overrides: Partial<AgentRuntime> = {}): AgentRuntime {
  return {
    start: vi.fn(async () => ({
      sessionId: "session-1",
      configOptions: [],
      availableCommands: [],
      promptCapabilities: {
        image: false,
        audio: false,
        embeddedContext: false,
      },
      authMethods: [],
      resumed: false,
      capabilities: {
        list: true,
        load: true,
        resume: true,
        delete: true,
        close: true,
      },
    })),
    prompt: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    setConfigOption: vi.fn(async () => []),
    dispose: vi.fn(async () => undefined),
    ...overrides,
  };
}

function controller(
  agentRuntime: AgentRuntime,
  overrides: Record<string, unknown> = {},
) {
  const snapshots: unknown[] = [];
  const instance = new AgentPanelController({
    settings: SETTINGS,
    workspaceDirectory: () => "/workspace",
    activeFileDirectory: () => "/workspace/paper",
    createRuntime: vi.fn(async () => agentRuntime),
    onSnapshot: (snapshot) => snapshots.push(snapshot),
    now: () => 100,
    ...overrides,
  });
  return { instance, snapshots };
}

describe("AgentPanelController", () => {
  it("starts one runtime and keeps it across multiple turns", async () => {
    const agentRuntime = runtime();
    const { instance } = controller(agentRuntime);

    await instance.submit("First task");
    await instance.submit("Second task");

    expect(agentRuntime.start).toHaveBeenCalledTimes(1);
    expect(agentRuntime.prompt).toHaveBeenNthCalledWith(1, "First task");
    expect(agentRuntime.prompt).toHaveBeenNthCalledWith(2, "Second task");
    expect(instance.snapshot().entries.map((entry) => entry.type)).toEqual([
      "user",
      "user",
    ]);
    expect(instance.snapshot().phase).toBe("ready");
  });

  it("waits for an inline permission decision before continuing", async () => {
    let resolvePrompt!: () => void;
    const agentRuntime = runtime();
    const createRuntime = vi.fn(
      async (deps: {
        requestPermission(request: AgentPermissionRequest): Promise<string | undefined>;
      }) => ({
        ...agentRuntime,
        prompt: vi.fn(async () => {
          const selected = await deps.requestPermission({
            toolCallId: "tool-1",
            title: "Edit main.tex",
            locations: [{ path: "/workspace/main.tex", line: 8 }],
            options: [
              { id: "allow", label: "Allow once", kind: "allow_once" },
              { id: "reject", label: "Reject", kind: "reject_once" },
            ],
          });
          expect(selected).toBe("allow");
          await new Promise<void>((resolve) => {
            resolvePrompt = resolve;
          });
        }),
      }),
    );
    const { instance } = controller(agentRuntime, { createRuntime });

    const running = instance.submit("Edit the section");
    await vi.waitFor(() => {
      expect(instance.snapshot().phase).toBe("waiting_permission");
    });

    const entry = instance.snapshot().entries.find(
      (candidate) => candidate.type === "permission",
    );
    expect(entry).toBeDefined();
    if (!entry || entry.type !== "permission") throw new Error("missing permission");

    instance.resolvePermission(entry.id, "allow");
    await vi.waitFor(() => {
      expect(instance.snapshot().phase).toBe("running");
    });
    resolvePrompt();
    await running;

    expect(instance.snapshot().phase).toBe("ready");
  });

  it("auto-approves every edit in full access without a permission card", async () => {
    const agentRuntime = runtime();
    let selected: string | undefined;
    const createRuntime = vi.fn(
      async (deps: {
        requestPermission(request: AgentPermissionRequest): Promise<string | undefined>;
      }) => ({
        ...agentRuntime,
        prompt: vi.fn(async () => {
          selected = await deps.requestPermission({
            toolCallId: "tool-1",
            toolKind: "edit",
            title: "Edit main.tex",
            diffs: [
              { path: "/workspace/main.tex", oldText: "old\n", newText: "new\n" },
            ],
            options: [
              { id: "allow", label: "Allow once", kind: "allow_once" },
              { id: "reject", label: "Reject", kind: "reject_once" },
            ],
          });
        }),
      }),
    );
    const { instance } = controller(agentRuntime, {
      createRuntime,
      initialApprovalMode: "full-access",
    });

    await instance.submit("Edit the section");

    expect(selected).toBe("allow");
    const entry = instance.snapshot().entries.find(
      (candidate) => candidate.type === "permission",
    );
    expect(entry?.type).toBe("permission");
    if (entry?.type === "permission") {
      expect(entry.autoResolved).toBe(true);
      expect(entry.diffs?.[0]?.path).toBe("/workspace/main.tex");
    }
  });

  it("auto-allows workspace edits but asks outside it in auto mode", async () => {
    let inside = "";
    let outside = "";
    const agentRuntime = runtime();
    const createRuntime = vi.fn(
      async (deps: {
        requestPermission(request: AgentPermissionRequest): Promise<string | undefined>;
      }) => ({
        ...agentRuntime,
        prompt: vi.fn(async () => {
          const options = [
            { id: "allow", label: "Allow once", kind: "allow_once" },
            { id: "reject", label: "Reject", kind: "reject_once" },
          ];
          inside =
            (await deps.requestPermission({
              toolKind: "edit",
              title: "Edit inside",
              diffs: [
                { path: "/workspace/main.tex", oldText: "a\n", newText: "b\n" },
              ],
              options,
            })) ?? "";
          outside =
            (await deps.requestPermission({
              toolKind: "edit",
              title: "Edit outside",
              diffs: [
                { path: "/outside/main.tex", oldText: "a\n", newText: "b\n" },
              ],
              options,
            })) ?? "";
        }),
      }),
    );
    const { instance } = controller(agentRuntime, {
      createRuntime,
      initialApprovalMode: "auto",
    });

    const running = instance.submit("Edit");
    await vi.waitFor(() => {
      expect(instance.snapshot().phase).toBe("waiting_permission");
    });
    const pending = instance
      .snapshot()
      .entries.find(
        (entry) => entry.type === "permission" && !entry.resolvedOptionId,
      );
    if (!pending) throw new Error("missing pending permission");
    instance.resolvePermission(pending.id, "allow");
    await running;

    expect(inside).toBe("allow");
    expect(outside).toBe("allow");
    expect(
      instance
        .snapshot()
        .entries.filter((entry) => entry.type === "permission")
        .map((entry) => entry.type === "permission" && entry.autoResolved),
    ).toEqual([true, undefined]);
  });

  it("surfaces advertised authentication methods and resumes the turn", async () => {
    const agentRuntime = runtime();
    const createRuntime = vi.fn(
      async (deps: {
        authenticate(request: {
          agentId: string;
          methods: Array<{ id: string; label: string; type: "agent" | "terminal" }>;
        }): Promise<unknown>;
      }) => ({
        ...agentRuntime,
        prompt: vi.fn(async () => {
          const decision = await deps.authenticate({
            agentId: "opencode",
            methods: [
              {
                id: "login",
                label: "Sign in with OpenCode",
                type: "agent",
              },
            ],
          });
          expect(decision).toEqual({ type: "agent", methodId: "login" });
        }),
      }),
    );
    const { instance } = controller(agentRuntime, { createRuntime });

    const running = instance.submit("Start");
    await vi.waitFor(() => {
      expect(instance.snapshot().phase).toBe("authentication_required");
    });
    expect(instance.snapshot().authMethods).toEqual([
      { id: "login", label: "Sign in with OpenCode", type: "agent" },
    ]);

    await instance.authenticate("login");
    await running;

    expect(instance.snapshot().phase).toBe("ready");
  });

  it("keeps the selected model across a new thread", async () => {
    const first = runtime({
      start: vi.fn(async () => ({
        sessionId: "session-model",
        resumed: false,
        capabilities: {
          list: true,
          load: true,
          resume: true,
          delete: true,
          close: true,
        },
        configOptions: [
          {
            id: "model",
            name: "Model",
            category: "model",
            currentValue: "provider/one",
            options: [
              { value: "provider/one", label: "One" },
              { value: "provider/two", label: "Two" },
            ],
          },
        ] satisfies AgentConfigOption[],
        availableCommands: [],
        promptCapabilities: {
          image: false,
          audio: false,
          embeddedContext: false,
        },
        authMethods: [] satisfies AgentAuthMethod[],
      })),
      setConfigOption: vi.fn(async () => [
        {
          id: "model",
          name: "Model",
          category: "model",
          currentValue: "provider/two",
          options: [
            { value: "provider/one", label: "One" },
            { value: "provider/two", label: "Two" },
          ],
        },
      ]),
    });
    const createRuntime = vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(runtime());
    const { instance } = controller(first, { createRuntime });

    await instance.submit("Use the normal model");
    await instance.selectConfig("model", "provider/two");
    expect(instance.snapshot().currentModel).toBe("provider/two");

    await instance.newThread();
    expect(instance.snapshot().entries).toEqual([]);
    expect(instance.snapshot().currentModel).toBe("provider/two");
    await vi.waitFor(() => expect(createRuntime).toHaveBeenCalledTimes(2));
  });

  it("settles streaming blocks when the agent turn fails", async () => {
    const agentRuntime = runtime();
    const createRuntime = vi.fn(
      async (deps: { onEvent(event: { type: "thinking"; messageId: string; text: string }): void }) => ({
        ...agentRuntime,
        prompt: vi.fn(async () => {
          deps.onEvent({
            type: "thinking",
            messageId: "message-1:reasoning:0",
            text: "Working",
          });
          throw new Error("Agent crashed");
        }),
      }),
    );
    const { instance } = controller(agentRuntime, { createRuntime });

    await instance.submit("Do the task");

    expect(instance.snapshot().phase).toBe("failed");
    expect(
      instance.snapshot().entries.flatMap((entry) =>
        entry.type === "thinking" || entry.type === "assistant"
          ? [entry.streaming]
          : [],
      ),
    ).toEqual([false]);
  });

  it("advances entry ids when reopening a local thread and persists resumed remote sessions", async () => {
    const saved: Array<{ id: string; sessionId?: string }> = [];
    const threadStore = {
      list: vi.fn(async () => [
        {
          id: "local-1",
          agentId: "opencode" as const,
          workspacePath: "/work",
          title: "Saved thread",
          createdAt: 1,
          updatedAt: 2,
          entries: [
            { id: "user-1", type: "user" as const, text: "First question", timestamp: 1 },
            { id: "assistant-1", type: "assistant" as const, text: "First answer", streaming: false, timestamp: 2 },
          ],
          turns: [],
        },
      ]),
      load: vi.fn(async (id: string) =>
        id === "local-1"
          ? {
              id: "local-1",
              agentId: "opencode" as const,
              workspacePath: "/work",
              title: "Saved thread",
              createdAt: 1,
              updatedAt: 2,
              entries: [
                { id: "user-1", type: "user" as const, text: "First question", timestamp: 1 },
                { id: "assistant-1", type: "assistant" as const, text: "First answer", streaming: false, timestamp: 2 },
              ],
              turns: [],
            }
          : undefined,
      ),
      save: vi.fn(async (thread: { id: string; sessionId?: string }) => {
        if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(thread.id)) {
          throw new Error("Invalid agent thread id.");
        }
        saved.push({ id: thread.id, sessionId: thread.sessionId });
      }),
      delete: vi.fn(async () => undefined),
    };

    const createRuntime = vi.fn(
      async (deps: {
        resumeSessionId?: string;
        onEvent(event: { type: "text"; text: string }): void;
      }) => {
        const base = runtime({
          listSessions: vi.fn(async () => [
            { sessionId: "remote-xyz", cwd: "/work", title: "Remote work" },
          ]),
        });
        return {
          ...base,
          start: vi.fn(async () => ({
            ...(await base.start()),
            sessionId: deps.resumeSessionId ?? "session-1",
          })),
          prompt: vi.fn(async () => {
            deps.onEvent({ type: "text", text: "Follow-up reply" });
          }),
        };
      },
    );

    const { instance } = controller(runtime(), { createRuntime, threadStore });
    await instance.openThread("local-1");
    await instance.submit("Second question");

    const entries = instance.snapshot().entries;
    expect(entries.map((entry) => entry.id)).toEqual([
      "user-1",
      "assistant-1",
      "user-2",
      "assistant-2",
    ]);
    expect(entries[1]).toMatchObject({ text: "First answer" });
    expect(entries[3]).toMatchObject({ text: "Follow-up reply" });

    await instance.openThread("remote:remote-xyz");
    await instance.submit("Continue remote");
    expect(saved.at(-1)?.id).not.toContain(":");
    expect(saved.at(-1)?.sessionId).toBe("remote-xyz");
  });

  it("resets an idle runtime when the active executable path changes and spawns the next turn with the new path", async () => {
    const first = runtime();
    const second = runtime();
    const createRuntime = vi
      .fn<(deps: AgentRuntimeDependencies) => Promise<AgentRuntime>>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const { instance } = controller(first, { createRuntime });

    await instance.prepare();
    expect(createRuntime).toHaveBeenCalledTimes(1);
    expect(createRuntime.mock.calls[0]?.[0].definition.command).toBe("opencode");
    expect(instance.snapshot().phase).toBe("ready");

    await instance.updateSettings({
      ...SETTINGS,
      opencodePath: "/custom/bin/opencode",
    });
    expect(first.dispose).toHaveBeenCalledTimes(1);
    expect(instance.snapshot().phase).toBe("idle");

    await instance.submit("Hello with new binary");
    expect(createRuntime).toHaveBeenCalledTimes(2);
    expect(createRuntime.mock.calls[1]?.[0].definition.command).toBe(
      "/custom/bin/opencode",
    );
    expect(createRuntime.mock.calls[1]?.[0].resumeSessionId).toBeUndefined();
    expect(second.prompt).toHaveBeenCalledWith("Hello with new binary");
    expect(instance.snapshot().phase).toBe("ready");
  });

  it("recovers from a failed prepare when opencodePath is updated", async () => {
    const nextRuntime = runtime();
    const createRuntime = vi
      .fn<(deps: AgentRuntimeDependencies) => Promise<AgentRuntime>>()
      .mockRejectedValueOnce(new Error('Could not start OpenCode from "opencode".'))
      .mockResolvedValueOnce(nextRuntime);
    const { instance } = controller(nextRuntime, { createRuntime });

    await instance.prepare();
    expect(instance.snapshot().phase).toBe("failed");
    expect(instance.snapshot().error).toContain("opencode");

    await instance.updateSettings({
      ...SETTINGS,
      opencodePath: "/opt/opencode",
    });
    expect(instance.snapshot().phase).toBe("idle");
    expect(instance.snapshot().error).toBeUndefined();

    await instance.submit("Retry after fixing path");
    expect(createRuntime).toHaveBeenCalledTimes(2);
    expect(createRuntime.mock.calls[1]?.[0].definition.command).toBe(
      "/opt/opencode",
    );
    expect(instance.snapshot().phase).toBe("ready");
  });

  it("resets a failed codex runtime when codexPath or codexAcpPath changes without wiping entries", async () => {
    const failedRuntime = runtime({
      prompt: vi.fn(async () => {
        throw new Error("Codex process exited");
      }),
    });
    const recoveredRuntime = runtime();
    const createRuntime = vi
      .fn<(deps: AgentRuntimeDependencies) => Promise<AgentRuntime>>()
      .mockResolvedValueOnce(failedRuntime)
      .mockResolvedValueOnce(recoveredRuntime);
    const { instance } = controller(failedRuntime, {
      createRuntime,
      initialAgentId: "codex",
    });

    await instance.submit("Check citations");
    expect(instance.snapshot().phase).toBe("failed");
    const entriesBefore = instance.snapshot().entries;
    expect(entriesBefore.map((entry) => entry.type)).toEqual(["user", "error"]);

    await instance.updateSettings({
      ...SETTINGS,
      codexAcpPath: "/opt/bin/codex-acp",
      codexPath: "/opt/bin/codex",
    });
    expect(failedRuntime.dispose).toHaveBeenCalledTimes(1);
    expect(instance.snapshot().phase).toBe("idle");
    expect(instance.snapshot().error).toBeUndefined();
    expect(instance.snapshot().entries).toEqual(entriesBefore);

    await instance.submit("Try again");
    expect(createRuntime).toHaveBeenCalledTimes(2);
    expect(createRuntime.mock.calls[1]?.[0].definition.command).toBe(
      "/opt/bin/codex-acp",
    );
    expect(createRuntime.mock.calls[1]?.[0].definition.env).toEqual({
      CODEX_PATH: "/opt/bin/codex",
    });
    expect(instance.snapshot().phase).toBe("ready");
  });

  it("keeps an active conversation intact when opencodePath changes and applies the new path on a fresh thread", async () => {
    const first = runtime();
    const second = runtime();
    const createRuntime = vi
      .fn<(deps: AgentRuntimeDependencies) => Promise<AgentRuntime>>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const { instance } = controller(first, { createRuntime });

    await instance.submit("First turn");
    expect(instance.snapshot().entries).toHaveLength(1);
    expect(instance.snapshot().phase).toBe("ready");

    await instance.updateSettings({
      ...SETTINGS,
      opencodePath: "/next/opencode",
    });
    expect(first.dispose).not.toHaveBeenCalled();
    expect(instance.snapshot().phase).toBe("ready");
    expect(instance.snapshot().entries).toHaveLength(1);

    await instance.submit("Second turn");
    expect(createRuntime).toHaveBeenCalledTimes(1);
    expect(first.prompt).toHaveBeenNthCalledWith(2, "Second turn");

    await instance.newThread();
    await vi.waitFor(() => expect(createRuntime).toHaveBeenCalledTimes(2));
    expect(first.dispose).toHaveBeenCalledTimes(1);
    expect(createRuntime.mock.calls[1]?.[0].definition.command).toBe(
      "/next/opencode",
    );
  });

  it("does not disrupt a running turn when opencodePath changes", async () => {
    let finishPrompt!: () => void;
    const first = runtime({
      prompt: vi.fn(
        async () =>
          new Promise<void>((resolve) => {
            finishPrompt = resolve;
          }),
      ),
    });
    const second = runtime();
    const createRuntime = vi
      .fn<(deps: AgentRuntimeDependencies) => Promise<AgentRuntime>>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const { instance } = controller(first, { createRuntime });

    const running = instance.submit("In-flight turn");
    await vi.waitFor(() => {
      expect(first.prompt).toHaveBeenCalledTimes(1);
      expect(instance.snapshot().phase).toBe("running");
    });

    await instance.updateSettings({
      ...SETTINGS,
      opencodePath: "/next/opencode",
    });
    expect(first.cancel).not.toHaveBeenCalled();
    expect(first.dispose).not.toHaveBeenCalled();
    expect(instance.snapshot().phase).toBe("running");

    finishPrompt();
    await running;
    expect(instance.snapshot().phase).toBe("ready");

    await instance.newThread();
    await vi.waitFor(() => expect(createRuntime).toHaveBeenCalledTimes(2));
    expect(createRuntime.mock.calls[1]?.[0].definition.command).toBe(
      "/next/opencode",
    );
  });

  it("applies updated model settings to a ready runtime when available and preserves unchanged agents' model picks", async () => {
    const modelOptions: AgentConfigOption[] = [
      {
        id: "model",
        name: "Model",
        category: "model",
        currentValue: "provider/one",
        options: [
          { value: "provider/one", label: "One" },
          { value: "provider/two", label: "Two" },
        ],
      },
    ];
    const first = runtime({
      start: vi.fn(async () => ({
        sessionId: "session-model",
        resumed: false,
        capabilities: {
          list: true,
          load: true,
          resume: true,
          delete: true,
          close: true,
        },
        configOptions: modelOptions,
        availableCommands: [],
        promptCapabilities: {
          image: false,
          audio: false,
          embeddedContext: false,
        },
        authMethods: [] satisfies AgentAuthMethod[],
      })),
      setConfigOption: vi.fn(async (_configId, value) => [
        {
          ...modelOptions[0]!,
          currentValue: value,
        },
      ]),
    });
    const second = runtime();
    const third = runtime();
    const createRuntime = vi
      .fn<(deps: AgentRuntimeDependencies) => Promise<AgentRuntime>>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second)
      .mockResolvedValueOnce(third);
    const initialSettings: AgentSettings = {
      ...SETTINGS,
      opencodeModel: "provider/one",
      codexModel: "",
    };
    const { instance } = controller(first, {
      settings: initialSettings,
      initialModels: { opencode: "provider/one" },
      createRuntime,
    });

    await instance.prepare();
    expect(instance.snapshot().currentModel).toBe("provider/one");

    await instance.updateSettings({
      ...initialSettings,
      opencodeModel: "provider/two",
    });
    expect(first.setConfigOption).toHaveBeenCalledWith("model", "provider/two");
    expect(instance.snapshot().currentModel).toBe("provider/two");

    // Pick another model interactively, then change unrelated settings (codexModel & opencodePath):
    // opencode's active model pick must not be clobbered.
    await instance.submit("Keep my active pick");
    await instance.selectConfig("model", "provider/one");
    expect(instance.snapshot().currentModel).toBe("provider/one");

    const setConfigCallsBefore = vi.mocked(first.setConfigOption).mock.calls.length;
    await instance.updateSettings({
      ...initialSettings,
      opencodePath: "/custom/opencode",
      opencodeModel: "provider/two",
      codexModel: "o4-mini",
    });
    expect(first.setConfigOption).toHaveBeenCalledTimes(setConfigCallsBefore);
    expect(instance.snapshot().currentModel).toBe("provider/one");

    await instance.newThread();
    await vi.waitFor(() => expect(createRuntime).toHaveBeenCalledTimes(2));
    expect(createRuntime.mock.calls[1]?.[0].preferredModel).toBe("provider/one");

    await instance.selectAgent("codex");
    await vi.waitFor(() => expect(createRuntime).toHaveBeenCalledTimes(3));
    expect(createRuntime.mock.calls[2]?.[0].preferredModel).toBe("o4-mini");
  });

  it("updates idle model snapshot and skips live setConfigOption when a configured model is not in configOptions", async () => {
    const modelOptions: AgentConfigOption[] = [
      {
        id: "model",
        name: "Model",
        category: "model",
        currentValue: "provider/one",
        options: [{ value: "provider/one", label: "One" }],
      },
    ];
    const first = runtime({
      start: vi.fn(async () => ({
        sessionId: "session-1",
        resumed: false,
        capabilities: {
          list: true,
          load: true,
          resume: true,
          delete: true,
          close: true,
        },
        configOptions: modelOptions,
        availableCommands: [],
        promptCapabilities: {
          image: false,
          audio: false,
          embeddedContext: false,
        },
        authMethods: [] satisfies AgentAuthMethod[],
      })),
    });
    const second = runtime();
    const createRuntime = vi
      .fn<(deps: AgentRuntimeDependencies) => Promise<AgentRuntime>>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const { instance } = controller(first, { createRuntime });

    await instance.updateSettings({
      ...SETTINGS,
      opencodeModel: "provider/one",
    });
    expect(instance.snapshot().currentModel).toBe("provider/one");

    await instance.updateSettings({
      ...SETTINGS,
      opencodeModel: "",
    });
    expect(instance.snapshot().currentModel).toBeUndefined();

    await instance.prepare();
    await instance.updateSettings({
      ...SETTINGS,
      opencodeModel: "provider/not-in-list",
    });
    expect(first.setConfigOption).not.toHaveBeenCalled();
    expect(instance.snapshot().currentModel).toBe("provider/one");

    await instance.newThread();
    await vi.waitFor(() => expect(createRuntime).toHaveBeenCalledTimes(2));
    expect(createRuntime.mock.calls[1]?.[0].preferredModel).toBe(
      "provider/not-in-list",
    );
  });

  it("syncApprovalMode updates snapshot and permission behavior without invoking onApprovalModeChanged", async () => {
    let selected: string | undefined;
    const baseRuntime = runtime();
    const createRuntime = vi.fn(
      async (deps: {
        requestPermission(
          request: AgentPermissionRequest,
        ): Promise<string | undefined>;
      }) => ({
        ...baseRuntime,
        prompt: vi.fn(async () => {
          selected = await deps.requestPermission({
            toolCallId: "tool-1",
            toolKind: "edit",
            title: "Edit main.tex",
            diffs: [
              { path: "/workspace/main.tex", oldText: "a\n", newText: "b\n" },
            ],
            options: [
              { id: "allow", label: "Allow once", kind: "allow_once" },
              { id: "reject", label: "Reject", kind: "reject_once" },
            ],
          });
        }),
      }),
    );
    const onApprovalModeChanged = vi.fn();
    const { instance, snapshots } = controller(baseRuntime, {
      createRuntime,
      initialApprovalMode: "approval-required",
      onApprovalModeChanged,
    });

    const initialCount = snapshots.length;
    instance.syncApprovalMode("approval-required");
    expect(snapshots).toHaveLength(initialCount);
    expect(onApprovalModeChanged).not.toHaveBeenCalled();

    instance.syncApprovalMode("full-access");
    expect(instance.snapshot().approvalMode).toBe("full-access");
    expect(snapshots).toHaveLength(initialCount + 1);
    expect(onApprovalModeChanged).not.toHaveBeenCalled();

    await instance.submit("Edit under synced full-access mode");
    expect(selected).toBe("allow");

    await instance.setApprovalMode("auto");
    expect(instance.snapshot().approvalMode).toBe("auto");
    expect(onApprovalModeChanged).toHaveBeenCalledTimes(1);
    expect(onApprovalModeChanged).toHaveBeenCalledWith("auto");
  });
});
