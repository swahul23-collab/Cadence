import { useState } from "react";
import { AlertCircle, CheckCircle2, Languages, Play, Repeat, Volume2 } from "lucide-react";
import type {
  FeedbackLanguage,
  GrammarWeakSpot,
  SpeechFeedback,
  WordFeedback,
} from "../types.ts";
import { playDataUrl, playModelTts, stopAnyPlayback } from "../lib/audio.ts";

interface CoachPanelProps {
  feedback: SpeechFeedback | null;
  allFeedbacks?: SpeechFeedback[];
  onSelectFeedback?: (id: string) => void;
  analyzing: boolean;
  pendingSentenceCount?: number;
  reportProgress?: string | null;
  reportSummary?: string | null;
  onGenerateReport?: () => void;
  analyzeError: string | null;
  accent: string;
  voiceName: string;
  feedbackLanguage: FeedbackLanguage;
  onToggleFeedbackLanguage: (lang: FeedbackLanguage) => void;
  onSaveHinglishNote?: (feedbackId: string, hinglishText: string) => void;
  weakSpots: GrammarWeakSpot[];
  onPracticeCorrected?: (sentence: string) => void;
  onRetryAnalyze?: () => void;
}

function statusMeta(status: WordFeedback["status"]): {
  label: string;
  textClass: string;
  borderClass: string;
  bgClass: string;
} {
  if (status === "focus") {
    return {
      label: "Focus",
      textClass: "text-[#B91C1C]",
      borderClass: "border-[#B91C1C]/35",
      bgClass: "bg-[#FEF2F2]",
    };
  }
  if (status === "check") {
    return {
      label: "Refine",
      textClass: "text-[#B45309]",
      borderClass: "border-[#B45309]/35",
      bgClass: "bg-[#FFFBEB]",
    };
  }
  return {
    label: "Clear",
    textClass: "text-[#047857]",
    borderClass: "border-transparent",
    bgClass: "hover:bg-[#F0EEE9]",
  };
}

function scoreLabel(score: number): { label: string; colorClass: string } {
  if (score >= 86) return { label: "Strong", colorClass: "text-[#047857]" };
  if (score >= 70) return { label: "Good", colorClass: "text-[#1D4ED8]" };
  if (score >= 52) return { label: "Developing", colorClass: "text-[#B45309]" };
  return { label: "Needs work", colorClass: "text-[#B91C1C]" };
}

