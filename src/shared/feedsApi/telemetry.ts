import { z } from "zod";

// The log field contract: the Worker's logger keeps only fields that match.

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
const CLIENT_ROUTES = [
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
