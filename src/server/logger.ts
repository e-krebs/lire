import { CLIENT_EVENTS, LogFieldSchemas, type LogFields } from "shared/feedsApi/telemetry";
import type { Env } from "./env";

type LogEvent =
  | "oauth_callback_failed"
  | "unexpected_worker_error"
  | "user_report"
  | (typeof CLIENT_EVENTS)[number];

type Level = "info" | "warn" | "error";
type Line = Record<string, unknown>;
type Entry = { event: LogEvent } & LogFields;

export interface Logger {
  info: (entry: Entry) => void;
  warn: (entry: Entry) => void;
  error: (entry: Entry) => void;
  identify: (logId: string) => void;
  flush: () => void;
}

const LOGS_URL = "https://appsignal-endpoint.net/logs/json";
const SOURCE = "lire-worker";
const FIELDS = new Map<string, { safeParse: (value: unknown) => { success: boolean } }>(
  Object.entries(LogFieldSchemas),
);

const clean = (fields: Record<string, unknown>): Line =>
  Object.fromEntries(
    Object.entries(fields).filter(([key, value]) => FIELDS.get(key)?.safeParse(value).success),
  );

export const createLogger = ({
  requestId,
  env,
  ctx,
}: {
  requestId: string;
  env: Pick<Env, "APPSIGNAL_LOG_SOURCE_KEY">;
  ctx: Pick<ExecutionContext, "waitUntil">;
}): Logger => {
  const queue: { timestamp: string; severity: Level; attributes: Line }[] = [];
  let logId: string | undefined;
  const write = (level: Level) => (entry: Entry) => {
    const { event, ...fields } = entry;
    const attributes = { event, requestId, ...(logId ? { logId } : {}), ...clean(fields) };
    queue.push({ timestamp: new Date().toISOString(), severity: level, attributes });
    const line = JSON.stringify({ level, ...attributes });
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.log(line);
  };
  return {
    info: write("info"),
    warn: write("warn"),
    error: write("error"),
    identify: (id) => {
      logId = id;
    },
    flush: () => {
      const key = env.APPSIGNAL_LOG_SOURCE_KEY;
      if (!key || queue.length === 0) return;
      const body = queue
        .splice(0)
        .map(({ timestamp, severity, attributes }) =>
          JSON.stringify({
            timestamp,
            group: SOURCE,
            severity,
            message: String(attributes.event),
            hostname: SOURCE,
            attributes,
          }),
        )
        .join("\n");
      // A failure here must stay silent: its text would carry the key in the URL.
      ctx.waitUntil(
        fetch(`${LOGS_URL}?api_key=${encodeURIComponent(key)}`, {
          method: "POST",
          headers: { "Content-Type": "application/x-ndjson" },
          body,
        })
          .then(() => {})
          .catch(() => {}),
      );
    },
  };
};
