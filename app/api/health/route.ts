import { SOFTWARE_VERSION } from "@/lib/types";

export const runtime = "nodejs";

export async function GET() {
  const aiProvider = (process.env.BLINDSPOT_AI_PROVIDER ?? "deterministic").toLowerCase();
  return Response.json({
    status: "ok",
    version: SOFTWARE_VERSION,
    demoOnly: process.env.BLINDSPOT_DEMO_ONLY === "1",
    academicProvider: "openalex",
    openAlexKeyConfigured: Boolean(process.env.OPENALEX_API_KEY?.trim()),
    aiProviderConfigured: aiProvider,
    geminiKeyConfigured: aiProvider === "gemini" && Boolean(process.env.GEMINI_API_KEY?.trim()),
  });
}
