# Run Blindspot

Start with this repository. This release was verified with Node.js 24 and supports Node.js 22.

```powershell
npm.cmd ci
npm.cmd run build
$env:BLINDSPOT_DEMO_ONLY = "1"
npm.cmd start
```

Open localhost:3000 and choose **Try the saved stress test**. Capture the new result and undo it. Download the JSON. Open /validation. /api/health reports demo-only state and configuration flags.

## Judge preview

An authorized Next.js host can use the existing vercel.json or an equivalent Node server. Set BLINDSPOT_DEMO_ONLY=1 in the server environment. Leave provider secrets out of the preview. The demo, original search replay, correction replay, map, publication links and exports remain available. All three live POST routes return 503 before consuming provider quota. The application presents the saved workflow after a live request fails.

## Controlled live preview

Enable live search in a private, quota-limited environment. Use optional server-side free-tier credentials in ignored .env.local or host secrets. OpenAlex requests use a 7.5-second default timeout, zero retry by default, and a bounded per-process cache. Analyze runs one baseline and up to eight edits, at most two concurrently. Follow-up runs at most two requests. The shared request reader limits starts to 12 per minute per server module instance and applies byte limits. Multi-instance hosting needs host-level request and concurrency limits and provider quotas. Avoid logging questions, provider URLs with secrets and report bodies.

Before enabling public live traffic, review the host plan and terms, enforce rate controls across instances, and review published previews for third-party material. Saved demos and follow-up pages omit abstracts. The live analysis and downloads can contain third-party abstract text. Use the public metadata-only fixtures and review rights before redistributing any text returned by live providers.

Verify /api/health, the demo route, the correction replay and the quota fallback from an unauthenticated browser after any authorized deployment.