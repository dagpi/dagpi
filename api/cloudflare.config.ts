import { defineConfig, exports } from "cf/config";
import limits from "../content/limits.json" with { type: "json" };

// Your own address, for example "img.example.com". Its domain has to be in your Cloudflare account.
// While this is empty, your copy answers on an address that ends in workers.dev.
const HOST = "";
// The pictures of the guessing games: /data/flag, /data/wtp, /data/captcha and /data/typeracer.
const PICTURES = "cdn.dagpi.xyz";
// The only website whose pages may read an untouched picture through this server, see original() in routes.js.
const SITE = "https://dagpi.xyz";

const minute = (namespace: string, limit: number) => ({ type: "rate-limit" as const, namespace, simple: { limit, period: 60 as const } });

// `--mode open` is the public service at api.dagpi.xyz. Everything else is a copy with a name of its own.
export default defineConfig(({ mode }) => {
  const open = mode === "open";
  const host = open ? "api.dagpi.xyz" : HOST;
  return {
    worker: {
      name: open ? "dagpi-api" : "my-dagpi",
      entrypoint: "./worker.js",
      compatibilityDate: "2026-12-01",
      compatibilityFlags: ["nodejs_compat"],
      workersDev: !host,
      domains: host ? [host] : [],
      triggers: [{ type: "scheduled" as const, schedule: "7 * * * *" }],
      // Invocation logs would store the address of every request, which the privacy page rules out.
      observability: { enabled: true, redactQueryString: true, logs: { enabled: true, invocationLogs: false } },
      assets: { htmlHandling: "none", notFoundHandling: "none" },
      // The free plan knows only this kind of storage. Nothing is stored in it.
      exports: { Studio: exports.durableObject({ storage: "sqlite" }) },
      env: {
        ASSETS: { type: "assets" as const },
        // Counts requests for /stats. Drawing works without it.
        DB: { type: "d1" as const, name: open ? "dagpi" : "my-dagpi" },
        LIMIT: minute("36001", limits.rate),
        LIMIT_PROXY: minute("36002", limits.proxyRate),
        SITE: { type: "text" as const, value: SITE },
        CDN: { type: "text" as const, value: PICTURES },
      },
    },
  };
});
