import openNextWorker from "../.open-next/worker.js";

/**
 * Custom Cloudflare Worker entrypoint that wraps OpenNext's Next.js handler
 * and adds support for Cloudflare Cron Triggers (0 12 * * * -> /api/cron/check-renewals).
 */
const customWorker = {
  async fetch(request, env, ctx) {
    return openNextWorker.fetch(request, env, ctx);
  },

  async scheduled(_controller, env, ctx) {
    const headers = new Headers();
    if (env && env.CRON_SECRET) {
      headers.set("Authorization", `Bearer ${env.CRON_SECRET}`);
    }

    const cronRequest = new Request("https://internal/api/cron/check-renewals", {
      method: "GET",
      headers,
    });

    ctx.waitUntil(
      openNextWorker.fetch(cronRequest, env, ctx).then(async (res) => {
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          console.error(
            `[cron/check-renewals] HTTP ${res.status}: ${text.slice(0, 300)}`
          );
        }
      })
    );
  },
};

export default customWorker;
