# Blindspot architecture

```mermaid
flowchart LR
    Home[Blindspot browser] --> Analyze["/api/analyze"]
    Home --> Archive["/api/demos"]
    Analyze --> Planner[Question planner or literal expressions]
    Planner -->|question opt-in| Gemini[Gemini]
    Planner --> Cache[Bounded in-memory cache]
    Home -->|expressions and limits| Audit["/api/audit"]
    Audit --> Cache
    Cache --> OpenAlex[OpenAlex Works]
    Archive --> Capture[Metadata from stored snapshots]
    Capture --> Compare[Browser comparisons]
    Analyze --> Compare
    Audit --> Compare
    IDs[Known-paper IDs] --> Compare
    Compare --> Map[Evidence Map and list]
    Compare --> History[Audit history and JSON]
```

The initial analysis retains provider ranks before the merge. Map counts use merged publications. Follow-up lists use distinct OpenAlex work IDs. The browser checks user-supplied IDs and aliases against both lists. Neither analysis nor follow-up requests include the identifier field.

The existing **Test term** and recommended-query controls still use the validated /api/query route. Search repair uses a smaller route that only accepts two expressions or one expression with two depths. Both lists keep filters and provider fixed. A failed page prevents publication of that pair. The output exposes IDs, DOIs, titles, ranks, capture time and cache status. It omits abstracts. Undo closes the active result from the panel and records the action. The original comparison remains available throughout.

The archived replay reads original and edited ranks from the saved demo and compares them in reverse. Live providers and the model are unnecessary for this path. Separate evidence for the initial analysis and the correction is retained in JSON.

[Methodology](METHODOLOGY.md) · [Deployment](DEPLOYMENT.md)