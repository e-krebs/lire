import { httpTransport } from "client/api/adapters/http";
import { type LogRequest, LogRequestSchema } from "shared/feedsApi/telemetry";

type ClientLogEvent = LogRequest["events"][number];

const FLUSH_DELAY_MS = 5_000;
const BATCH_SIZE = 10;
const DEDUPE_WINDOW_MS = 60_000;
const BUDGET_WINDOW_MS = 60_000;
const MAX_EVENTS_PER_MINUTE = 20;

let queue: ClientLogEvent[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let sentAt: number[] = [];
const lastSeen = new Map<string, number>();

const flush = ({ keepalive }: { keepalive: boolean }): void => {
  clearTimeout(timer);
  timer = undefined;
  if (queue.length === 0) return;
  const events = queue;
  queue = [];
  httpTransport({ method: "POST", path: "/api/log", body: { events }, keepalive }).catch(
    () => undefined,
  );
};

const isRepeat = ({ key, now }: { key: string; now: number }): boolean => {
  const last = lastSeen.get(key);
  return last !== undefined && now - last < DEDUPE_WINDOW_MS;
};

const pruneLastSeen = ({ now }: { now: number }): void => {
  for (const [key, time] of lastSeen) {
    if (now - time >= DEDUPE_WINDOW_MS) lastSeen.delete(key);
  }
};

const withinBudget = ({ now }: { now: number }): boolean => {
  sentAt = sentAt.filter((time) => now - time < BUDGET_WINDOW_MS);
  if (sentAt.length >= MAX_EVENTS_PER_MINUTE) return false;
  sentAt.push(now);
  return true;
};

// Fire-and-forget: never throws, never retries, and does nothing outside real mode.
export const clientLog = (entry: ClientLogEvent): void => {
  if (import.meta.env.VITE_API_MODE !== "real") return;
  if (!LogRequestSchema.safeParse({ events: [entry] }).success) return;
  const now = Date.now();
  const key = JSON.stringify([entry.level, entry.event, entry.fields]);
  pruneLastSeen({ now });
  if (isRepeat({ key, now }) || !withinBudget({ now })) return;
  lastSeen.set(key, now);
  queue.push(entry);
  if (queue.length >= BATCH_SIZE) flush({ keepalive: false });
  else
    timer ??= setTimeout(() => {
      flush({ keepalive: false });
    }, FLUSH_DELAY_MS);
};

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    flush({ keepalive: true });
  });
}
