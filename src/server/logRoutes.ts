import {
  LOG_BODY_LIMIT_BYTES,
  LogRequestSchema,
  ReportRequestSchema,
  type ReportAnswer,
} from "shared/feedsApi/telemetry";
import type { Logger } from "./logger";

// Spends budget for the caller and answers whether the events fit the caller's window.
export interface Caller {
  spend: (count: number) => Promise<boolean>;
}

const reply = ({ status, body }: { status: number; body?: unknown }): Response =>
  body === undefined
    ? new Response(null, { status, headers: { "Cache-Control": "no-store" } })
    : new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      });

const tooLarge = (): Response => reply({ status: 413, body: { error: "payload_too_large" } });
const badRequest = (message: string): Response =>
  reply({ status: 400, body: { error: "bad_request", message } });

const readBounded = async ({ request }: { request: Request }): Promise<string | undefined> => {
  const reader: ReadableStreamDefaultReader<Uint8Array> | undefined = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    size += chunk.value.byteLength;
    if (size > LOG_BODY_LIMIT_BYTES) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(chunk.value);
  }
  return new Blob(chunks).text();
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

export const handleLog = async ({
  request,
  logger,
  caller,
}: {
  request: Request;
  logger: Logger;
  caller: Caller;
}): Promise<Response> => {
  const text = await readBounded({ request });
  if (text === undefined) return tooLarge();
  const parsed = LogRequestSchema.safeParse(parseJson(text));
  if (!parsed.success) return badRequest("Invalid log body.");
  const { events } = parsed.data;
  if (!(await caller.spend(events.length)))
    return reply({ status: 429, body: { error: "rate_limited" } });
  for (const { level, event, requestId, fields } of events)
    logger[level]({ event, ...fields, clientRequestId: requestId });
  return reply({ status: 204 });
};

export const handleReport = async ({
  request,
  logger,
  caller,
}: {
  request: Request;
  logger: Logger;
  caller: Caller;
}): Promise<Response> => {
  const text = await readBounded({ request });
  if (text === undefined) return tooLarge();
  const parsed = ReportRequestSchema.safeParse(parseJson(text));
  if (!parsed.success) return badRequest("Invalid report body.");
  if (!(await caller.spend(1))) return reply({ status: 429, body: { error: "rate_limited" } });
  const { requestId, ...report } = parsed.data;
  const reportId = Array.from(crypto.getRandomValues(new Uint8Array(4)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  logger.error({ event: "user_report", reportId, clientRequestId: requestId, ...report });
  return reply({ status: 200, body: { reportId } satisfies ReportAnswer });
};
