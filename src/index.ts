import { handleRequest } from "./handler";

export default {
  async fetch(request, env): Promise<Response> {
    if (!new URL(request.url).pathname.startsWith("/api/")) {
      // run_worker_first 外のパスは通常ここに来ないが、念のため静的アセットへ渡す
      return env.ASSETS.fetch(request);
    }
    return handleRequest(request, {
      assets: env.ASSETS,
      apiKey: env.TYPESAFE_API_KEY,
      fetch: (input, init) => fetch(input, init),
      rateLimiter: env.AIZUCHI_RATE_LIMITER,
    });
  },
} satisfies ExportedHandler<Env>;
