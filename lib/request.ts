// Local backstop only. Distributed quotas must be enforced at the deployment edge.
let starts: number[] = [];

export function checkLocalRateLimit(): Response | null {
  const now = Date.now();
  starts = starts.filter(t => now - t < 60000);
  if (starts.length >= 12)
    return Response.json({error:"Server busy. Retry in one minute."}, {status:429, headers:{"Retry-After":"60"}});
  starts.push(now);
  return null;
}

export async function readRequest(req: Request, limit: number) {
  if (process.env.BLINDSPOT_DEMO_ONLY === "1")
    return Response.json({error:"Live search is paused. Try the saved stress test."}, {status:503});
  if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json" || !req.body)
    return Response.json({error:"Expected JSON."}, {status:415});
  const limited = checkLocalRateLimit();
  if (limited) return limited;
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let raw = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      limit -= part.value.byteLength;
      if (limit < 0) {
        await reader.cancel();
        return Response.json({error:"Request too large."}, {status:413});
      }
      raw += decoder.decode(part.value, {stream:true});
    }
    return {data: JSON.parse(raw + decoder.decode()) as unknown};
  } catch {
    return Response.json({error:"Invalid JSON."}, {status:400});
  }
}
