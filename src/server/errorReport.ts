import Appsignal from "@appsignal/javascript";
import type { Env } from "./env";

const ignore = () => {};

export const reportUnexpectedError = ({
  env,
  ctx,
  errorName,
}: {
  env: Pick<Env, "APPSIGNAL_FRONTEND_API_KEY">;
  ctx: Pick<ExecutionContext, "waitUntil">;
  errorName: string | undefined;
}): void => {
  const key = env.APPSIGNAL_FRONTEND_API_KEY;
  if (!key) return;
  try {
    const error = new Error("unexpected_worker_error");
    if (errorName) error.name = errorName;
    const appsignal = new Appsignal({ key });
    ctx.waitUntil(Promise.resolve(appsignal.sendError(error)).then(ignore, ignore));
  } catch {
    // An SDK throw must not replace the original error the caller rethrows.
  }
};
