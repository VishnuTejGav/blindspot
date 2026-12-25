export interface ExampleQuestion {
  slug: string;
  question: string;
  discipline: string;
  shortLabel: string;
  hasSavedDemo: boolean;
}

export const EXAMPLE_QUESTIONS: ExampleQuestion[] = [
  {
    slug: "sleep-academic",
    question: "How does sleep deprivation affect academic performance?",
    discipline: "Education & Neuroscience",
    shortLabel: "Sleep deprivation & grades",
    hasSavedDemo: true,
  },
  {
    slug: "social-media-mental-health",
    question: "How does social media affect student mental health?",
    discipline: "Psychology & Public Health",
    shortLabel: "Social media & mental health",
    hasSavedDemo: true,
  },
  {
    slug: "ml-bearing-failures",
    question: "Can machine learning predict industrial bearing failures?",
    discipline: "Engineering & AI",
    shortLabel: "ML & bearing failures",
    hasSavedDemo: true,
  },
  {
    slug: "creatine-cognition",
    question: "Does creatine supplementation improve cognitive performance?",
    discipline: "Nutrition & Cognition",
    shortLabel: "Creatine & cognition",
    hasSavedDemo: false,
  },
  {
    slug: "remote-learning-engagement",
    question: "How does remote learning affect student engagement?",
    discipline: "Higher Education",
    shortLabel: "Remote learning & engagement",
    hasSavedDemo: false,
  },
];
