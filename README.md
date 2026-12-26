# Blindspot

**Stress-test your research before trusting your search.**

Blindspot helps students and researchers inspect how one change to an academic search affects the papers they see. Compare ranked OpenAlex results, track known references, test a correction, and export a record another researcher can inspect.

![Blindspot correction replay showing one known paper recovered and one displaced](docs/images/03-correction-replay.png)

[Evidence Map](docs/images/01-evidence-map.png) · [Known-paper stress test](docs/images/02-known-paper-stress-test.png) · [Validation dashboard](docs/images/04-validation-dashboard.png) · [Homepage](docs/images/05-homepage.png)

## Why build it?

Replacing “academic performance” with “academic achievement” can produce two equally plausible first pages. In Blindspot’s saved sleep example, eight of twenty papers appear in both lists. Of the three tracked examples, one leaves the top twenty, one moves from rank 2 to 12 and one enters at rank 4. The difference gives students a concrete reason to inspect the wording and results together.

- **Discover.** Start with a research question or compare literal OpenAlex search strategies. Opt into Gemini for candidate terminology and research perspectives.
- **Import references.** Choose **Import references** and **Load real BibTeX demo** to check six references against the saved example. Try **Test ambiguous titles** to inspect ambiguous matches. Use BibTeX or RIS files exported from Zotero, plain titles or DOIs. Review selections before transferring the matches to the map.
- **Diagnose.** Use the Evidence Map or list to compare result sets. Add known papers by DOI or OpenAlex work ID and inspect their ranks and provenance.
- **Correct.** Test revised wording at the same depth and filters, or check deeper results. In the saved example, replaying the original wording recovers one tracked paper and displaces another.
- **Verify.** Export an audit JSON with executed queries, ranks, limits, timestamps and correction history. The app also supports CSV, BibTeX and print outputs.

## Quick start with the saved demonstration

Use Node.js 22 or 24 with npm. Installation requires access to the npm registry. The saved demo requires no OpenAlex or Gemini credentials.

```sh
npm ci
npm run build
```

Start the production server in demo-only mode.

```powershell
$env:BLINDSPOT_DEMO_ONLY = "1"
npm.cmd start
```

On Bash or another POSIX shell, use `BLINDSPOT_DEMO_ONLY=1 npm start`. Open [localhost:3000](http://localhost:3000), choose **Explore a demonstration**, then **Compare on map** or **Replay correction**. Use **Undo test view** and **Download audit JSON** to inspect the audit trail. The server loads the shipped OpenAlex snapshots locally and disables live search routes in this mode.

For development, run `npm run dev`. For live search setup, use the environment template and server-side configuration. Literal strategy mode sends the expression to OpenAlex. Gemini, when configured and selected, receives the research question and extracted concepts. The separate known-paper identifier field is checked in the browser. [Deployment and configuration](DEPLOYMENT.md)

## Technology and architecture

Next.js and TypeScript validate requests and stream results. OpenAlex supplies publication metadata. Optional Gemini suggestions provide hypotheses to test. D3 renders the map alongside a ranked list. Zod validates incoming data, Vitest covers unit and integration behavior, and Playwright checks the browser workflow.

```mermaid
flowchart LR
    UI["Research question or literal strategies"] --> API["Next.js search and follow-up routes"]
    API --> OA["OpenAlex ranked results"]
    API -->|optional question mode| G["Gemini perspectives"]
    G --> API
    OA --> Compare["Browser comparison"]
    Cache["Saved metadata snapshots"] --> Compare
    IDs["Known-paper IDs"] --> Compare
    Compare --> Map["Evidence Map and ranked list"]
    Compare --> Report["JSON audit and correction history"]
```

[Architecture details](ARCHITECTURE.md) · [Search methodology](METHODOLOGY.md) · [AI usage and development disclosure](AI_DISCLOSURE.md)

## Evidence and limits

| Evaluation | Observed result |
| --- | --- |
| Round 2 across 34 medical systematic reviews | 983 resolved review–work pairs covering 977 distinct works. Blindspot’s multi-query method matched 31 pairs. Deterministic expansion and single-query AI each matched 37. |
| Separate 12-review stress test | A known paper leaving the results flagged 6 of 21 edits with fewer withheld matches and 13 of 75 other edits. |
| Release verification | The verification commands below cover the saved walkthrough, bibliography and correction flows. |

These evaluations shifted the design toward auditability. The counts describe ranked windows and defined reference sets. Broader recall, diagnosis accuracy and usability remain open questions. The app labels Gemini’s suggestions as hypotheses and records the actual searches and ranks separately.

[Validation dashboard in the running app](http://localhost:3000/validation) · [Round 2 audit](ROUND_2_INDEPENDENT_AUDIT.md) · [Stress-test protocol](SEARCH_STRESS_TEST_PROTOCOL.md) · [Stress-test results](SEARCH_STRESS_TEST_RESULTS.md)

## Verification

```sh
npm run typecheck
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

The Chromium suite can start the production server after the build. The two scientific replay scripts require Python 3.10+ and use files shipped with the repository.

```sh
python -B scripts/independent.py
python -B scripts/stress-score.py
```

## Release, data and licensing

This public source snapshot comes from Blindspot’s audited ForgeHacks checkpoint `a50da01`. Saved demonstrations contain bibliographic metadata and ranks. OpenAlex catalog metadata is released under CC0. The ielab systematic review seed collection is distributed with its original MIT notice. Third-party dependencies retain their own licenses. [Attributions](ATTRIBUTIONS.md) · [ielab dataset license](benchmark/external/LICENSE) · [OpenAlex data terms](https://help.openalex.org/access/pricing/)

The project owner has made the Blindspot source public for ForgeHacks review without applying a software license to the original application code. The data and dependency notices cover their respective materials.
