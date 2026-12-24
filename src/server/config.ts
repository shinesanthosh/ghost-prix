import "server-only";

import os from "node:os";
import path from "node:path";

/** Server-side settings from the environment (.env.local). See .env.example. */

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set. Copy .env.example to .env.local and fill it in.`);
  return value.replace(/\/+$/, "");
}

// read on use, so a missing value fails the request that needs it, not the build
export const config = {
  get openf1Url() {
    return required("OPENF1_URL");
  },
  get multiviewerUrl() {
    return required("MULTIVIEWER_URL");
  },
  /**
   * Where fetched responses are cached; must be writable. On Vercel only /tmp
   * is, and it only lasts as long as the function instance.
   */
  get cacheDir() {
    const dir = process.env.CACHE_DIR?.trim();
    if (dir) return dir;
    return process.env.VERCEL ? path.join(os.tmpdir(), "ghost-prix") : path.join(process.cwd(), ".cache", "http");
  },
};
