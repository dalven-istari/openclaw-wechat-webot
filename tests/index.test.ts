import { describe, expect, it, vi } from "vitest";
import plugin from "../index.js";
import setupEntry from "../setup-entry.js";
import {
  collectRuntimeConfigAssignments,
  secretTargetRegistryEntries,
} from "../secret-contract-api.js";

function createThrowingRuntimeProxy(): unknown {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        throw new Error(`Unexpected access to api.runtime.${String(prop)}`);
      },
    },
  );
}

describe("plugin entrypoints", () => {
  it("does not access api.runtime in cli-metadata mode", () => {
    const registerChannel = vi.fn();
    const registerCli = vi.fn();
    const registerTool = vi.fn();

    expect(() =>
      plugin.register({
        registrationMode: "cli-metadata",
        runtime: createThrowingRuntimeProxy() as never,
        registerChannel,
        registerCli,
        registerTool,
      }),
    ).not.toThrow();

    expect(registerCli).toHaveBeenCalledOnce();
    expect(registerChannel).not.toHaveBeenCalled();
    expect(registerTool).not.toHaveBeenCalled();
  });

  it("does not access api.runtime in setup-only mode", () => {
    const registerChannel = vi.fn();
    const registerCli = vi.fn();
    const registerTool = vi.fn();

    expect(() =>
      plugin.register({
        registrationMode: "setup-only",
        runtime: createThrowingRuntimeProxy() as never,
        registerChannel,
        registerCli,
        registerTool,
      }),
    ).not.toThrow();

    expect(registerChannel).toHaveBeenCalledOnce();
    expect(registerChannel).toHaveBeenCalledWith({ plugin: plugin.channelPlugin });
    expect(registerCli).not.toHaveBeenCalled();
    expect(registerTool).not.toHaveBeenCalled();
  });

  it("registers channel, runtime, CLI metadata, and tools in full mode", () => {
    const registerChannel = vi.fn();
    const registerCli = vi.fn();
    const registerTool = vi.fn();

    plugin.register({
      registrationMode: "full",
      runtime: { version: "2026.12.0" },
      registerChannel,
      registerCli,
      registerTool,
    });

    expect(registerChannel).toHaveBeenCalledOnce();
    expect(registerCli).toHaveBeenCalledOnce();
    expect(registerTool.mock.calls.length).toBeGreaterThanOrEqual(5);
  });

  it("exports a lightweight setup entry", () => {
    expect(setupEntry.plugin).toBeDefined();
    expect(setupEntry.plugin.id).toBe("wechat-webot");
  });

  it("exposes secret contract entries and collects account/channel apiKey", () => {
    expect(secretTargetRegistryEntries.length).toBeGreaterThanOrEqual(2);
    expect(
      secretTargetRegistryEntries.some((e) => e.pathPattern === "channels.wechat-webot.apiKey"),
    ).toBe(true);
    expect(
      secretTargetRegistryEntries.some(
        (e) => e.pathPattern === "channels.wechat-webot.accounts.*.apiKey",
      ),
    ).toBe(true);

    const assignments: Array<{ path: string; value: unknown }> = [];
    collectRuntimeConfigAssignments({
      config: {
        channels: {
          "wechat-webot": {
            apiKey: "top-key",
            accounts: {
              work: { apiKey: "work-key" },
            },
          },
        },
      },
      context: { assignments },
    });

    expect(assignments).toEqual([
      { path: "channels.wechat-webot.apiKey", value: "top-key" },
      { path: "channels.wechat-webot.accounts.work.apiKey", value: "work-key" },
    ]);
  });
});
