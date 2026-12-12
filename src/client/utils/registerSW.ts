import type { RegisterOptions } from "./pwaUpdate";

interface WorkboxInstance {
  addEventListener(type: string, listener: (event: WorkboxEvent) => void): void;
  register(options: {
    immediate: boolean;
  }): Promise<{ update: () => Promise<unknown> } | undefined>;
  messageSkipWaiting(): void;
}

interface WorkboxEvent {
  isUpdate?: boolean;
  isExternal?: boolean;
}

interface WorkboxModule {
  Workbox: new (url: string, options: { scope: string }) => WorkboxInstance;
}

type UpdateSW = (reloadPage?: boolean) => Promise<void>;

interface RegisterSWSeams {
  loadWorkbox?: () => Promise<WorkboxModule>;
}

const loadWorkboxModule = async (): Promise<WorkboxModule> => {
  const { Workbox } = await import("workbox-window");
  return { Workbox };
};

export const registerSW = (
  { immediate, onNeedRefresh, onOfflineReady, onRegisteredSW }: RegisterOptions,
  { loadWorkbox = loadWorkboxModule }: RegisterSWSeams = {},
): UpdateSW => {
  if (!("serviceWorker" in navigator)) return async () => {};

  if (import.meta.env.DEV) {
    void (async () => {
      try {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map(async (registration) => registration.unregister()));
      } catch {}
    })();
    return async () => {};
  }

  let workbox: WorkboxInstance | undefined;
  const registration = (async () => {
    try {
      const { Workbox } = await loadWorkbox();
      workbox = new Workbox("/sw.js", { scope: "/" });
      let prompted = false;
      const prompt = (): void => {
        prompted = true;
        onNeedRefresh();
      };
      workbox.addEventListener("waiting", prompt);
      workbox.addEventListener("installed", (event) => {
        if (typeof event.isUpdate === "undefined") {
          if (event.isExternal) prompt();
          else if (!prompted) onOfflineReady();
        } else if (!event.isUpdate) onOfflineReady();
      });
      workbox.addEventListener("controlling", (event) => {
        if (event.isUpdate) window.location.reload();
      });
      const result = await workbox.register({ immediate });
      onRegisteredSW("/sw.js", result);
    } catch {
      workbox = undefined;
    }
  })();

  return async () => {
    await registration;
    workbox?.messageSkipWaiting();
  };
};
