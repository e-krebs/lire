import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerSW } from "../registerSW";

type Listener = (event: { isUpdate?: boolean; isExternal?: boolean }) => void;

const fakeWorkbox = () => {
  const listeners = new Map<string, Listener>();
  const registration = { update: vi.fn<() => Promise<void>>() };
  const fake = {
    construct: vi.fn<(url: string, options: { scope: string }) => void>(),
    register: vi.fn<(options: { immediate: boolean }) => Promise<typeof registration>>(),
    skipWaiting: vi.fn<() => void>(),
    registration,
  };
  fake.register.mockResolvedValue(registration);

  class Workbox {
    constructor(url: string, options: { scope: string }) {
      fake.construct(url, options);
    }
    addEventListener(type: string, listener: Listener) {
      listeners.set(type, listener);
    }
    register = fake.register;
    messageSkipWaiting = fake.skipWaiting;
  }

  return {
    fake,
    listeners,
    seams: {
      loadWorkbox: vi
        .fn<() => Promise<{ Workbox: typeof Workbox }>>()
        .mockResolvedValue({ Workbox }),
    },
  };
};

const options = () => ({
  immediate: true,
  onNeedRefresh: vi.fn<() => void>(),
  onOfflineReady: vi.fn<() => void>(),
  onRegisteredSW: vi.fn<() => void>(),
});

describe("registerSW", () => {
  beforeEach(() => {
    vi.stubEnv("DEV", false);
    vi.stubGlobal("navigator", { serviceWorker: {} });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("registers the worker, reports its state, and activates an update", async () => {
    const workbox = fakeWorkbox();
    const callbacks = options();
    const update = registerSW(callbacks, workbox.seams);
    await update(true);

    expect(workbox.fake.construct).toHaveBeenCalledWith("/sw.js", { scope: "/" });
    expect(workbox.fake.register).toHaveBeenCalledWith({ immediate: true });
    expect(callbacks.onRegisteredSW).toHaveBeenCalledWith("/sw.js", workbox.fake.registration);
    expect(workbox.fake.skipWaiting).toHaveBeenCalledOnce();
    workbox.listeners.get("installed")?.({ isUpdate: false });
    expect(callbacks.onOfflineReady).toHaveBeenCalledOnce();
    workbox.listeners.get("waiting")?.({});
    workbox.listeners.get("installed")?.({ isExternal: true });
    expect(callbacks.onNeedRefresh).toHaveBeenCalledTimes(2);
    const reload = vi.fn<() => void>();
    vi.stubGlobal("location", { reload });
    workbox.listeners.get("controlling")?.({ isUpdate: false });
    workbox.listeners.get("controlling")?.({ isUpdate: true });
    expect(reload).toHaveBeenCalledOnce();
  });

  it("does nothing without service worker support", async () => {
    vi.stubGlobal("navigator", {});
    const workbox = fakeWorkbox();
    await registerSW(options(), workbox.seams)();
    expect(workbox.fake.construct).not.toHaveBeenCalled();
  });

  it("swallows an import failure", async () => {
    const workbox = fakeWorkbox();
    const seams = {
      loadWorkbox: vi.fn<() => Promise<never>>().mockRejectedValue(new Error("import failed")),
    };
    await expect(registerSW(options(), seams)()).resolves.toBeUndefined();
    expect(workbox.fake.skipWaiting).not.toHaveBeenCalled();
  });

  it("swallows a registration failure", async () => {
    const workbox = fakeWorkbox();
    workbox.fake.register.mockRejectedValue(new Error("registration failed"));
    await expect(registerSW(options(), workbox.seams)()).resolves.toBeUndefined();
    expect(workbox.fake.skipWaiting).not.toHaveBeenCalled();
  });

  it("unregisters old workers in development", async () => {
    vi.stubEnv("DEV", true);
    const unregister = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
    const getRegistrations = vi
      .fn<() => Promise<{ unregister: typeof unregister }[]>>()
      .mockResolvedValue([{ unregister }]);
    vi.stubGlobal("navigator", { serviceWorker: { getRegistrations } });
    const workbox = fakeWorkbox();
    await registerSW(options(), workbox.seams)();
    await vi.waitFor(() => {
      expect(unregister).toHaveBeenCalledOnce();
    });
    expect(workbox.fake.construct).not.toHaveBeenCalled();
  });
});
