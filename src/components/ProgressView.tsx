import { useState } from "react";
import { CheckCircle2, Search, Trash2, Volume2 } from "lucide-react";
import type {
  GrammarWeakSpot,
  PracticeSessionRecord,
  SavedSentenceNote,
} from "../types.ts";
import { formatDuration } from "../lib/storage.ts";
import { playModelTts, stopAnyPlayback } from "../lib/audio.ts";

interface ProgressViewProps {
  sessions: PracticeSessionRecord[];
  weakSpots: GrammarWeakSpot[];
  sentenceNotes: SavedSentenceNote[];
  onClearHistory: () => void;
  onStartPractice: () => void;
}

export function ProgressView({
  sessions,
  weakSpots,
  sentenceNotes,
  onClearHistory,
  onStartPractice,
}: ProgressViewProps) {
  const [noteFilter, setNoteFilter] = useState<"all" | "fixes" | "clean">("all");
  const [query, setQuery] = useState("");
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [playingPhase, setPlayingPhase] = useState<"loading" | "playing" | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);

  const totalSeconds = sessions.reduce((acc, s) => acc + s.durationSeconds, 0);
  const totalTurns = Math.max(
    sessions.reduce((acc, s) => acc + s.turns, 0),
    sentenceNotes.length,
  );
  const avgGrammar =
    sentenceNotes.length > 0
      ? Math.round(sentenceNotes.reduce((acc, n) => acc + n.grammarScore, 0) / sentenceNotes.length)
      : sessions.length > 0
        ? Math.round(sessions.reduce((acc, s) => acc + s.avgGrammar, 0) / sessions.length)
        : 0;
  const avgPron =
    sentenceNotes.length > 0
      ? Math.round(sentenceNotes.reduce((acc, n) => acc + n.clarity, 0) / sentenceNotes.length)
      : sessions.length > 0
        ? Math.round(sessions.reduce((acc, s) => acc + s.avgPronunciation, 0) / sessions.length)
        : 0;

  const filteredNotes = sentenceNotes.filter((n) => {
    if (noteFilter === "fixes" && n.grammarIssues.length === 0) return false;
    if (noteFilter === "clean" && n.grammarIssues.length > 0) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      n.transcript.toLowerCase().includes(q) ||
      n.correctedSentence.toLowerCase().includes(q) ||
      n.coachingNote.toLowerCase().includes(q) ||
      (n.hinglishNote || "").toLowerCase().includes(q) ||
      n.grammarIssues.some(
        (i) =>
          i.original.toLowerCase().includes(q) ||
          i.corrected.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q),
      )
    );
  });

  const handleHear = async (
    key: string,
    text: string,
    voice: string,
    accent: string,
    slow = false,
  ) => {
    if (playingKey === key) {
      stopAnyPlayback();
      setPlayingKey(null);
      setPlayingPhase(null);
      return;
    }
    setAudioError(null);
    setPlayingKey(key);
    setPlayingPhase("loading");
    try {
      await playModelTts({
        text,
        voice,
        accent,
        slow,
        onStatus: (phase) => setPlayingPhase(phase),
      });
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : "Could not play audio.");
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

  return (
    <div className="space-y-12 pb-16">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E6E3DC] pb-6">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight text-[#141413]">
            Progress &amp; sentence notebook
          </h1>
          <p className="text-sm text-[#57534E] mt-1">
            Every grammar check, pronunciation tip, and saved sentence stays right here so you can revisit it anytime.
          </p>
        </div>
        {(sessions.length > 0 || sentenceNotes.length > 0) && (
          <button
            type="button"
            onClick={onClearHistory}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#78716C] hover:text-[#B91C1C] transition-colors cursor-pointer self-start sm:self-auto"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Clear history
          </button>
        )}
      </div>

      {/* Summary metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-8 border-b border-[#E6E3DC] pb-10">
        <div>
          <p className="text-xs text-[#78716C]">Total speaking time</p>
          <p className="font-mono text-3xl font-medium text-[#141413] tabular-nums mt-1">
            {totalSeconds > 0 ? formatDuration(totalSeconds) : "00:00"}
          </p>
        </div>
        <div>
          <p className="text-xs text-[#78716C]">Average grammar</p>
          <p className="font-mono text-3xl font-medium text-[#141413] tabular-nums mt-1">
            {avgGrammar > 0 ? avgGrammar : "—"}
          </p>
        </div>
        <div>
          <p className="text-xs text-[#78716C]">Average clarity</p>
          <p className="font-mono text-3xl font-medium text-[#141413] tabular-nums mt-1">
            {avgPron > 0 ? avgPron : "—"}
          </p>
        </div>
        <div>
          <p className="text-xs text-[#78716C]">Saved sentences</p>
          <p className="font-mono text-3xl font-medium text-[#141413] tabular-nums mt-1">
            {totalTurns}
          </p>
        </div>
      </div>

      {/* Permanent Sentence Notebook */}
      <section className="space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-medium text-[#141413]">
              Saved sentence advice
            </h2>
            <p className="text-xs text-[#78716C] mt-0.5">
              Every checked sentence from your conversations and drills, kept permanently in this browser.
            </p>
          </div>

          {sentenceNotes.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#78716C]"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search sentence or rule…"
                  className="rounded-lg border border-[#E6E3DC] bg-white pl-8 pr-3 py-1.5 text-xs text-[#141413] placeholder:text-[#A8A29E] focus:border-[#1D4ED8] focus:outline-none w-52"
                />
              </div>

              <div
                role="tablist"
                aria-label="Filter saved sentences"
                className="inline-flex items-center gap-0.5 rounded-lg bg-[#EFECE6] p-0.5"
              >
                {(
                  [
                    ["all", "All"],
                    ["fixes", "Needs fix"],
                    ["clean", "Clean"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={noteFilter === id}
                    onClick={() => setNoteFilter(id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      noteFilter === id
                        ? "bg-white text-[#141413] shadow-sm"
                        : "text-[#57534E] hover:text-[#141413]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {audioError && (
          <p className="text-xs text-[#B91C1C]" role="alert">
            {audioError}
          </p>
        )}

        {sentenceNotes.length === 0 ? (
          <div className="rounded-xl border border-[#E6E3DC] bg-white px-8 py-12 text-center space-y-4">
            <p className="font-display text-xl text-[#141413]">No saved sentences yet.</p>
            <p className="text-sm text-[#57534E] max-w-md mx-auto">
              As soon as you speak in the Studio or complete a Drill, each sentence&apos;s grammar check, corrected form, and pronunciation advice will stay here permanently.
            </p>
            <button
              type="button"
              onClick={onStartPractice}
              className="inline-flex items-center rounded-lg bg-[#141413] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#292524] transition-colors cursor-pointer"
            >
              Start a conversation
            </button>
          </div>
        ) : filteredNotes.length === 0 ? (
          <p className="text-sm text-[#57534E] py-6">No saved sentences match your filter.</p>
        ) : (
          <div className="divide-y divide-[#E6E3DC] rounded-xl border border-[#E6E3DC] bg-white">
            {filteredNotes.map((note) => (
              <article key={note.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#78716C]">
                  <span>
                    {new Date(note.timestamp).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                    })}{" "}
                    · {note.partnerName} · {note.source === "drill" ? "Drill" : note.scenarioTitle}
                  </span>
                  <span className="font-mono text-[#141413] tabular-nums">
                    Grammar {note.grammarScore}
                    {note.clarity > 0 ? ` · Clarity ${note.clarity}` : ""}
                  </span>
                </div>

                <p className="text-sm text-[#57534E] leading-relaxed">
                  You said: &ldquo;{note.transcript}&rdquo;
                </p>

                {note.grammarIssues.length === 0 ? (
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[#047857]">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Grammar clean</span>
                  </div>
                ) : (
                  <div className="space-y-2 rounded-lg bg-[#F7F6F3] px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium text-[#141413]">
                        Better: &ldquo;{note.correctedSentence}&rdquo;
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          void handleHear(
                            `note-sent-${note.id}`,
                            note.correctedSentence,
                            note.voiceName,
                            note.accent,
                            true,
                          )
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline underline-offset-2 cursor-pointer whitespace-nowrap"
                      >
                        <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                        {playLabel(`note-sent-${note.id}`, "Hear corrected")}
                      </button>
                    </div>
                    <div className="space-y-1">
                      {note.grammarIssues.map((iss, idx) => (
                        <p key={idx} className="text-xs leading-relaxed text-[#57534E]">
                          <span className="line-through text-[#B91C1C]">{iss.original}</span>
                          <span className="mx-1.5 text-[#A8A29E]">→</span>
                          <span className="font-semibold text-[#047857]">{iss.corrected}</span>
                          <span className="ml-2">({iss.category} · {iss.explanation})</span>
                        </p>
                      ))}
                    </div>
                  </div>
                )}

                {note.coachingNote && (
                  <p className="text-sm text-[#141413] leading-relaxed">
                    Advice: {note.coachingNote}
                  </p>
                )}

                {note.hinglishNote && (
                  <p className="text-xs text-[#57534E] leading-relaxed">
                    Hinglish: {note.hinglishNote}
                  </p>
                )}

                {note.phonemeFocus.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1">
                    {note.phonemeFocus.map((ph, idx) => (
                      <div key={idx} className="inline-flex items-center gap-2 text-xs text-[#57534E]">
                        <span className="font-mono text-[#141413]">{ph.symbol}</span>
                        <span>{ph.guidance}</span>
                        <button
                          type="button"
                          onClick={() =>
                            void handleHear(
                              `note-ph-${note.id}-${idx}`,
                              ph.exampleWord,
                              note.voiceName,
                              note.accent,
                              true,
                            )
                          }
                          className="inline-flex items-center gap-1 font-medium text-[#1D4ED8] hover:underline underline-offset-2 cursor-pointer whitespace-nowrap"
                        >
                          <Volume2 className="h-3 w-3" aria-hidden="true" />
                          {playLabel(`note-ph-${note.id}-${idx}`, `Hear "${ph.exampleWord}"`)}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Recurring Grammar Patterns */}
      {weakSpots.length > 0 && (
        <section className="space-y-4">
          <h2 className="font-display text-xl font-medium text-[#141413]">
            Recurring grammar patterns
          </h2>
          <div className="divide-y divide-[#E6E3DC] rounded-xl border border-[#E6E3DC] bg-white">
            {weakSpots.slice(0, 6).map((spot) => (
              <div
                key={spot.category}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-5 py-3.5"
              >
                <div>
                  <p className="text-sm font-medium text-[#141413]">{spot.category}</p>
                  {spot.lastRule && (
                    <p className="text-xs text-[#57534E] mt-0.5">{spot.lastRule}</p>
                  )}
                </div>
                <div className="flex items-center gap-4 text-xs text-[#78716C]">
                  {spot.example && (
                    <span className="truncate max-w-[260px]">&ldquo;{spot.example}&rdquo;</span>
                  )}
                  <span className="font-mono text-sm font-medium text-[#141413] tabular-nums">
                    {spot.count}×
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Session Table */}
      <section className="space-y-4">
        <h2 className="font-display text-xl font-medium text-[#141413]">Session log</h2>
        {sessions.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-[#E6E3DC] bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E6E3DC] text-xs text-[#78716C]">
                <tr>
                  <th className="px-5 py-3 font-medium">Date</th>
                  <th className="px-5 py-3 font-medium">Partner</th>
                  <th className="px-5 py-3 font-medium">Scenario</th>
                  <th className="px-5 py-3 font-medium text-right">Duration</th>
                  <th className="px-5 py-3 font-medium text-right">Grammar</th>
                  <th className="px-5 py-3 font-medium text-right">Clarity</th>
                  <th className="px-5 py-3 font-medium">Top focus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6E3DC]">
                {sessions.map((s) => (
                  <tr key={s.id} className="hover:bg-[#FAF9F7]">
                    <td className="px-5 py-3.5 text-xs text-[#57534E] whitespace-nowrap tabular-nums">
                      {new Date(s.date).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                      })}
                    </td>
                    <td className="px-5 py-3.5 font-medium text-[#141413] whitespace-nowrap">
                      {s.partnerName}
                    </td>
                    <td className="px-5 py-3.5 text-[#57534E]">{s.scenarioTitle}</td>
                    <td className="px-5 py-3.5 text-right font-mono text-xs text-[#57534E] tabular-nums">
                      {formatDuration(s.durationSeconds)}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono font-medium text-[#141413] tabular-nums">
                      {s.avgGrammar || "—"}
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono text-[#57534E] tabular-nums">
                      {s.avgPronunciation || "—"}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-[#57534E]">
                      {s.topGrammarIssue || "None flagged"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
