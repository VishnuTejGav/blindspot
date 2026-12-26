/**
 * Real, CC0 OpenAlex catalog metadata sample bibliography (BibTeX + title-only demonstration)
 * derived strictly from the saved sleep-academic snapshot — ZERO third-party abstracts included.
 */

export const SAMPLE_BIBTEX_SLEEP = `@article{nava2019sleep,
  title = {Sleep Deprivation and its Effect on Academic Performance},
  author = {Bernadette Siren M. Nava and Daniel O. Ragca and Kennedick D.C. Umali},
  year = {2019},
  journal = {Ascendens Asia Journal of Multidisciplinary Research Abstracts},
  note = {https://openalex.org/W7215483092}
}

@article{suardiazmuro2023sleep,
  title = {Sleep quality and sleep deprivation: relationship with academic performance in university students during examination period},
  author = {Maria Suardiaz-Muro and Manuel Ortega-Moreno and Miguel Morante-Ruiz and Manuel Monroy},
  year = {2023},
  journal = {Sleep and Biological Rhythms},
  doi = {10.1007/s41105-023-00457-1}
}

@article{muratbaev2026sleep,
  title = {Sleep Deprivation and Academic Performance},
  author = {Abduraxman Muratbaev and Umida Yo'lchiyeva},
  year = {2026},
  journal = {Zenodo},
  doi = {10.5281/zenodo.20265134}
}

@article{pramesti2025stress,
  title = {How sleep deprivation and academic stress shape statistical achievement: Evidence of academic resilience in undergraduate learners},
  author = {Getut Pramesti and Rifki Arifur Rohman and Sanggita Nariswari Cahyarani},
  year = {2025},
  journal = {Jurnal Elemen},
  doi = {10.29408/jel.v11i4.32075}
}

@article{aniruddhan2026adolescent,
  title = {Adolescent Sleep Deprivation Effects on Cognitive Performance and Academic Achievement Levels},
  author = {Aryama Aniruddhan V.J and Sugasri Sureshkumar and Sathya Narayanan M and Thephilah Cathrine R},
  year = {2026},
  journal = {Adolescencia e Saude},
  doi = {10.67440/ahj.v21i3s.1024}
}

@article{kongsomboon2010medical,
  title = {Academic Achievement Correlated to Stress, Depression, and Sleep Deprivation in Medical Students},
  author = {Kittipong Kongsomboon},
  year = {2010},
  journal = {Srinagarind Medical Journal},
  note = {https://openalex.org/W111735387}
}`;

export const SAMPLE_AMBIGUOUS_TITLES_SLEEP = `Sleep Deprivation and Academic Performance
Effects of Sleep Deprivation on College Students
10.29408/jel.v11i4.32075
10.29408/jel.v11i4.32075`;

export interface ResolvedCandidate {
  workId: string;
  doi: string | null;
  title: string;
  year: number | null;
  authors: string[];
  venue: string | null;
  concepts: string[];
  titleSimilarity: number;
  matchReason: string;
}

export interface ResolvedReferenceItem {
  localId: string;
  inputDoi: string | null;
  inputOpenAlexId: string | null;
  inputTitle: string | null;
  inputYear: number | null;
  sourceFormat: string;
  status: "matched" | "ambiguous" | "unmatched" | "duplicate";
  selectedWorkId: string | null;
  matchMethod: "exact_doi" | "exact_openalex_id" | "exact_title_year" | "user_confirmed" | "none";
  selected: ResolvedCandidate | null;
  candidates: ResolvedCandidate[];
  duplicateOfLocalId?: string;
  note: string;
}
