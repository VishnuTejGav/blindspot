import { BlindspotApp } from "@/components/BlindspotApp";
import { getAvailableDemosSummary } from "@/lib/demos";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const demos = getAvailableDemosSummary();
  return <BlindspotApp demos={demos} demoOnly={process.env.BLINDSPOT_DEMO_ONLY === "1"}/>;
}
