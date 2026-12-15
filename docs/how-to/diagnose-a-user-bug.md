# Diagnose a user bug

This guide covers server logs. Browser instrumentation is a separate follow-up.

1. Get the report id from the user and search for it in AppSignal. Find the `user_report` line.
2. Use its `requestId`, `clientRequestId` and, when present, `logId` to search for related lines.
   The report note is free text, so handle it as personal data. OAuth callback lines have no log id.
3. If you need to identify the NewsBlur account, obtain the deployment's `LOG_ID_SECRET` securely
   and search the expected numeric id range. Do not put the secret in an argument or commit it.

   ```sh
   LOG_ID_SECRET='<secret>' yarn log-id --find <logId> --max <highest-user-id>
   ```

   The command prints the matching user id, or nothing and exits 1 if no id matches. To calculate a
   log id for a known user, run `LOG_ID_SECRET='<secret>' yarn log-id <userId>`.

AppSignal sending requires the log source key, and log ids require the HMAC secret. Logs
may be absent if the service rejects the body or delivery fails. See
[deployment](deploy.md#appsignal) and [ADR 0014](../adr/0014-appsignal-instrumentation.md).
