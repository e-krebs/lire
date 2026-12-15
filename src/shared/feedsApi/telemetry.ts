import { z } from "zod";

// The log and report contract, shared by the Worker's logger and the client that posts to it.

const LOG_LEVELS = ["info", "warn", "error"] as const;
export const CLIENT_EVENTS = ["request_failed", "render_failed"] as const;
const LOG_STEPS = [
  "state",
  "authorize",
  "token",
  "token-parse",
  "profile",
  "profile-parse",
  "sign-in",
] as const;
const OAUTH_CODES = [
  "no-state",
  "cookie",
  "consume",
  "no-code",
  "access_denied",
  "oauth_error",
] as const;

// Mirrors the client route tree in src/client/routes/.
export const CLIENT_ROUTES = [
  "/",
  "/subscriptions",
  "/subscriptions_/add",
  "/stream/$streamKey",
  "/stream/$streamKey/entry/$entryId",
  "/credits",
  "/dev/external-links",
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ERROR_NAME = /^\w{1,40}$/;
const APP_VERSION = /^([0-9a-f]{7,40}|dev)$/;
const NOTE_MAX_LENGTH = 500;

export const LogFieldSchemas = {
  step: z.enum(LOG_STEPS),
  code: z.enum([...OAUTH_CODES, ...CLIENT_EVENTS]),
  status: z.number().int().nonnegative(),
  durationMs: z.number().nonnegative(),
  route: z.enum(CLIENT_ROUTES),
  errorName: z.string().regex(ERROR_NAME),
  clientRequestId: z.string().regex(UUID),
  reportId: z.string().regex(/^[0-9a-f]{8}$/),
  appVersion: z.string().regex(APP_VERSION),
  note: z.string().max(NOTE_MAX_LENGTH),
};

const LogFieldsSchema = z.strictObject(LogFieldSchemas).partial();
export type LogFields = z.infer<typeof LogFieldsSchema>;

const ClientFieldsSchema = LogFieldsSchema.pick({
  step: true,
  code: true,
  status: true,
  durationMs: true,
  route: true,
  errorName: true,
  appVersion: true,
});

const ClientLogEventSchema = z.strictObject({
  level: z.enum(LOG_LEVELS),
  event: z.enum(CLIENT_EVENTS),
  requestId: z.uuid().optional(),
  fields: ClientFieldsSchema.optional(),
});

export const LogRequestSchema = z.strictObject({
  events: z.array(ClientLogEventSchema).min(1).max(10),
});
export type LogRequest = z.infer<typeof LogRequestSchema>;

export const ReportRequestSchema = z.strictObject({
  requestId: z.uuid().optional(),
  code: z.enum(CLIENT_EVENTS).optional(),
  route: LogFieldSchemas.route,
  appVersion: LogFieldSchemas.appVersion,
  note: LogFieldSchemas.note.optional(),
});
export type ReportRequest = z.infer<typeof ReportRequestSchema>;

export const ReportAnswerSchema = z.strictObject({ reportId: LogFieldSchemas.reportId });
export type ReportAnswer = z.infer<typeof ReportAnswerSchema>;

export const LOG_BODY_LIMIT_BYTES = 8 * 1024;
