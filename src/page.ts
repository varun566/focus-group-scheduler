import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";

const FILES = [
  ["/", "index.html", "text/html"],
  ["/page.js", "page.js", "text/javascript"],
  ["/style.css", "style.css", "text/css"],
] as const;

/** Serves the calendar page. Three fixed files, so no request can name another path. */
export function servePage(app: FastifyInstance) {
  for (const [url, file, type] of FILES) {
    // public/ is next to both src/ and dist/.
    const content = readFileSync(join(__dirname, "../public", file));
    app.get(url, (_req, reply) =>
      reply
        .type(`${type}; charset=utf-8`)
        .header("cache-control", "no-cache")
        .header("content-security-policy", "default-src 'self'; img-src data:")
        .send(content),
    );
  }
}
