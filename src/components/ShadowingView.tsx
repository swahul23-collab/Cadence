import { useEffect, useRef, useState } from "react";
import { AlertCircle, ArrowRight, CheckCircle2, Mic, Square, Volume2 } from "lucide-react";
import { HINGLISH_QUICK_EXAMPLES, SHADOWING_DRILLS } from "../data/partners.ts";
import type {
  FeedbackLanguage,
  HinglishConversionResult,
  SavedSentenceNote,
  ShadowingDrill,
  SpeechFeedback,
} from "../types.ts";
import {
  float32ToInt16,
  INPUT_SAMPLE_RATE,
  playDataUrl,
  playModelTts,
  resampleFloat32,
  stopAnyPlayback,
  UtteranceBuffer,
} from "../lib/audio.ts";

interface ShadowingViewProps {
  feedbackLanguage: FeedbackLanguage;
  onToggleFeedbackLanguage: (lang: FeedbackLanguage) => void;
  onSaveSentenceNote?: (note: SavedSentenceNote) => void;
}

export function ShadowingView({
  feedbackLanguage,
  onToggleFeedbackLanguage,
  onSaveSentenceNote,
}: ShadowingViewProps) {
  const [filter, setFilter] = useState<"all" | "grammar" | "pronunciation">("all");
  const [activeDrill, setActiveDrill] = useState<ShadowingDrill>(SHADOWING_DRILLS[0]);
  const [recording, setRecording] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [playingPhase, setPlayingPhase] = useState<"loading" | "playing" | null>(null);
  const [feedback, setFeedback] = useState<SpeechFeedback | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Hinglish -> Proper English converter state
  const [hinglishInput, setHinglishInput] = useState("");
  const [converting, setConverting] = useState(false);
  const [converted, setConverted] = useState<HinglishConversionResult | null>(null);
  const [convertError, setConvertError] = useState<string | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const bufferRef = useRef<UtteranceBuffer>(new UtteranceBuffer());

  const visibleDrills =
    filter === "all" ? SHADOWING_DRILLS : SHADOWING_DRILLS.filter((d) => d.type === filter);

  const stopMic = () => {
    try {
      processorRef.current?.disconnect();
    } catch {
      // ignore
    }
    processorRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      stopMic();
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        void audioCtxRef.current.close();
      }
    };
  }, []);

  const handleSelectDrill = (drill: ShadowingDrill) => {
    if (recording) {
      stopMic();
      setRecording(false);
      bufferRef.current.clear();
    }
    setActiveDrill(drill);
    setFeedback(null);
    setError(null);
  };

  const handlePlayText = async (
    key: string,
    text: string,
    voice = activeDrill.voiceName,
    accent = activeDrill.accent,
    slow = false,
  ) => {
    if (playingKey === key) {
      stopAnyPlayback();
      setPlayingKey(null);
      setPlayingPhase(null);
      return;
    }
    setError(null);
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
      setError(err instanceof Error ? err.message : "Could not play model audio.");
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

  const startRecording = async () => {
    setError(null);
    setFeedback(null);
    bufferRef.current.clear();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioCtxRef.current = new Ctx({ sampleRate: INPUT_SAMPLE_RATE });
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") await ctx.resume();

      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      processor.onaudioprocess = (e) => {
        const input = e.inputBuffer.getChannelData(0);
        const resampled = resampleFloat32(input, ctx.sampleRate, INPUT_SAMPLE_RATE);
        bufferRef.current.push(float32ToInt16(resampled), true);
      };

      source.connect(processor);
      processor.connect(ctx.destination);
      setRecording(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Microphone unavailable: ${err.message}`
          : "Please allow microphone access to record your attempt.",
      );
    }
  };

  const stopAndAnalyze = async () => {
    stopMic();
    setRecording(false);

    const clip = bufferRef.current.flush();
    if (!clip) {
      setError("Recording was too short. Read the full sentence aloud and tap Stop.");
      return;
    }

    setAnalyzing(true);
    setError(null);
    try {
      const res = await fetch("/api/analyze-pronunciation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audioBase64: clip.base64,
          mimeType: "audio/wav",
          expectedText: activeDrill.sentence,
          targetAccent: activeDrill.accent,
          durationSeconds: clip.durationSeconds,
          feedbackLanguage,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Analysis failed.");
      }

      const entry: SpeechFeedback = {
        ...json,
        id: `drill-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: Date.now(),
        userAudioDataUrl: `data:audio/wav;base64,${clip.base64}`,
      };
      setFeedback(entry);

      if (entry.transcript && onSaveSentenceNote) {
        const { userAudioDataUrl: _audio, ...persistable } = entry;
        onSaveSentenceNote({
          ...persistable,
          source: "drill",
          partnerName: "Drills Lab",
          accent: activeDrill.accent,
          scenarioTitle: activeDrill.focus,
          voiceName: activeDrill.voiceName,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not analyze recording.");
    } finally {
      setAnalyzing(false);
    }
  };

  const handleConvertHinglish = async (overrideText?: string) => {
    const query = (overrideText ?? hinglishInput).trim();
    if (!query) return;
    if (overrideText) setHinglishInput(overrideText);
    setConverting(true);
    setConvertError(null);
    try {
      const res = await fetch("/api/hinglish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: query, mode: "to-english" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not convert.");
      setConverted(json);
    } catch (err) {
      setConvertError(err instanceof Error ? err.message : "Conversion failed.");
    } finally {
      setConverting(false);
    }
  };

  return (
    <div className="space-y-12 pb-16">
      {/* Header + Filters */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E6E3DC] pb-6">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight text-[#141413]">
            Drills &amp; Hinglish converter
          </h1>
          <p className="text-sm text-[#57534E] mt-1">
            Fix common Indian English grammar traps, practice /v/ vs /w/ and /θ/, or turn any Hinglish thought into clean English.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 self-start sm:self-auto">
          <div
            role="radiogroup"
            aria-label="Tip language"
            className="inline-flex items-center gap-0.5 rounded-lg bg-[#EFECE6] p-1"
          >
            {(["english", "hinglish"] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                role="radio"
                aria-checked={feedbackLanguage === lang}
                onClick={() => onToggleFeedbackLanguage(lang)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  feedbackLanguage === lang
                    ? "bg-white text-[#141413] shadow-sm"
                    : "text-[#57534E] hover:text-[#141413]"
                }`}
              >
                {lang === "hinglish" ? "Hinglish" : "English"}
              </button>
            ))}
          </div>

          <div
            role="tablist"
            aria-label="Filter drills"
            className="inline-flex items-center gap-1 rounded-lg bg-[#EFECE6] p-1"
          >
            {(["all", "grammar", "pronunciation"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={filter === tab}
                onClick={() => setFilter(tab)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === tab
                    ? "bg-white text-[#141413] shadow-sm"
                    : "text-[#57534E] hover:text-[#141413]"
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Hinglish -> Proper English Instant Converter */}
      <section className="rounded-xl border border-[#E6E3DC] bg-white p-6 space-y-5">
        <div className="space-y-1">
          <h2 className="font-display text-xl font-medium text-[#141413]">
            Hinglish to natural English
          </h2>
          <p className="text-sm text-[#57534E]">
            Type how you naturally say it in Hinglish (Roman script)—get clean everyday English and polite office English instantly.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleConvertHinglish();
          }}
          className="flex flex-col sm:flex-row gap-3"
        >
          <input
            type="text"
            value={hinglishInput}
            onChange={(e) => setHinglishInput(e.target.value)}
            placeholder="e.g. Mujhe kal leave chahiye kyunki mere cousin ki shaadi hai"
            className="flex-1 rounded-lg border border-[#E6E3DC] bg-[#FAF9F7] px-4 py-2.5 text-sm text-[#141413] placeholder:text-[#A8A29E] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={converting || !hinglishInput.trim()}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#141413] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#292524] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {converting ? "Converting…" : "Convert"}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#78716C]">
          <span>Try:</span>
          {HINGLISH_QUICK_EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => void handleConvertHinglish(ex)}
              className="text-left text-[#57534E] underline decoration-[#D6D3CB] underline-offset-2 hover:text-[#141413] hover:decoration-[#141413] cursor-pointer"
            >
              {ex}
            </button>
          ))}
        </div>

        {convertError && (
          <p className="text-xs text-[#B91C1C]" role="alert">
            {convertError}
          </p>
        )}

        {converted && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 border-t border-[#E6E3DC] pt-5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-[#78716C]">Natural spoken English</p>
                <button
                  type="button"
                  onClick={() =>
                    void handlePlayText("conv-nat", converted.resultText, "Aoede", "Indian Neutral", false)
                  }
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] cursor-pointer whitespace-nowrap"
                >
                  <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {playLabel("conv-nat", "Hear it")}
                </button>
              </div>
              <p className="text-base font-medium text-[#141413] leading-relaxed">
                &ldquo;{converted.resultText}&rdquo;
              </p>
            </div>

            {converted.officeEnglish && (
              <div className="space-y-1.5 md:border-l md:border-[#E6E3DC] md:pl-6">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-[#78716C]">Office / interview English</p>
                  <button
                    type="button"
                    onClick={() =>
                      void handlePlayText("conv-off", converted.officeEnglish, "Puck", "Indian Neutral", false)
                    }
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] cursor-pointer whitespace-nowrap"
                  >
                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {playLabel("conv-off", "Hear it")}
                  </button>
                </div>
                <p className="text-base font-medium text-[#141413] leading-relaxed">
                  &ldquo;{converted.officeEnglish}&rdquo;
                </p>
              </div>
            )}

            {converted.hinglishTip && (
              <p className="md:col-span-2 text-sm text-[#57534E] pt-1">
                Tip: {converted.hinglishTip}
              </p>
            )}
          </div>
        )}
      </section>

      {/* Main Shadowing & Grammar Drills */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-5 divide-y divide-[#E6E3DC] border border-[#E6E3DC] rounded-xl bg-white overflow-hidden">
          {visibleDrills.map((drill) => {
            const active = drill.id === activeDrill.id;
            return (
              <button
                key={drill.id}
                type="button"
                onClick={() => handleSelectDrill(drill)}
                className={`w-full text-left px-5 py-4 transition-colors cursor-pointer ${
                  active ? "bg-[#F7F6F3]" : "hover:bg-[#FAF9F7]"
                }`}
              >
                <p className="text-xs text-[#78716C]">
                  {drill.type === "grammar" ? "Grammar" : "Pronunciation"} · {drill.category}
                </p>
                <p
                  className={`text-sm font-medium mt-1 ${
                    active ? "text-[#1D4ED8]" : "text-[#141413]"
                  }`}
                >
                  {drill.focus}
                </p>
                <p className="text-xs text-[#57534E] mt-1 line-clamp-1">{drill.sentence}</p>
              </button>
            );
          })}
        </div>

        <div className="lg:col-span-7 rounded-xl border border-[#E6E3DC] bg-white p-7 space-y-6">
          <div className="space-y-2">
            <p className="text-xs text-[#78716C]">
              {activeDrill.type === "grammar" ? "Grammar focus" : "Sound focus"} ·{" "}
              {activeDrill.category} · {activeDrill.accent}
            </p>
            <h2 className="font-display text-2xl font-medium text-[#141413]">
              {activeDrill.focus}
            </h2>
          </div>

          <div className="rounded-lg bg-[#F7F6F3] px-5 py-5 space-y-3">
            {activeDrill.wrongExample && (
              <p className="text-sm text-[#B91C1C]">
                <span className="line-through decoration-[#B91C1C]/60">
                  &ldquo;{activeDrill.wrongExample}&rdquo;
                </span>
              </p>
            )}
            <p className="text-lg font-medium text-[#141413] leading-relaxed">
              &ldquo;{activeDrill.sentence}&rdquo;
            </p>
            <p className="font-mono text-xs text-[#57534E]">{activeDrill.ipaOrRule}</p>
          </div>

          <p className="text-sm text-[#57534E] leading-relaxed">
            {feedbackLanguage === "hinglish" ? activeDrill.hinglishTip : activeDrill.tip}
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {!recording ? (
              <button
                type="button"
                disabled={analyzing}
                onClick={startRecording}
                className="inline-flex items-center gap-2 rounded-lg bg-[#141413] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#292524] disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <Mic className="h-4 w-4" aria-hidden="true" />
                {analyzing ? "Analyzing…" : "Record your attempt"}
              </button>
            ) : (
              <button
                type="button"
                onClick={stopAndAnalyze}
                className="inline-flex items-center gap-2 rounded-lg bg-[#B91C1C] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#991B1B] cursor-pointer whitespace-nowrap"
              >
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                Stop &amp; analyze
              </button>
            )}

            <button
              type="button"
              onClick={() => void handlePlayText("normal", activeDrill.sentence)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E3DC] px-4 py-2.5 text-sm font-medium text-[#141413] hover:bg-[#F7F6F3] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Volume2 className="h-4 w-4" aria-hidden="true" />
              {playLabel("normal", "Hear model")}
            </button>

            <button
              type="button"
              onClick={() =>
                void handlePlayText(
                  "slow",
                  activeDrill.sentence,
                  activeDrill.voiceName,
                  activeDrill.accent,
                  true,
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E3DC] px-4 py-2.5 text-sm font-medium text-[#57534E] hover:bg-[#F7F6F3] hover:text-[#141413] transition-colors cursor-pointer whitespace-nowrap"
            >
              {playLabel("slow", "0.85× slow")}
            </button>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-[#B91C1C]/25 bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {feedback && (
            <div className="space-y-5 border-t border-[#E6E3DC] pt-6">
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <p className="text-xs text-[#78716C]">Grammar</p>
                  <p className="font-mono text-2xl font-medium text-[#141413] tabular-nums mt-0.5">
                    {feedback.grammarScore}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#78716C]">Clarity</p>
                  <p className="font-mono text-2xl font-medium text-[#141413] tabular-nums mt-0.5">
                    {feedback.clarity}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#78716C]">Rhythm</p>
                  <p className="font-mono text-2xl font-medium text-[#141413] tabular-nums mt-0.5">
                    {feedback.rhythm}
                  </p>
                </div>
              </div>

              {feedback.grammarIssues.length === 0 ? (
                <div className="flex items-center gap-2 text-sm text-[#047857]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Grammar matched accurately.</span>
                </div>
              ) : (
                <div className="space-y-2">
                  {feedback.grammarIssues.map((issue, idx) => (
                    <p key={idx} className="text-sm text-[#141413]">
                      <span className="line-through text-[#B91C1C]">{issue.original}</span>
                      <span className="mx-2 text-[#A8A29E]">→</span>
                      <span className="font-semibold text-[#047857]">{issue.corrected}</span>
                      <span className="ml-2 text-xs text-[#78716C]">({issue.rule})</span>
                    </p>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap gap-1.5">
                {feedback.detectedWords.map((w, idx) => {
                  const chipKey = `word-${idx}`;
                  const isPlayingChip = playingKey === chipKey;
                  return (
                    <button
                      key={`${w.word}-${idx}`}
                      type="button"
                      onClick={() =>
                        void handlePlayText(
                          chipKey,
                          w.word,
                          activeDrill.voiceName,
                          activeDrill.accent,
                          true,
                        )
                      }
                      title="Hear pronunciation"
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-sm cursor-pointer transition-colors ${
                        isPlayingChip
                          ? "border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]"
                          : w.status === "focus"
                            ? "border-[#B91C1C]/35 bg-[#FEF2F2] text-[#B91C1C]"
                            : w.status === "check"
                              ? "border-[#B45309]/35 bg-[#FFFBEB] text-[#92400E]"
                              : "border-[#E6E3DC] bg-white text-[#141413] hover:border-[#1D4ED8]/50"
                      }`}
                    >
                      <span>{w.word}</span>
                      {isPlayingChip && (
                        <Volume2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>

              <p className="text-sm text-[#57534E] leading-relaxed">{feedback.coachingNote}</p>

              {feedback.userAudioDataUrl && (
                <button
                  type="button"
                  onClick={() => void playDataUrl(feedback.userAudioDataUrl!)}
                  className="text-xs font-medium text-[#1D4ED8] hover:underline underline-offset-2 cursor-pointer"
                >
                  Replay your recording
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
