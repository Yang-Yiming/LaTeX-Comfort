import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decidePermission } from "./approval-policy";
import type { AgentPermissionRequest } from "./types";

const options = [
  { id: "once", label: "Allow once", kind: "allow_once" },
  { id: "always", label: "Always allow", kind: "allow_always" },
  { id: "reject", label: "Reject", kind: "reject_once" },
];

function request(
  toolKind: AgentPermissionRequest["toolKind"],
  path = "/work/main.tex",
): AgentPermissionRequest {
  return {
    toolKind,
    title: "Edit main.tex",
    locations: [{ path }],
    diffs: [
      {
        path,
        oldText: "old\n",
        newText: "new\n",
      },
    ],
    options,
  };
}

describe("decidePermission", () => {
  it("allows everything in full access", () => {
    expect(decidePermission(request("edit"), "full-access", "/work")).toEqual({
      type: "allow",
      optionId: "once",
    });
  });

  it("asks before every edit in approval-required", () => {
    expect(decidePermission(request("edit"), "approval-required", "/work")).toEqual({
      type: "ask",
    });
  });

  it("keeps reads quiet in approval-required", () => {
    expect(decidePermission(request("read"), "approval-required", "/work")).toEqual({
      type: "allow",
      optionId: "once",
    });
  });

  it("allows edits inside the workspace in auto", () => {
    expect(decidePermission(request("edit"), "auto", "/work")).toEqual({
      type: "allow",
      optionId: "once",
    });
  });

  it("asks before edits outside the workspace in auto", () => {
    expect(
      decidePermission(request("edit", "/outside/main.tex"), "auto", "/work"),
    ).toEqual({ type: "ask" });
  });

  it("asks before shell, deletes and fetches in auto", () => {
    for (const kind of ["execute", "delete", "fetch", "other"] as const) {
      expect(decidePermission(request(kind), "auto", "/work")).toEqual({
        type: "ask",
      });
    }
  });

  it("asks before reading outside the workspace even in approval-required or auto", () => {
    expect(
      decidePermission(request("read", "/outside/.ssh/id_rsa"), "approval-required", "/work"),
    ).toEqual({ type: "ask" });
    expect(
      decidePermission(request("read", "/outside/.ssh/id_rsa"), "auto", "/work"),
    ).toEqual({ type: "ask" });
  });

  it("falls back to asking when no allow option exists", () => {
    const bare = {
      ...request("read"),
      options: [{ id: "reject", label: "Reject", kind: "reject_once" }],
    };
    expect(decidePermission(bare, "full-access", "/work")).toEqual({ type: "ask" });
  });

  it("asks before editing or reading through a symlink that escapes the workspace", () => {
    const base = mkdtempSync(path.join(os.tmpdir(), "latex-comfort-policy-"));
    try {
      const workspace = path.join(base, "workspace");
      const outside = path.join(base, "outside");
      mkdirSync(workspace, { recursive: true });
      mkdirSync(outside, { recursive: true });
      const secret = path.join(outside, "secret.tex");
      writeFileSync(secret, "secret\n");
      const link = path.join(workspace, "escape.tex");
      symlinkSync(secret, link);
      const dangling = path.join(workspace, "dangling.tex");
      symlinkSync(path.join(outside, "future.tex"), dangling);

      expect(decidePermission(request("edit", link), "auto", workspace)).toEqual({
        type: "ask",
      });
      expect(
        decidePermission(request("read", link), "approval-required", workspace),
      ).toEqual({ type: "ask" });
      expect(
        decidePermission(request("edit", dangling), "auto", workspace),
      ).toEqual({ type: "ask" });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
