import type {
  CoachMode,
  FeedbackLanguage,
  GrammarWeakSpot,
  PracticeSessionRecord,
  SavedSentenceNote,
} from "../types.ts";

const SESSIONS_KEY = "cadence_sessions_v1";
const WEAK_SPOTS_KEY = "cadence_grammar_weak_spots_v1";
const NOTES_KEY = "cadence_sentence_notes_v1";
const PREFS_KEY = "cadence_prefs_v1";

const MAX_SAVED_SESSIONS = 120;
const MAX_SAVED_NOTES = 500;

export function loadSessions(): PracticeSessionRecord[] {
  try {
    const raw = localStorage.getItem(SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSession(record: PracticeSessionRecord): PracticeSessionRecord[] {
  const existing = loadSessions();
  const next = [record, ...existing].slice(0, MAX_SAVED_SESSIONS);
  try {
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors gracefully
  }
  return next;
}

export function clearSessions(): void {
  try {
    localStorage.removeItem(SESSIONS_KEY);
  } catch {
    // ignore
  }
}

export function loadWeakSpots(): GrammarWeakSpot[] {
  try {
    const raw = localStorage.getItem(WEAK_SPOTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveWeakSpots(spots: GrammarWeakSpot[]): void {
  try {
    localStorage.setItem(WEAK_SPOTS_KEY, JSON.stringify(spots.slice(0, 12)));
  } catch {
    // ignore
  }
}

export function loadSentenceNotes(): SavedSentenceNote[] {
  try {
    const raw = localStorage.getItem(NOTES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSentenceNote(note: SavedSentenceNote): SavedSentenceNote[] {
  const existing = loadSentenceNotes().filter((n) => n.id !== note.id);
  const next = [note, ...existing].slice(0, MAX_SAVED_NOTES);
  try {
    localStorage.setItem(NOTES_KEY, JSON.stringify(next));
  } catch {
    // If localStorage is tight, prune to most recent 180 compact entries
    try {
      localStorage.setItem(NOTES_KEY, JSON.stringify(next.slice(0, 180)));
    } catch {
      // ignore
    }
  }
  return next;
}

export function updateSentenceNoteHinglish(
  id: string,
  hinglishNote: string,
): SavedSentenceNote[] {
  const next = loadSentenceNotes().map((n) =>
    n.id === id ? { ...n, hinglishNote } : n,
  );
  try {
    localStorage.setItem(NOTES_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function clearSentenceNotes(): void {
  try {
    localStorage.removeItem(NOTES_KEY);
  } catch {
    // ignore
  }
}

export interface StudioPrefs {
  coachMode: CoachMode;
  feedbackLanguage: FeedbackLanguage;
  level: "Intermediate (B1–B2)" | "Upper-Int (B2)" | "Advanced (C1)";
  silenceGate: boolean;
  autoAnalyze: boolean;
}

const DEFAULT_PREFS: StudioPrefs = {
  coachMode: "grammar-first",
  feedbackLanguage: "hinglish",
  level: "Upper-Int (B2)",
  silenceGate: true,
  autoAnalyze: true,
};

export function loadPrefs(): StudioPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: StudioPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