export function CoachPanel({
  feedback,
  allFeedbacks = [],
  onSelectFeedback,
  analyzing,
  pendingSentenceCount = 0,
  reportProgress = null,
  reportSummary = null,
  onGenerateReport,
  analyzeError,
  accent,
  voiceName,
  feedbackLanguage,
  onToggleFeedbackLanguage,
  onSaveHinglishNote,
  weakSpots,
  onPracticeCorrected,
  onRetryAnalyze,
}: CoachPanelProps) {
  const [selectedWord, setSelectedWord] = useState<WordFeedback | null>(null);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [playingPhase, setPlayingPhase] = useState<"loading" | "playing" | null>(null);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [hinglishNote, setHinglishNote] = useState<Record<string, string>>({});
  const [convertingNote, setConvertingNote] = useState(false);
  const [viewMode, setViewMode] = useState<"selected" | "all">("selected");

  const handleConvertNoteToHinglish = async () => {
    if (!feedback) return;
    if (hinglishNote[feedback.id] || feedback.hinglishNote) return;
    setConvertingNote(true);
    setTtsError(null);
    try {
      const sourceText = [
        feedback.coachingNote,
        feedback.grammarIssues
          .map((i) => `Instead of "${i.original}", say "${i.corrected}" (${i.explanation}).`)
          .join(" "),
      ]
        .filter(Boolean)
        .join(" ");
      const res = await fetch("/api/hinglish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: sourceText || feedback.correctedSentence,
          mode: "explain",
          context: feedback.transcript,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not convert to Hinglish.");
      const text = json.resultText + (json.hinglishTip ? ` ${json.hinglishTip}` : "");
      setHinglishNote((prev) => ({
        ...prev,
        [feedback.id]: text,
      }));
      onSaveHinglishNote?.(feedback.id, text);
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : "Could not convert to Hinglish.");
    } finally {
      setConvertingNote(false);
    }
  };

  const handlePlay = async (key: string, text: string, slow = false) => {
    if (playingKey === key) {
      stopAnyPlayback();
      setPlayingKey(null);
      setPlayingPhase(null);
      return;
    }
    setTtsError(null);
    setPlayingKey(key);
    setPlayingPhase("loading");
    try {
      await playModelTts({
        text,
        voice: voiceName,
        accent,
        slow,
        onStatus: (phase) => setPlayingPhase(phase),
      });
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : "Could not play audio.");
    } finally {
      setPlayingKey((prev) => {
        if (prev === key) {
          setPlayingPhase(null);
          return null;
        }
        return prev;
      });
    }
  };

  const playLabel = (key: string, idle: string) => {
    if (playingKey !== key) return idle;
    return playingPhase === "loading" ? "Loading…" : "Stop";
  };

  const handlePlayUserClip = async (dataUrl: string) => {
    if (playingKey === "user-clip") {
      stopAnyPlayback();
      setPlayingKey(null);
      setPlayingPhase(null);
      return;
    }
    setTtsError(null);
    setPlayingKey("user-clip");
    setPlayingPhase("playing");
    try {
      await playDataUrl(dataUrl);
    } catch {
      setTtsError("Could not replay your recording.");
    } finally {
      setPlayingKey((prev) => {
        if (prev === "user-clip") {
          setPlayingPhase(null);
          return null;
        }
        return prev;
      });
    }
  };

  const activeHinglish = feedback
    ? hinglishNote[feedback.id] || feedback.hinglishNote
    : undefined;

  return (
    <aside className="flex h-full flex-col bg-white border border-[#E6E3DC] rounded-xl overflow-hidden">
      {/* Header */}
      <div className="border-b border-[#E6E3DC] px-6 py-4 shrink-0 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-medium tracking-tight text-[#141413]">
              Live Coach
            </h2>
            <p className="text-xs text-[#78716C] mt-0.5">
              {analyzing
                ? reportProgress || "Building your grammar report…"
                : pendingSentenceCount > 0
                  ? `${pendingSentenceCount} ${pendingSentenceCount === 1 ? "sentence" : "sentences"} ready · Live voice coaching`
                  : "Live voice coaching · Report at session end"}
            </p>
          </div>

          <div
            role="radiogroup"
            aria-label="Explanation language"
            className="inline-flex items-center gap-0.5 rounded-lg bg-[#EFECE6] p-0.5 shrink-0"
          >
            {(["english", "hinglish"] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                role="radio"
                aria-checked={feedbackLanguage === lang}
                onClick={() => onToggleFeedbackLanguage(lang)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors cursor-pointer whitespace-nowrap ${
                  feedbackLanguage === lang
                    ? "bg-white text-[#141413] shadow-sm"
                    : "text-[#57534E] hover:text-[#141413]"
                }`}
              >
                {lang === "hinglish" ? "Hinglish" : "English"}
              </button>
            ))}
          </div>
        </div>

        {(allFeedbacks.length > 0 || (pendingSentenceCount > 0 && onGenerateReport && !analyzing)) && (
          <div className="flex items-center justify-between gap-3 text-xs border-t border-[#F0EEE9] pt-2.5">
            <div className="flex items-center gap-4">
              {allFeedbacks.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setViewMode("selected")}
                    className={`font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      viewMode === "selected"
                        ? "text-[#141413] underline underline-offset-4"
                        : "text-[#78716C] hover:text-[#141413]"
                    }`}
                  >
                    Selected sentence
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("all")}
                    className={`font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      viewMode === "all"
                        ? "text-[#141413] underline underline-offset-4"
                        : "text-[#78716C] hover:text-[#141413]"
                    }`}
                  >
                    Full report ({allFeedbacks.length})
                  </button>
                </>
              )}
            </div>
            {pendingSentenceCount > 0 && onGenerateReport && !analyzing && (
              <button
                type="button"
                onClick={onGenerateReport}
                className="font-medium text-[#1D4ED8] hover:underline underline-offset-2 cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
              >
                Check {pendingSentenceCount} new
              </button>
            )}
          </div>
        )}
      </div>

      {/* Scrollable analysis body */}
      <div className="flex-1 overflow-y-auto studio-scroll px-6 py-5 space-y-6">
        {viewMode === "all" && allFeedbacks.length > 0 && (
          <div className="space-y-4">
            {reportSummary && (
              <div className="rounded-lg bg-[#F7F6F3] px-4 py-3 text-xs text-[#57534E] leading-relaxed">
                <span className="font-medium text-[#141413] block mb-0.5">Session takeaway</span>
                {reportSummary}
              </div>
            )}
            <div className="divide-y divide-[#E6E3DC]">
            {[...allFeedbacks].reverse().map((item) => (
              <div key={item.id} className="py-4 first:pt-0 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs text-[#78716C]">
                  <span className="font-mono tabular-nums text-[#141413] font-medium">
                    Grammar {item.grammarScore}
                    {item.clarity > 0 ? ` · Clarity ${item.clarity}` : ""}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectFeedback?.(item.id);
                      setViewMode("selected");
                    }}
                    className="text-[#1D4ED8] hover:underline underline-offset-2 font-medium cursor-pointer whitespace-nowrap"
                  >
                    Open full card
                  </button>
                </div>

                <p className="text-sm text-[#57534E] leading-relaxed">
                  You said: &ldquo;{item.transcript}&rdquo;
                </p>

                {item.grammarIssues.length === 0 ? (
                  <p className="text-xs font-medium text-[#047857]">Grammar clean</p>
                ) : (
                  <div className="space-y-1.5">
                    {item.grammarIssues.map((iss, idx) => (
                      <p key={idx} className="text-sm leading-snug">
                        <span className="line-through text-[#B91C1C]">{iss.original}</span>
                        <span className="mx-1.5 text-[#A8A29E]">→</span>
                        <span className="font-semibold text-[#047857]">{iss.corrected}</span>
                        <span className="block text-xs text-[#78716C] mt-0.5">
                          {iss.category} · {iss.explanation}
                        </span>
                      </p>
                    ))}
                  </div>
                )}

                {item.coachingNote && (
                  <p className="text-xs text-[#141413] leading-relaxed bg-[#F7F6F3] rounded-md px-3 py-2">
                    Advice: {item.coachingNote}
                  </p>
                )}

                {item.phonemeFocus.length > 0 && (
                  <div className="flex flex-wrap gap-x-3 gap-y-1 pt-0.5">
                    {item.phonemeFocus.map((ph, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => void handlePlay(`all-ph-${item.id}-${idx}`, ph.exampleWord, true)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline underline-offset-2 cursor-pointer"
                      >
                        <Volume2 className="h-3 w-3" aria-hidden="true" />
                        {playLabel(`all-ph-${item.id}-${idx}`, `${ph.exampleWord} (${ph.symbol})`)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            </div>
          </div>
        )}

        {viewMode === "selected" && (
          <>
        {analyzeError && (
          <div className="flex items-start justify-between gap-3 rounded-lg border border-[#B91C1C]/25 bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
            <div className="flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{analyzeError}</span>
            </div>
            {onRetryAnalyze && (
              <button
                type="button"
                onClick={onRetryAnalyze}
                className="font-medium underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Retry
              </button>
            )}
          </div>
        )}

        {ttsError && (
          <p className="text-xs text-[#B91C1C]" role="alert">
            {ttsError}
          </p>
        )}

        {analyzing && (
          <div className="rounded-lg bg-[#F7F6F3] px-4 py-4 space-y-1.5">
            <p className="text-sm font-medium text-[#141413]">
              {reportProgress || "Reviewing your session sentences…"}
            </p>
            <p className="text-xs text-[#57534E] leading-relaxed">
              Checking grammar in neat groups so nothing hits rate limits or gets skipped.
            </p>
          </div>
        )}

        {!feedback && !analyzing && (
          <div className="py-10 space-y-4">
            <p className="font-display text-xl text-[#141413] leading-snug">
              Talk freely — your full grammar report builds at the end.
            </p>
            <p className="text-sm text-[#57534E] leading-relaxed">
              While you speak, your partner corrects you live in voice with zero extra requests or
              waiting queues. Tap <span className="font-medium text-[#141413]">End &amp; save</span>{" "}
              anytime to get a complete sentence-by-sentence report in small groups, complete with
              grammar fixes, pronunciation tips, and audio playback.
            </p>
            {pendingSentenceCount > 0 && onGenerateReport && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onGenerateReport}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#E6E3DC] bg-[#FAF9F7] px-4 py-2 text-xs font-medium text-[#141413] hover:bg-[#F0EEE9] transition-colors cursor-pointer"
                >
                  Review {pendingSentenceCount}{" "}
                  {pendingSentenceCount === 1 ? "sentence" : "sentences"} now
                </button>
              </div>
            )}
            {weakSpots.length > 0 && (
              <div className="pt-4 border-t border-[#E6E3DC]">
                <p className="text-xs font-medium text-[#57534E] mb-2">
                  Focus areas carried from earlier sessions
                </p>
                <div className="text-sm text-[#141413] flex flex-wrap gap-x-2 gap-y-1">
                  {weakSpots.slice(0, 5).map((spot, idx) => (
                    <span key={spot.category} className="inline-flex items-center gap-1.5">
                      {idx > 0 && (
                        <span className="text-[#A8A29E]" aria-hidden="true">
                          ·
                        </span>
                      )}
                      <span>{spot.category}</span>
                      <span className="font-mono text-xs text-[#78716C] tabular-nums">
                        {spot.count}×
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {feedback && feedback.transcript && (
          <>
            {/* Priority 1: Grammar & Overall Score Row */}
            <div className="grid grid-cols-2 gap-4 pb-5 border-b border-[#E6E3DC]">
              <div>
                <p className="text-xs text-[#57534E] font-medium">Grammar accuracy</p>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="font-mono text-3xl font-medium tracking-tight text-[#141413] tabular-nums">
                    {feedback.grammarScore}
                  </span>
                  <span className="text-xs text-[#78716C] tabular-nums">/ 100</span>
                </div>
                <p
                  className={`text-xs font-medium mt-1 ${scoreLabel(feedback.grammarScore).colorClass}`}
                >
                  {scoreLabel(feedback.grammarScore).label}
                </p>
              </div>
              <div className="border-l border-[#E6E3DC] pl-4">
                <p className="text-xs text-[#57534E] font-medium">Pronunciation</p>
                {feedback.clarity > 0 ? (
                  <>
                    <div className="flex items-baseline gap-2 mt-1">
                      <span className="font-mono text-3xl font-medium tracking-tight text-[#141413] tabular-nums">
                        {feedback.clarity}
                      </span>
                      <span className="text-xs text-[#78716C] tabular-nums">/ 100</span>
                    </div>
                    <p className="text-xs text-[#78716C] mt-1 tabular-nums">
                      {feedback.pacingWpm > 0 ? `${feedback.pacingWpm} wpm` : "Clarity"} · Rhythm{" "}
                      {feedback.rhythm}
                    </p>
                  </>
                ) : (
                  <>
                    <div className="flex items-baseline gap-2 mt-1">
                      <span className="font-mono text-2xl font-medium tracking-tight text-[#141413] tabular-nums">
                        {feedback.phonemeFocus.length}
                      </span>
                      <span className="text-xs text-[#78716C]">
                        {feedback.phonemeFocus.length === 1 ? "word tip" : "word tips"}
                      </span>
                    </div>
                    <p className="text-xs text-[#78716C] mt-1">
                      Tap Hear on any tricky word
                    </p>
                  </>
                )}
              </div>
            </div>

            {/* Priority 1 Detail: Grammar Corrections */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#141413]">
                  1. Grammar review
                </h3>
                <span className="text-xs text-[#78716C] tabular-nums">
                  {feedback.grammarIssues.length === 0
                    ? "Clean sentence"
                    : `${feedback.grammarIssues.length} ${feedback.grammarIssues.length === 1 ? "fix" : "fixes"}`}
                </span>
              </div>

              {feedback.grammarIssues.length === 0 ? (
                <div className="flex items-start gap-2.5 rounded-lg bg-[#ECFDF5] px-4 py-3 text-sm text-[#065F46]">
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="font-medium">Grammatically accurate</p>
                    <p className="text-xs text-[#047857] mt-0.5 leading-relaxed">
                      &ldquo;{feedback.transcript}&rdquo;
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Minimal corrected full sentence */}
                  <div className="rounded-lg bg-[#F7F6F3] px-4 py-3 space-y-2">
                    <p className="text-xs text-[#78716C]">Corrected sentence</p>
                    <p className="text-sm font-medium text-[#141413] leading-relaxed">
                      {feedback.correctedSentence}
                    </p>
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => handlePlay("corrected-normal", feedback.correctedSentence, false)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] cursor-pointer whitespace-nowrap"
                      >
                        <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                        {playLabel("corrected-normal", "Hear it")}
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePlay("corrected-slow", feedback.correctedSentence, true)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#57534E] hover:text-[#141413] cursor-pointer whitespace-nowrap"
                      >
                        {playLabel("corrected-slow", "0.85× slow")}
                      </button>
                      {onPracticeCorrected && (
                        <button
                          type="button"
                          onClick={() => onPracticeCorrected(feedback.correctedSentence)}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#047857] hover:underline underline-offset-2 cursor-pointer whitespace-nowrap"
                        >
                          <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                          Say it back
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Specific diffs */}
                  <div className="divide-y divide-[#E6E3DC]">
                    {feedback.grammarIssues.map((issue, idx) => (
                      <div key={`${issue.category}-${idx}`} className="py-3 first:pt-1 last:pb-1 space-y-1">
                        <div className="flex items-center gap-2 text-xs text-[#78716C]">
                          <span className="font-medium text-[#141413]">{issue.category}</span>
                          <span aria-hidden="true">·</span>
                          <span>{issue.rule}</span>
                        </div>
                        <p className="text-sm leading-relaxed">
                          <span className="line-through text-[#B91C1C] decoration-[#B91C1C]/60">
                            {issue.original}
                          </span>
                          <span className="mx-2 text-[#A8A29E]" aria-hidden="true">
                            →
                          </span>
                          <span className="font-semibold text-[#047857]">{issue.corrected}</span>
                        </p>
                        <p className="text-xs text-[#57534E] leading-relaxed">
                          {issue.explanation}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Idiomatic native upgrade */}
              {feedback.nativeRewrite &&
                feedback.nativeRewrite.trim().toLowerCase() !==
                  feedback.correctedSentence.trim().toLowerCase() && (
                  <div className="pt-2 border-t border-[#E6E3DC] space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#78716C]">
                        More natural way to say it
                      </span>
                      <button
                        type="button"
                        onClick={() => handlePlay("native-rewrite", feedback.nativeRewrite, false)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] cursor-pointer whitespace-nowrap"
                      >
                        <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                        {playLabel("native-rewrite", "Listen")}
                      </button>
                    </div>
                    <p className="text-sm text-[#141413] leading-relaxed">
                      &ldquo;{feedback.nativeRewrite}&rdquo;
                    </p>
                  </div>
                )}
            </section>

            {/* Priority 2: Pronunciation Word Map & Tips */}
            {(feedback.detectedWords.length > 0 || feedback.phonemeFocus.length > 0) && (
            <section className="space-y-3 pt-5 border-t border-[#E6E3DC]">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#141413]">
                  2. Pronunciation tips
                </h3>
                {feedback.userAudioDataUrl && (
                  <button
                    type="button"
                    onClick={() => handlePlayUserClip(feedback.userAudioDataUrl!)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#57534E] hover:text-[#141413] cursor-pointer whitespace-nowrap"
                  >
                    <Play className="h-3 w-3" aria-hidden="true" />
                    {playingKey === "user-clip" ? "Stop" : "Your recording"}
                  </button>
                )}
              </div>

              {feedback.detectedWords.length > 0 && (
                <>
                  <div className="flex flex-wrap gap-1.5 leading-normal">
                    {feedback.detectedWords.map((w, idx) => {
                      const meta = statusMeta(w.status);
                      const isSelected = selectedWord === w;
                      return (
                        <button
                          key={`${w.word}-${idx}`}
                          type="button"
                          onClick={() => {
                            setSelectedWord(w);
                            void handlePlay(`word-${idx}`, w.word, true);
                          }}
                          className={`rounded-md border px-1.5 py-0.5 text-sm transition-colors cursor-pointer ${meta.bgClass} ${meta.borderClass} ${
                            isSelected ? "ring-1 ring-[#1D4ED8]" : ""
                          }`}
                        >
                          <span
                            className={
                              w.status === "focus"
                                ? "font-medium text-[#B91C1C]"
                                : w.status === "check"
                                  ? "font-medium text-[#92400E]"
                                  : "text-[#141413]"
                            }
                          >
                            {w.word}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <p className="text-xs text-[#78716C]">
                    Tap any word to hear it clearly ·{" "}
                    <span className="text-[#047857]">Clear</span> ·{" "}
                    <span className="text-[#B45309]">Refine</span> ·{" "}
                    <span className="text-[#B91C1C]">Focus</span>
                  </p>
                </>
              )}

              {selectedWord && (
                <div className="rounded-lg bg-[#F7F6F3] px-4 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-baseline gap-2">
                      <span className="text-sm font-semibold text-[#141413]">
                        {selectedWord.word}
                      </span>
                      <span className="font-mono text-xs text-[#57534E]">
                        {selectedWord.ipa}
                      </span>
                      <span className={`text-xs font-medium ${statusMeta(selectedWord.status).textClass}`}>
                        {statusMeta(selectedWord.status).label}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handlePlay("selected-word", selectedWord.word, true)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] cursor-pointer whitespace-nowrap"
                    >
                      <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                      {playLabel("selected-word", "Hear")}
                    </button>
                  </div>
                  <p className="text-xs text-[#57534E] leading-relaxed">
                    {selectedWord.tip || "Sounded clear and natural in context."}
                  </p>
                </div>
              )}

              {/* Sub-scores (shown only for waveform-analyzed recordings) */}
              {feedback.clarity > 0 && (
                <div className="grid grid-cols-3 gap-3 pt-1">
                  <div>
                    <p className="text-xs text-[#78716C]">Rhythm</p>
                    <p className="font-mono text-sm font-medium text-[#141413] tabular-nums mt-0.5">
                      {feedback.rhythm}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#78716C]">Intonation</p>
                    <p className="font-mono text-sm font-medium text-[#141413] tabular-nums mt-0.5">
                      {feedback.intonation}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#78716C]">Naturalness</p>
                    <p className="font-mono text-sm font-medium text-[#141413] tabular-nums mt-0.5">
                      {feedback.naturalness}
                    </p>
                  </div>
                </div>
              )}

              {feedback.phonemeFocus.length > 0 && (
                <div className="divide-y divide-[#E6E3DC] pt-1">
                  {feedback.phonemeFocus.map((item, idx) => (
                    <div key={`${item.symbol}-${idx}`} className="py-2.5 flex items-start justify-between gap-3">
                      <div className="space-y-0.5">
                        <p className="text-xs text-[#141413]">
                          <span className="font-mono font-medium">{item.symbol}</span>
                          <span className="mx-1.5 text-[#A8A29E]" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-medium">{item.exampleWord}</span>
                        </p>
                        <p className="text-xs text-[#57534E] leading-relaxed">
                          {item.guidance}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handlePlay(`phoneme-${idx}`, item.exampleWord, true)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Volume2 className="h-3 w-3" aria-hidden="true" />
                        {playLabel(`phoneme-${idx}`, "Hear")}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
            )}
            )}

            {/* Single crisp coaching takeaway + one-click Hinglish converter */}
            {feedback.coachingNote && (
              <div className="pt-4 border-t border-[#E6E3DC] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-[#78716C]">Next turn focus</p>
                  {feedbackLanguage === "english" && !activeHinglish && (
                    <button
                      type="button"
                      disabled={convertingNote}
                      onClick={() => void handleConvertNoteToHinglish()}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline underline-offset-2 cursor-pointer whitespace-nowrap"
                    >
                      <Languages className="h-3.5 w-3.5" aria-hidden="true" />
                      {convertingNote ? "Converting…" : "In Hinglish"}
                    </button>
                  )}
                </div>
                <p className="text-sm text-[#141413] leading-relaxed">
                  {feedback.coachingNote}
                </p>
                {activeHinglish && (
                  <p className="rounded-lg bg-[#F7F6F3] px-3.5 py-2.5 text-sm text-[#141413] leading-relaxed">
                    <span className="text-xs font-medium text-[#78716C] block mb-0.5">
                      Hinglish summary
                    </span>
                    {activeHinglish}
                  </p>
                )}
              </div>
            )}

            {/* Recurring grammar counter */}
            {weakSpots.length > 0 && (
              <div className="pt-4 border-t border-[#E6E3DC]">
                <p className="text-xs font-medium text-[#78716C] mb-2">
                  Recurring grammar patterns
                </p>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#57534E]">
                  {weakSpots.slice(0, 4).map((spot) => (
                    <span key={spot.category} className="inline-flex items-center gap-1">
                      <span className="text-[#141413]">{spot.category}</span>
                      <span className="font-mono text-[#78716C] tabular-nums">{spot.count}×</span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {feedback && !feedback.transcript && !analyzing && (
          <p className="text-sm text-[#57534E] leading-relaxed py-6">
            {feedback.coachingNote || "We didn't catch clear speech in that turn. Try speaking a bit closer to your microphone."}
          </p>
        )}
          </>
        )}
      </div>
    </aside>
  );
}
