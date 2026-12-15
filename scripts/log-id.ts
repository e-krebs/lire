import { logIdOf } from "../src/server/logId.ts";

const secret = process.env.LOG_ID_SECRET;
const args = process.argv.slice(2);

if (!secret) {
  console.error("Missing env var: LOG_ID_SECRET");
  process.exit(1);
}

if (args.length === 1 && /^\d+$/.test(args[0] ?? "")) {
  console.log(await logIdOf({ userId: args[0] ?? "", secret }));
} else if (
  args.length === 4 &&
  args[0] === "--find" &&
  /^[0-9a-f]{16}$/.test(args[1] ?? "") &&
  args[2] === "--max" &&
  /^[1-9]\d*$/.test(args[3] ?? "") &&
  Number.isSafeInteger(Number(args[3]))
) {
  const max = Number(args[3]);
  for (let userId = 1; userId <= max; userId++) {
    if ((await logIdOf({ userId, secret })) === args[1]) {
      console.log(userId);
      process.exit(0);
    }
  }
  process.exit(1);
} else {
  console.error("Usage: log-id <userId> | log-id --find <logId> --max <n>");
  process.exit(1);
}
