import fs from "fs";
import path from "path";
import { runResearchAnalysis } from "../lib/analysis/pipeline";
import { EXAMPLE_QUESTIONS } from "../lib/examples";

async function main() {
  const outDir = path.join(process.cwd(), "fixtures", "demos");
  fs.mkdirSync(outDir, { recursive: true });

  const demoTargets = EXAMPLE_QUESTIONS.filter((e) => e.hasSavedDemo);
  for (const target of demoTargets) {
    console.log(`\nFetching real OpenAlex snapshot for: ${target.slug} ("${target.question}")...`);
    const result = await runResearchAnalysis({
      question: target.question,
      resultsPerQuery: 20,
      maxVariations: 6,
      skipCache: false,
      onStage: (ev) => {
        if (ev.status === "done" || ev.status === "error") {
          console.log(`  [${ev.stage}] ${ev.message}`);
        }
      },
    });

    const tagged = {
      ...result,
      isSavedDemo: true,
      demoSlug: target.slug,
      demoLabel: `Saved real OpenAlex snapshot · ${target.discipline}`,
    };

    const outPath = path.join(outDir, `${target.slug}.json`);
    fs.writeFileSync(outPath, JSON.stringify(tagged, null, 2), "utf8");
    console.log(
      `  SAVED ${outPath} | baseline=${tagged.comparison.baselineCount}, totalDistinct=${tagged.comparison.totalObservedDistinct}, additional=${tagged.comparison.additionalDistinctCount}, relevantAdditional=${tagged.comparison.additionalPotentiallyRelevantCount}`
    );

    if (tagged.warnings.partialFailures.length > 0) {
      console.warn("  WARNINGS:", tagged.warnings.partialFailures);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
