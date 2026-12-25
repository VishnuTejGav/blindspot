# Search audit landscape

Public sources reviewed Dec 24, 2026 MST. Feature and workflow comparison only. No head-to-head commercial trial or proof of first invention.

|Prior work|Existing capability|Implication|
|---|---|---|
|[SearchRefiner](https://github.com/ielab/searchrefiner) and [Scells et al.](https://ielab.io/publications/pdfs/scells2018generating.pdf)|Interactive systematic query understanding and Boolean transformations|Query visualization and refinement are established.|
|[Lagisz et al.](https://www.cambridge.org/core/journals/research-synthesis-methods/article/practical-guide-to-evaluating-sensitivity-of-literature-search-strings-for-systematic-reviews-using-relative-recall/BC6A8387DAB7539D7F96EBD5965ECC32), [searchAnalyzeR](https://cran.r-project.org/web/packages/searchAnalyzeR/searchAnalyzeR.pdf) and [Hausner et al.](https://pubmed.ncbi.nlm.nih.gov/25464826/)|Relative recall against known records, strategy testing and validation|Known-item checks and held-out validation have prior art. Separate development seeds from validation labels.|
|[Yale MeSH Analyzer](https://library.medicine.yale.edu/news/yale-mesh-analyzer/), [PubReMiner evaluation](https://pubmed.ncbi.nlm.nih.gov/41716537/) and [PubMed Advanced](https://pubmed.ncbi.nlm.nih.gov/advanced/)|Compare known records' indexing, mine terms, build fielded searches and inspect history|OpenAlex lacks equivalent PubMed field semantics. Avoid translating MeSH by improvisation.|
|[PRESS](https://pubmed.ncbi.nlm.nih.gov/27005575/) and [Polyglot](https://help.sr-accelerator.com/docs/tools/polyglot/)|Structured peer review of terms, logic, headings, limits and syntax, plus database translation|Refer high-stakes work to a search specialist. Record the exact executed expression.|
|[Undermind](https://www.undermind.ai/whitepaper.pdf) and [Elicit](https://support.elicit.com/en/articles/14759154-systematic-reviews-in-elicit)|AI-assisted discovery and review workflows, with their own methods and evaluation|Avoid another generalized review assistant. Provider claims do not measure this use case.|

The narrow product hypothesis is an instructor demonstrating one change in a class. A student starts from a known DOI, sees the exact rank before and after, inspects other affected papers on the same map and downloads a reproducible record. A second deployment hypothesis is a librarian teaching Boolean grouping. The value of this packaging over a spreadsheet remains untested. Measure task accuracy and completion time before making commercial claims.
