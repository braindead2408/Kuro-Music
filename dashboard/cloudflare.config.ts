import { bindings, defineConfig, defineWorker } from "cf/config";

const kvId = process.env.CF_KURO_KV_ID?.trim();

export default defineConfig({
  worker: defineWorker({
    name: "kuro-music-dashboard",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-12-13",
    compatibilityFlags: ["nodejs_compat"],
    workersDev: true,
    observability: {
      enabled: true,
      headSamplingRate: 1,
      logs: {
        enabled: true,
        invocationLogs: true,
        headSamplingRate: 1,
      },
      traces: {
        enabled: true,
        headSamplingRate: 0.1,
      },
    },
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ASSETS: bindings.assets(),
      KURO_KV: bindings.kv(kvId ? { id: kvId } : undefined),
    },
  }),
});
