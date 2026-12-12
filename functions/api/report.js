import { buildAnalyticsReport } from "../../src/core/analytics.mjs";

export async function onRequestGet(context) {
  try {
    const report = await buildAnalyticsReport(context.env || {});
    return new Response(JSON.stringify(report), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 400,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }
}
