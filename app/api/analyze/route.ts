import { readRequest } from "@/lib/request";
import { z } from "zod";
import { runResearchAnalysis } from "@/lib/analysis/pipeline";
import type { PipelineStageEvent } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const AnalyzeRequestSchema = z.object({
  allowAI: z.boolean().default(false),
  strategies: z.array(z.string().trim().min(2).max(500)).min(1).max(6).optional(),
  question: z.string().trim().min(4, "Please enter a research question (at least 4 characters).").max(500),
  resultsPerQuery: z.number().int().min(10).max(40).optional(),
  maxVariations: z.number().int().min(3).max(8).optional(),
  yearFrom: z.number().int().min(1900).max(2027).optional(),
  yearTo: z.number().int().min(1900).max(2027).optional(),
});

export async function POST(req: Request) {
  const input = await readRequest(req, 4096);
  if (input instanceof Response) return input;
  const body = input.data;
  const parsed = AnalyzeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request parameters." },
      { status: 400 }
    );
  }

  const { question, resultsPerQuery, maxVariations, yearFrom, yearTo } = parsed.data;
  if ((yearFrom && yearTo && yearFrom > yearTo) || !/[\p{L}\p{N}]/u.test(question))
    return Response.json({error:"Check the date range and search terms."}, {status:400});
  const {strategies, allowAI} = parsed.data;
  if (strategies && new Set([question,...strategies]).size !== strategies.length + 1)
    return Response.json({error:"Use distinct OpenAlex queries."},{status:400});
  const accept = req.headers.get("accept") ?? "";
  const wantsStream = accept.includes("text/event-stream");

  if (!wantsStream) {
    try {
      const result = await runResearchAnalysis({
        question,
        resultsPerQuery,
        maxVariations,
        yearFrom,
        yearTo,
        strategies, allowAI, signal: req.signal,
      });
      return Response.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Analysis failed unexpectedly.";
      return Response.json({ error: message }, { status: 500 });
    }
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const sendEvent = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          // Stream closed by client
        }
      };

      try {
        const result = await runResearchAnalysis({
          question,
          resultsPerQuery,
          maxVariations,
          yearFrom,
          yearTo,
          strategies, allowAI, signal: req.signal,
          onStage: (stageEvent: PipelineStageEvent) => {
            sendEvent("stage", stageEvent);
          },
        });
        sendEvent("result", result);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Analysis failed unexpectedly.";
        sendEvent("error", { message });
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
