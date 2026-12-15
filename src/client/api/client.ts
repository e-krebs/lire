import type { StreamKey } from "shared/feedsApi/streamKey";
import {
  ReportAnswerSchema,
  type ReportAnswer,
  type ReportRequest,
} from "shared/feedsApi/telemetry";
import {
  AuthStatusSchema,
  CategoriesSchema,
  CountsSchema,
  EntryPageSchema,
  EntrySchema,
  FeedPreviewSchema,
  FeedSearchResultsSchema,
  FeedsSchema,
  NewsletterAddressSchema,
  OnboardingStateSchema,
  PreferencesSchema,
  ProfileSchema,
  SunPhaseSchema,
  WebFeedAnalysisSchema,
  WebFeedReanalysisSchema,
  WebFeedStatusSchema,
} from "shared/feedsApi/types";
import type {
  AuthStatus,
  Category,
  Counts,
  Entry,
  EntryPage,
  Feed,
  FeedPreview,
  FeedSearchResult,
  NewsletterAddress,
  OnboardingPatch,
  OnboardingState,
  Preferences,
  PreferencesUpdate,
  Profile,
  SunPhase,
  WebFeedAnalysis,
  WebFeedReanalysis,
  WebFeedStatus,
  WebFeedVariant,
} from "shared/feedsApi/types";
import { httpTransport } from "client/api/adapters/http";
import type { Transport, TransportRequest, TransportResponse } from "client/api/transport";

type ApiErrorCode = "sign_in_required" | "premium_required" | "rate_limited" | "http";

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly retryAfter?: number;
  readonly requestId?: string;

  constructor({
    status,
    code,
    message,
    retryAfter,
    requestId,
  }: {
    status: number;
    code: ApiErrorCode;
    message?: string;
    retryAfter?: number;
    requestId?: string;
  }) {
    super(message ?? `API error (${status})`);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
    this.requestId = requestId;
  }
}

// Mock mode is the default: only an explicit "real" targets the Worker.
export const isMockMode = (): boolean => import.meta.env.VITE_API_MODE !== "real";

const importFixtureTransport = async (): Promise<Transport> =>
  import("client/api/adapters/fixture").then((m) => m.fixtureTransport);

// The literal env compares, not isMockMode(), let the bundler drop the fixture chunk from a real
// build. Mock mode starts the import at module load, so the chunk loads beside the app, not after
// the first query.
let fixtureTransport: Promise<Transport> | undefined =
  import.meta.env.VITE_API_MODE === "real" ? undefined : importFixtureTransport();

const loadTransport = async (): Promise<Transport> => {
  if (import.meta.env.VITE_API_MODE === "real") return httpTransport;
  fixtureTransport ??= importFixtureTransport();
  return fixtureTransport;
};

// A 429 without a JSON body, or with a body that lacks a positive `retryAfter`, has no wait.
const readRetryAfter = async (response: TransportResponse): Promise<number | undefined> => {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return undefined;
  }
  if (typeof body !== "object" || body === null || !("retryAfter" in body)) return undefined;
  const { retryAfter } = body;
  return typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter > 0
    ? retryAfter
    : undefined;
};

const performRequest = async (req: TransportRequest): Promise<TransportResponse> => {
  const transport = await loadTransport();
  const response = await transport(req);
  const { requestId } = response;

  if (response.status === 401)
    throw new ApiError({ status: 401, code: "sign_in_required", requestId });
  if (response.status === 403) {
    // Only the web feed subscribe answers 403, for an account without Premium Archive.
    throw new ApiError({ status: 403, code: "premium_required", requestId });
  }
  if (response.status === 429) {
    throw new ApiError({
      status: 429,
      code: "rate_limited",
      retryAfter: await readRetryAfter(response),
      requestId,
    });
  }
  if (response.status >= 400)
    throw new ApiError({ status: response.status, code: "http", requestId });

  return response;
};

const request = async (req: TransportRequest): Promise<unknown> => {
  const response = await performRequest(req);
  return response.json();
};

// Skips response.json(): writes answer 204 with no body.
const requestVoid = async (req: TransportRequest): Promise<void> => {
  await performRequest(req);
};

// The fixture BFF answers marks for this user; any other id is rejected as user_mismatch.
const MOCK_USER_ID = 1001;

