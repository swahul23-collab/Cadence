export type NavView = "partners" | "studio" | "shadowing" | "progress";

export type CoachMode = "grammar-first" | "gentle" | "natural";

export type FeedbackLanguage = "english" | "hinglish";

export type GrammarCategory =
  | "Tense"
  | "Articles"
  | "Prepositions"
  | "Agreement"
  | "Word Order"
  | "Plurals"
  | "Conditionals"
  | "Pronouns"
  | "Other";

export interface Scenario {
  id: string;
  title: string;
  brief: string;
  level: "Intermediate (B1–B2)" | "Upper-Int (B2)" | "Advanced (C1)";
  focusTag: string;
  openingLine: string;
  suggestedPrompts: string[];
}

export interface Partner {
  id: string;
  name: string;
  role: string;
  location: string;
  accent: "Indian Neutral" | "Urban Indian" | "Global English" | "British RP";
  voiceName: string;
  image: string;
  bio: string;
  pace: string;
  scenarios: Scenario[];
}

export interface WordFeedback {
  word: string;
  status: "strong" | "check" | "focus";
  ipa: string;
  tip: string;
}

export interface GrammarIssue {
  original: string;
  corrected: string;
  category: GrammarCategory;
  rule: string;
  explanation: string;
}

export interface PhonemeFocusItem {
  symbol: string;
  exampleWord: string;
  guidance: string;
}

export interface SpeechFeedback {
  id: string;
  timestamp: number;
  transcript: string;
  grammarScore: number;
  overallScore: number;
  correctedSentence: string;
  grammarIssues: GrammarIssue[];
  nativeRewrite: string;
  clarity: number;
  rhythm: number;
  intonation: number;
  naturalness: number;
  pacingWpm: number;
  detectedWords: WordFeedback[];
  phonemeFocus: PhonemeFocusItem[];
  coachingNote: string;
  hinglishNote?: string;
  userAudioDataUrl?: string;
}

export interface SavedSentenceNote extends Omit<SpeechFeedback, "userAudioDataUrl"> {
  source: "conversation" | "drill";
  partnerName: string;
  accent: string;
  scenarioTitle: string;
  voiceName: string;
}

export interface TranscriptEntry {
  id: string;
  speaker: "user" | "partner";
  text: string;
  timestamp: number;
  feedbackId?: string;
  grammarScore?: number;
  issueCount?: number;
  analysisStatus?: "queued" | "analyzing" | "done" | "error";
  analysisError?: string;
}

export interface GrammarWeakSpot {
  category: string;
  count: number;
  example?: string;
  lastRule?: string;
}

export interface PracticeSessionRecord {
  id: string;
  date: string;
  partnerId: string;
  partnerName: string;
  accent: string;
  scenarioTitle: string;
  durationSeconds: number;
  turns: number;
  avgGrammar: number;
  avgPronunciation: number;
  avgOverall: number;
  topGrammarIssue: string;
  topPhonemes: string[];
}

export interface ShadowingDrill {
  id: string;
  type: "grammar" | "pronunciation";
  focus: string;
  category: string;
  sentence: string;
  wrongExample?: string;
  ipaOrRule: string;
  tip: string;
  hinglishTip: string;
  accent: "Indian Neutral" | "General American" | "British RP";
  voiceName: string;
}

export interface HinglishConversionResult {
  resultText: string;
  officeEnglish: string;
  hinglishTip: string;
}
