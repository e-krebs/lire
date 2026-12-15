import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { PAGES_PROJECTS } from "./deploy-targets.ts";

const ENDPOINT = "https://appsignal.com/api/sourcemaps";
const ORIGIN = `https://${PAGES_PROJECTS.find((p) => p.name === "lire")?.domain}`;

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const p = join(dir, entry.name);
    return entry.isDirectory() ? walk(p) : [p];
  });

const uploadSourcemaps = async ({
  dist,
  revision,
  key,
}: {
  dist: string;
  revision: string;
  key: string | undefined;
}) => {
  const maps = existsSync(dist) ? walk(dist).filter((file) => file.endsWith(".map")) : [];
  try {
    if (!key) {
      console.log("sourcemap upload skipped: APPSIGNAL_PUSH_KEY not set");
      return;
    }
    for (const map of maps) {
      const body = new FormData();
      body.append("push_api_key", key);
      body.append("name[]", `${ORIGIN}/assets/${basename(map, ".map")}`);
      body.append("revision", revision);
      body.append("file", new Blob([readFileSync(map)]), basename(map));
      let res: Response;
      try {
        res = await fetch(ENDPOINT, { method: "POST", body });
      } catch (error) {
        console.warn(`sourcemap upload failed for ${basename(map)}: ${String(error)}`);
        continue;
      }
      if (res.status !== 201) {
        console.warn(`sourcemap upload failed for ${basename(map)}: HTTP ${res.status}`);
      }
    }
    console.log(`sourcemap upload: ${maps.length} file(s) for revision ${revision}`);
  } finally {
    for (const map of maps) rmSync(map);
  }
};

const { values } = parseArgs({
  options: { dist: { type: "string" }, revision: { type: "string" } },
});

await uploadSourcemaps({
  dist: values.dist ?? "dist",
  revision: values.revision ?? "",
  key: process.env.APPSIGNAL_PUSH_KEY,
});