const segment = (value: string): string => encodeURIComponent(value);

export const getProfile = async (): Promise<Profile> =>
  ProfileSchema.parse(await request({ method: "GET", path: "/api/profile" }));

// Ordered by the `lire.categoryOrder` preference.
export const getCategories = async (): Promise<Category[]> =>
  CategoriesSchema.parse(await request({ method: "GET", path: "/api/categories" }));

export const getFeeds = async (): Promise<Feed[]> =>
  FeedsSchema.parse(await request({ method: "GET", path: "/api/feeds" }));

// Drops the Worker's cached feed list, so the next read sees a feed NewsBlur added on its own.
export const dropFeedsCache = async (): Promise<void> => {
  await requestVoid({ method: "POST", path: "/api/feeds/refresh" });
};

export const getCounts = async (): Promise<Counts> =>
  CountsSchema.parse(await request({ method: "GET", path: "/api/counts" }));

export type EntryOrder = "newest" | "oldest";

export const getStreamEntries = async ({
  streamKey,
  count,
  unreadOnly,
  order,
  cursor,
}: {
  streamKey: StreamKey;
  count?: number;
  unreadOnly?: boolean;
  order?: EntryOrder;
  cursor?: string;
}): Promise<EntryPage> => {
  const json = await request({
    method: "GET",
    path: `/api/streams/${segment(streamKey)}/entries`,
    query: { count, unreadOnly, order, cursor },
  });
  return EntryPageSchema.parse(json);
};

export const getEntry = async (entryId: string): Promise<Entry> =>
  EntrySchema.parse(await request({ method: "GET", path: `/api/entries/${segment(entryId)}` }));

export const searchEntries = async ({
  streamKey,
  query,
  count,
  unreadOnly,
  cursor,
}: {
  streamKey: StreamKey;
  query: string;
  count?: number;
  unreadOnly?: boolean;
  cursor?: string;
}): Promise<EntryPage> => {
  const json = await request({
    method: "GET",
    path: "/api/search/entries",
    query: { streamKey, q: query, count, unreadOnly, cursor },
  });
  return EntryPageSchema.parse(json);
};

export const searchFeeds = async (query: string): Promise<FeedSearchResult[]> =>
  FeedSearchResultsSchema.parse(
    await request({ method: "GET", path: "/api/search/feeds", query: { q: query } }),
  );

export const previewFeed = async (url: string): Promise<FeedPreview> =>
  FeedPreviewSchema.parse(
    await request({ method: "GET", path: "/api/feeds/preview", query: { url } }),
  );

// An empty list is left out of the body. `userId` is the user the batch was queued for.
export const markEntries = async ({
  read = [],
  unread = [],
  keepalive,
  userId,
}: {
  read?: string[];
  unread?: string[];
  keepalive?: boolean;
  userId: number;
}): Promise<void> => {
  await requestVoid({
    method: "POST",
    path: "/api/entries/mark",
    body: {
      userId,
      ...(read.length > 0 && { read }),
      ...(unread.length > 0 && { unread }),
    },
    keepalive,
  });
};

export const createFeed = async ({
  feedUrl,
  title,
  categoryIds,
}: {
  feedUrl: string;
  title?: string;
  categoryIds: string[];
}): Promise<Feed> => {
  const json = await request({
    method: "POST",
    path: "/api/feeds",
    body: { feedUrl, title, categoryIds },
  });
  return FeedsSchema.element.parse(json);
};

export const analyzeWebFeed = async ({ url }: { url: string }): Promise<WebFeedAnalysis> =>
  WebFeedAnalysisSchema.parse(
    await request({ method: "POST", path: "/api/webfeeds/analyze", body: { url } }),
  );

export const getWebFeedStatus = async ({
  requestId,
}: {
  requestId: string;
}): Promise<WebFeedStatus> =>
  WebFeedStatusSchema.parse(
    await request({ method: "GET", path: `/api/webfeeds/analyze/${segment(requestId)}` }),
  );

