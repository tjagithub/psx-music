import {createHash} from "node:crypto";
import {readdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import type {Plugin} from "vite";

/** Writes dist/sw.js, which keeps every built file for offline use. */
export function offline(): Plugin {
  let root = "";
  let out = "";
  return {
    name: "offline",
    apply: "build",
    configResolved(c) {
      // worker builds resolve a config of their own
      if (c.isWorker) return;
      ({root} = c);
      out = join(root, c.build.outDir);
    },
    closeBundle() {
      const files = readdirSync(out, {recursive: true, withFileTypes: true})
        .filter((f) => f.isFile())
        .map((f) =>
          join(f.parentPath, f.name)
            .slice(out.length + 1)
            .replaceAll("\\", "/"),
        )
        // your own lookup tables, which the published site doesn't have
        .filter((f) => f !== "sw.js" && !f.endsWith(".local.json"))
        .sort();
      const template = readFileSync(join(root, "scripts/pwa/sw.js"), "utf8");
      const hash = createHash("sha256").update(template);
      for (const f of files) hash.update(f).update(readFileSync(join(out, f)));
      const sw = template
        .replace("__VERSION__", hash.digest("hex").slice(0, 12))
        .replace('["__FILES__"]', () => JSON.stringify(files));
      writeFileSync(join(out, "sw.js"), sw);
    },
  };
}
