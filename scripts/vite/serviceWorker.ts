import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { build, type Plugin, type ResolvedConfig } from "vite";

const MAX_SIZE = 2 * 1024 * 1024;
const EXTENSIONS = /\.(js|css|html|svg|png|webp|ico|woff2)$/;

export function serviceWorker(): Plugin {
  let config: ResolvedConfig;

  return {
    name: "lire-service-worker",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "client",
    configResolved(resolved) {
      config = resolved;
    },
    async closeBundle() {
      const outDir = path.resolve(config.root, config.build.outDir);
      const files = await readdir(outDir, { recursive: true, withFileTypes: true });
      const entries = [];
      for (const file of files) {
        if (!file.isFile()) continue;
        const absolute = path.join(file.parentPath, file.name);
        const url = path.relative(outDir, absolute).split(path.sep).join("/");
        if (url === "sw.js" || (!EXTENSIONS.test(url) && url !== "manifest.webmanifest")) continue;
        const content = await readFile(absolute);
        if (content.length > MAX_SIZE) {
          config.logger.warn(`${url} is over 2 MiB and will not be precached`);
          continue;
        }
        entries.push({
          url,
          revision: /^assets\/.*-[\w-]{8}\.[^.]+$/.test(url)
            ? null
            : createHash("md5").update(content).digest("hex"),
        });
      }
      await build({
        configFile: false,
        root: config.root,
        base: config.base,
        mode: config.mode,
        envDir: config.envDir,
        resolve: config.resolve,
        publicDir: false,
        define: {
          ...config.define,
          "self.__WB_MANIFEST": JSON.stringify(entries),
          "process.env.NODE_ENV": JSON.stringify("production"),
        },
        build: {
          outDir,
          emptyOutDir: false,
          minify: config.build.minify,
          target: config.build.target,
          lib: {
            entry: path.resolve(config.root, "src/client/sw.ts"),
            formats: ["iife"],
            name: "sw",
            fileName: () => "sw.js",
          },
        },
      });
    },
  };
}