// `fields` and `htmlHash` come back untouched from the analysis. Subscribing again to a followed
// page swaps its variant, and `categoryIds` and the title stay as they are unless a title is sent.
export const createWebFeed = async ({
  url,
  variantIndex,
  fields,
  htmlHash,
  title,
  categoryIds,
}: {
  url: string;
  variantIndex: number;
  fields: WebFeedVariant["fields"];
  htmlHash?: string;
  title?: string;
  categoryIds: string[];
}): Promise<Feed> => {
  const json = await request({
    method: "POST",
    path: "/api/webfeeds",
    body: { url, variantIndex, fields, htmlHash, title, categoryIds },
  });
  return FeedsSchema.element.parse(json);
};

export const reanalyzeWebFeed = async ({
  feedId,
}: {
  feedId: string;
}): Promise<WebFeedReanalysis> =>
  WebFeedReanalysisSchema.parse(
    await request({ method: "POST", path: `/api/feeds/${segment(feedId)}/reanalyze` }),
  );

export const updateFeed = async ({
  feedId,
  title,
  categoryIds,
}: {
  feedId: string;
  title?: string;
  categoryIds?: string[];
}): Promise<Feed> => {
  const json = await request({
    method: "PATCH",
    path: `/api/feeds/${segment(feedId)}`,
    body: { title, categoryIds },
  });
  return FeedsSchema.element.parse(json);
};

export const deleteFeed = async (feedId: string): Promise<void> => {
  await requestVoid({ method: "DELETE", path: `/api/feeds/${segment(feedId)}` });
};

export const createCategory = async (label: string): Promise<Category> =>
  CategoriesSchema.element.parse(
    await request({ method: "POST", path: "/api/categories", body: { label } }),
  );

export const renameCategory = async ({
  categoryId,
  label,
}: {
  categoryId: string;
  label: string;
}): Promise<Category> =>
  CategoriesSchema.element.parse(
    await request({
      method: "PATCH",
      path: `/api/categories/${segment(categoryId)}`,
      body: { label },
    }),
  );

// Without `moveTo`, a feed only in this category lands at the top level; with it, every feed in
// the category moves there first.
export const deleteCategory = async ({
  categoryId,
  moveTo,
}: {
  categoryId: string;
  moveTo?: string;
}): Promise<void> => {
  await requestVoid({
    method: "DELETE",
    path: `/api/categories/${segment(categoryId)}`,
    query: { moveTo },
  });
};

export const getPreferences = async (): Promise<Preferences> =>
  PreferencesSchema.parse(await request({ method: "GET", path: "/api/preferences" }));

// A partial record merges in; a `null` value deletes the key.
export const updatePreferences = async (patch: PreferencesUpdate): Promise<void> => {
  await requestVoid({ method: "POST", path: "/api/preferences", body: patch });
};

export const getOnboarding = async (): Promise<OnboardingState> =>
  OnboardingStateSchema.parse(await request({ method: "GET", path: "/api/onboarding" }));

export const patchOnboarding = async (patch: OnboardingPatch): Promise<OnboardingState> =>
  OnboardingStateSchema.parse(
    await request({ method: "PATCH", path: "/api/onboarding", body: patch }),
  );

export const getNewsletterAddress = async (): Promise<NewsletterAddress> =>
  NewsletterAddressSchema.parse(await request({ method: "GET", path: "/api/newsletter-address" }));

// Unknown zones answer 404 (null, as a query cannot resolve undefined): no phase, so the caller falls back to the colour scheme.
export const getSunPhase = async ({ tz }: { tz: string }): Promise<SunPhase | null> => {
  try {
    return SunPhaseSchema.parse(await request({ method: "GET", path: "/api/sun", query: { tz } }));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
};

// Mock mode answers a fixed id, since the fixture BFF has no report route.
const MOCK_REPORT_ID = "00000000";

export const sendReport = async (report: ReportRequest): Promise<ReportAnswer> => {
  if (isMockMode()) return { reportId: MOCK_REPORT_ID };
  return ReportAnswerSchema.parse(
    await request({ method: "POST", path: "/api/report", body: report }),
  );
};

export const getAuthStatus = async (): Promise<AuthStatus> => {
  if (isMockMode()) return { signedIn: true, userId: MOCK_USER_ID };
  let response: TransportResponse;
  try {
    response = await performRequest({ method: "GET", path: "/api/auth/status" });
  } catch (error) {
    if (error instanceof ApiError && error.code !== "rate_limited") return { signedIn: false };
    throw error;
  }
  if (response.status !== 200) return { signedIn: false };
  return AuthStatusSchema.parse(await response.json());
};
