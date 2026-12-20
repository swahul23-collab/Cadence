import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Mic,
  MicOff,
  Pause,
  Play,
  Send,
  Square,
} from "lucide-react";
import type {
  CoachMode,
  FeedbackLanguage,
  GrammarWeakSpot,
  Partner,
  PracticeSessionRecord,
  SavedSentenceNote,
  Scenario,
  SpeechFeedback,
  TranscriptEntry,
} from "../types.ts";
import {
  arrayBufferToBase64,
  computeRms,
  float32ToInt16,
  INPUT_SAMPLE_RATE,
  LiveAudioPlayer,
  resampleFloat32,
  stopAnyPlayback,
} from "../lib/audio.ts";
import { formatDuration, type StudioPrefs } from "../lib/storage.ts";
import { AcousticWave } from "./AcousticWave.tsx";
import { CoachPanel } from "./CoachPanel.tsx";

type ConnectionState = "idle" | "connecting" | "live" | "refreshing" | "paused" | "reconnecting" | "error";

const MAX_TRANSCRIPT_ITEMS = 300;
const MAX_FEEDBACK_CACHE = 250;
const REPORT_CHUNK_SIZE = 15;
const REPORT_CHUNK_GAP_MS = 1500;
const SPEECH_RMS_THRESHOLD = 0.016;
const SILENCE_FLUSH_MS = 1800;

interface SessionReportItem {
  id: string;
  grammarScore: number;
  correctedSentence: string;
  nativeRewrite: string;
  grammarIssues: SpeechFeedback["grammarIssues"];
  pronunciationTips: Array<{
    word: string;
    ipa: string;
    symbol: string;
    guidance: string;
  }>;
  coachingNote: string;
}

interface LiveStudioProps {
  partner: Partner;
  scenario: Scenario;
  prefs: StudioPrefs;
  weakSpots: GrammarWeakSpot[];
  onUpdatePrefs: (next: StudioPrefs) => void;
  onRecordWeakSpots: (spots: GrammarWeakSpot[]) => void;
  onSaveSentenceNote: (note: SavedSentenceNote) => void;
  onSaveHinglishNote: (id: string, hinglishText: string) => void;
  onSessionComplete: (record: PracticeSessionRecord) => void;
  onBack: () => void;
  autoStart?: boolean;
}

export function LiveStudio({
  partner,
  scenario,
  prefs,
  weakSpots,
  onUpdatePrefs,
  onRecordWeakSpots,
  onSaveSentenceNote,
  onSaveHinglishNote,
  onSessionComplete,
  onBack,
  autoStart = false,
}: LiveStudioProps) {
  const [connState, setConnState] = useState<ConnectionState>("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [livePartnerDraft, setLivePartnerDraft] = useState("");
  const [liveUserDraft, setLiveUserDraft] = useState("");
  const [feedbackMap, setFeedbackMap] = useState<Record<string, SpeechFeedback>>({});
  const [activeFeedbackId, setActiveFeedbackId] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [reportProgress, setReportProgress] = useState<string | null>(null);
  const [reportSummary, setReportSummary] = useState<string | null>(null);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [textInput, setTextInput] = useState("");
  const [portraitFailed, setPortraitFailed] = useState(false);
  const [hinglishLines, setHinglishLines] = useState<Record<string, string>>({});
  const [convertingLineId, setConvertingLineId] = useState<string | null>(null);

  // Refs for stable long-running callbacks (no stale closures across 5+ hours)
  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const playerRef = useRef<LiveAudioPlayer | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  const userLevelRef = useRef(0);
  const mutedRef = useRef(false);
  const pausedRef = useRef(false);
  const shouldStayConnectedRef = useRef(false);
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isUserSpeakingRef = useRef(false);
  const autoStartedRef = useRef(false);
  const runningReportRef = useRef(false);
  const mountedRef = useRef(true);

  const transcriptRef = useRef<TranscriptEntry[]>([]);
  const weakSpotsRef = useRef<GrammarWeakSpot[]>(weakSpots);
  const prefsRef = useRef<StudioPrefs>(prefs);
  const userDraftRef = useRef("");
  const partnerDraftRef = useRef("");
  const grammarScoresRef = useRef<number[]>([]);
  const phonemesSeenRef = useRef<Record<string, number>>({});
  const sessionStartMsRef = useRef<number>(0);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  mutedRef.current = muted;
  transcriptRef.current = transcript;
  weakSpotsRef.current = weakSpots;
  prefsRef.current = prefs;

  const activeFeedback = activeFeedbackId ? feedbackMap[activeFeedbackId] ?? null : null;

  // Auto-scroll transcript gently
  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [transcript.length, livePartnerDraft]);

  // Keep screen awake during active multi-hour sessions
  const requestWakeLock = async () => {
    try {
      const nav = navigator as unknown as {
        wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
      };
      if (nav.wakeLock && !wakeLockRef.current) {
        wakeLockRef.current = await nav.wakeLock.request("screen");
      }
    } catch {
      // wake lock unavailable or declined; continue normally
    }
  };

  const releaseWakeLock = () => {
    if (wakeLockRef.current) {
      void wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
  };

  // Recover suspended AudioContexts when returning to the tab during a long session
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible" && shouldStayConnectedRef.current && !pausedRef.current) {
        if (inputCtxRef.current?.state === "suspended") {
          void inputCtxRef.current.resume();
        }
        playerRef.current?.ensureContext();
        void requestWakeLock();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // Session timer (counts active non-paused time across 5+ hours)
  useEffect(() => {
    if (connState !== "live" && connState !== "refreshing" && connState !== "reconnecting") {
      return;
    }
    const id = setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [connState]);

  const appendTranscript = useCallback((entry: TranscriptEntry) => {
    setTranscript((prev) => {
      const next = [...prev, entry];
      return next.length > MAX_TRANSCRIPT_ITEMS ? next.slice(-MAX_TRANSCRIPT_ITEMS) : next;
    });
  }, []);

  const flushUserTurnForAnalysis = useCallback((): TranscriptEntry | null => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    isUserSpeakingRef.current = false;

    const hint = userDraftRef.current.trim();
    if (!hint) return null;

    const entry: TranscriptEntry = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      speaker: "user",
      text: hint,
      timestamp: Date.now(),
    };
    userDraftRef.current = "";
    setLiveUserDraft("");
    appendTranscript(entry);
    transcriptRef.current = [...transcriptRef.current, entry].slice(-MAX_TRANSCRIPT_ITEMS);
    return entry;
  }, [appendTranscript]);

  const runChunkedReport = useCallback(
    async (options?: { onDone?: () => void }) => {
      if (runningReportRef.current) return;
      flushUserTurnForAnalysis();

      const unchecked = transcriptRef.current.filter(
        (t) => t.speaker === "user" && !t.feedbackId && t.text.trim().length >= 3,
      );

      if (unchecked.length === 0) {
        options?.onDone?.();
        return;
      }

      runningReportRef.current = true;
      setAnalyzing(true);
      setAnalyzeError(null);

      // Build lookup of the partner line immediately before each learner sentence
      const partnerBeforeMap = new Map<string, string>();
      let lastPartnerText = "";
      for (const item of transcriptRef.current) {
        if (item.speaker === "partner") {
          lastPartnerText = item.text;
        } else if (lastPartnerText) {
          partnerBeforeMap.set(item.id, lastPartnerText);
        }
      }

      // Split into safe groups of 15 sentences
      const groups: TranscriptEntry[][] = [];
      for (let i = 0; i < unchecked.length; i += REPORT_CHUNK_SIZE) {
        groups.push(unchecked.slice(i, i + REPORT_CHUNK_SIZE));
      }

      let failedCount = 0;
      let lastErrorMessage: string | null = null;
      let firstCreatedId: string | null = null;

      try {
        for (let g = 0; g < groups.length; g++) {
          if (!mountedRef.current) break;
          if (g > 0) {
            await new Promise((resolve) => setTimeout(resolve, REPORT_CHUNK_GAP_MS));
          }
          if (!mountedRef.current) break;

          const group = groups[g];
          const groupIds = new Set(group.map((s) => s.id));

          setReportProgress(
            `Checking group ${g + 1} of ${groups.length} (${group.length} ${
              group.length === 1 ? "sentence" : "sentences"
            })…`,
          );

          setTranscript((prev) =>
            prev.map((t) =>
              groupIds.has(t.id)
                ? { ...t, analysisStatus: "analyzing", analysisError: undefined }
                : t,
            ),
          );

          let data: { chunkSummary?: string; results?: SessionReportItem[] } | null = null;
          let groupErr: string | null = null;

          for (let attempt = 0; attempt < 2; attempt++) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 35_000);
            try {
              const res = await fetch("/api/analyze-session", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                signal: controller.signal,
                body: JSON.stringify({
                  sentences: group.map((s) => ({
                    id: s.id,
                    text: s.text,
                    partnerContext: partnerBeforeMap.get(s.id) || "",
                  })),
                  targetAccent: partner.accent,
                  feedbackLanguage: prefsRef.current.feedbackLanguage,
                }),
              });
              const json = await res.json();
              if (res.status === 429 && attempt === 0) {
                clearTimeout(timeoutId);
                await new Promise((resolve) => setTimeout(resolve, 4500));
                continue;
              }
              if (!res.ok) {
                throw new Error(json.error || "Could not analyze this group of sentences.");
              }
              data = json;
              groupErr = null;
              break;
            } catch (err) {
              groupErr =
                err instanceof Error && err.name === "AbortError"
                  ? "This group took too long. Tap Retry to check it again."
                  : err instanceof Error
                    ? err.message
                    : "Could not analyze this group.";
              if (attempt === 0 && !groupErr.toLowerCase().includes("api key")) {
                await new Promise((resolve) => setTimeout(resolve, 2000));
                continue;
              }
              break;
            } finally {
              clearTimeout(timeoutId);
            }
          }

          if (!mountedRef.current) break;

          if (!data || !Array.isArray(data.results)) {
            failedCount += group.length;
            lastErrorMessage = groupErr || "Report failed for one group.";
            setTranscript((prev) =>
              prev.map((t) =>
                groupIds.has(t.id)
                  ? { ...t, analysisStatus: "error", analysisError: lastErrorMessage || undefined }
                  : t,
              ),
            );
            continue;
          }

          if (data.chunkSummary) {
            setReportSummary(data.chunkSummary);
          }

          const byId = new Map<string, SessionReportItem>();
          for (const item of data.results) {
            if (item && typeof item.id === "string") {
              byId.set(item.id, item);
            }
          }

          const newFeedbacks: Record<string, SpeechFeedback> = {};
          const turnUpdates = new Map<
            string,
            { feedbackId: string; grammarScore: number; issueCount: number }
          >();
          const nextSpots = [...weakSpotsRef.current];
          let spotsChanged = false;

          for (const sentence of group) {
            const item = byId.get(sentence.id);
            if (!item) continue;

            const feedbackId = `fb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const tips = Array.isArray(item.pronunciationTips) ? item.pronunciationTips : [];
            const issues = Array.isArray(item.grammarIssues) ? item.grammarIssues : [];
            const score = Math.max(0, Math.min(100, Math.round(Number(item.grammarScore) || 0)));

            const entry: SpeechFeedback = {
              id: feedbackId,
              timestamp: Date.now(),
              transcript: sentence.text,
              overallScore: score,
              grammarScore: score,
              correctedSentence: item.correctedSentence || sentence.text,
              grammarIssues: issues,
              nativeRewrite: item.nativeRewrite || item.correctedSentence || sentence.text,
              clarity: 0,
              rhythm: 0,
              intonation: 0,
              naturalness: 0,
              pacingWpm: 0,
              detectedWords: tips.map((tip) => ({
                word: tip.word,
                status: "check" as const,
                ipa: tip.ipa,
                tip: tip.guidance,
              })),
              phonemeFocus: tips.map((tip) => ({
                symbol: tip.symbol || "stress",
                exampleWord: tip.word,
                guidance: tip.guidance,
              })),
              coachingNote: item.coachingNote || "",
            };

            newFeedbacks[feedbackId] = entry;
            if (!firstCreatedId) firstCreatedId = feedbackId;
            grammarScoresRef.current.push(score);

            for (const ph of entry.phonemeFocus) {
              phonemesSeenRef.current[ph.symbol] = (phonemesSeenRef.current[ph.symbol] || 0) + 1;
            }

            onSaveSentenceNote({
              ...entry,
              source: "conversation",
              partnerName: partner.name,
              accent: partner.accent,
              scenarioTitle: scenario.title,
              voiceName: partner.voiceName,
            });

            if (issues.length > 0) {
              spotsChanged = true;
              for (const issue of issues) {
                const existing = nextSpots.find((s) => s.category === issue.category);
                if (existing) {
                  existing.count += 1;
                  existing.example = `${issue.original} → ${issue.corrected}`;
                  existing.lastRule = issue.rule;
                } else {
                  nextSpots.push({
                    category: issue.category,
                    count: 1,
                    example: `${issue.original} → ${issue.corrected}`,
                    lastRule: issue.rule,
                  });
                }
              }
            }

            turnUpdates.set(sentence.id, {
              feedbackId,
              grammarScore: score,
              issueCount: issues.length,
            });
          }

          if (spotsChanged) {
            nextSpots.sort((a, b) => b.count - a.count);
            onRecordWeakSpots(nextSpots);
            if (wsRef.current?.readyState === WebSocket.OPEN) {
              wsRef.current.send(
                JSON.stringify({
                  type: "updateContext",
                  grammarWeakSpots: nextSpots.slice(0, 5),
                }),
              );
            }
          }

          setFeedbackMap((prev) => {
            const merged = { ...prev, ...newFeedbacks };
            const keys = Object.keys(merged);
            if (keys.length > MAX_FEEDBACK_CACHE) {
              for (const oldKey of keys.slice(0, keys.length - MAX_FEEDBACK_CACHE)) {
                delete merged[oldKey];
              }
            }
            return merged;
          });

          setTranscript((prev) =>
            prev.map((t) => {
              const upd = turnUpdates.get(t.id);
              if (upd) {
                return {
                  ...t,
                  feedbackId: upd.feedbackId,
                  grammarScore: upd.grammarScore,
                  issueCount: upd.issueCount,
                  analysisStatus: "done",
                  analysisError: undefined,
                };
              }
              if (groupIds.has(t.id)) {
                return { ...t, analysisStatus: undefined, analysisError: undefined };
              }
              return t;
            }),
          );
        }

        if (mountedRef.current) {
          if (firstCreatedId) {
            setActiveFeedbackId(firstCreatedId);
          }
          if (failedCount > 0 && lastErrorMessage) {
            setAnalyzeError(lastErrorMessage);
          }
        }
      } finally {
        runningReportRef.current = false;
        if (mountedRef.current) {
          setAnalyzing(false);
          setReportProgress(null);
        }
        options?.onDone?.();
      }
    },
    [flushUserTurnForAnalysis, onRecordWeakSpots, onSaveSentenceNote, partner.accent, partner.name, partner.voiceName, scenario.title],
  );

  const stopMicrophone = () => {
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
    userLevelRef.current = 0;
  };

  const startMicrophone = async () => {
    if (streamRef.current) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    streamRef.current = stream;

    if (!inputCtxRef.current || inputCtxRef.current.state === "closed") {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      inputCtxRef.current = new Ctx({ sampleRate: INPUT_SAMPLE_RATE });
    }
    const ctx = inputCtxRef.current;
    if (ctx.state === "suspended") {
      await ctx.resume();
    }

    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    processorRef.current = processor;

    processor.onaudioprocess = (e) => {
      const rawFloat = e.inputBuffer.getChannelData(0);
      const resampled = resampleFloat32(rawFloat, ctx.sampleRate, INPUT_SAMPLE_RATE);
      const rms = computeRms(resampled);

      if (mutedRef.current || pausedRef.current) {
        userLevelRef.current = 0;
        return;
      }

      userLevelRef.current = Math.min(1, rms * 8.5);
      const isSpeech = rms >= SPEECH_RMS_THRESHOLD;

      // Stream live audio directly to the partner — zero extra per-sentence upload requests while talking
      if (isSpeech || isUserSpeakingRef.current) {
        const pcm16 = float32ToInt16(resampled);

        if (isSpeech) {
          isUserSpeakingRef.current = true;
          if (silenceTimerRef.current) {
            clearTimeout(silenceTimerRef.current);
            silenceTimerRef.current = null;
          }
        } else if (isUserSpeakingRef.current && !silenceTimerRef.current) {
          silenceTimerRef.current = setTimeout(() => {
            flushUserTurnForAnalysis();
          }, SILENCE_FLUSH_MS);
        }

        // Stream live audio to Gemini Live WebSocket (respecting silence gate to save quota over 5 hours)
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: "audio",
              data: arrayBufferToBase64(pcm16.buffer),
            }),
          );
        }
      } else if (!prefsRef.current.silenceGate && wsRef.current?.readyState === WebSocket.OPEN) {
        const pcm16 = float32ToInt16(resampled);
        wsRef.current.send(
          JSON.stringify({
            type: "audio",
            data: arrayBufferToBase64(pcm16.buffer),
          }),
        );
      }
    };

    source.connect(processor);
    processor.connect(ctx.destination);
  };

  const clearPing = () => {
    if (pingIntervalRef.current) {
      clearInterval(pingIntervalRef.current);
      pingIntervalRef.current = null;
    }
  };

  const connectWebSocket = useCallback(
    (isResume: boolean) => {
      if (!shouldStayConnectedRef.current) return;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }

      if (wsRef.current) {
        try {
          wsRef.current.onclose = null;
          wsRef.current.close();
        } catch {
          // ignore
        }
      }

      setConnState(isResume ? "reconnecting" : "connecting");
      setErrorMsg(null);

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${protocol}//${window.location.host}/api/live`);
      wsRef.current = ws;

      ws.onopen = () => {
        reconnectAttemptRef.current = 0;
        clearPing();
        pingIntervalRef.current = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, 25_000);

        ws.send(
          JSON.stringify({
            type: "start",
            partnerName: partner.name,
            partnerRole: partner.role,
            accent: partner.accent,
            voiceName: partner.voiceName,
            scenarioTitle: scenario.title,
            scenarioBrief: scenario.brief,
            openingLine: scenario.openingLine,
            level: prefsRef.current.level,
            coachMode: prefsRef.current.coachMode,
            feedbackLanguage: prefsRef.current.feedbackLanguage,
            recentTurns: transcriptRef.current.slice(-12).map((t) => ({
              speaker: t.speaker,
              text: t.text,
            })),
            grammarWeakSpots: weakSpotsRef.current.slice(0, 6),
            isResume,
          }),
        );
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === "pong") return;

        if (msg.type === "ready") {
          setConnState(pausedRef.current ? "paused" : "live");
          setErrorMsg(null);
          return;
        }

        if (msg.type === "rotating") {
          if (!pausedRef.current) {
            setConnState("refreshing");
          }
          return;
        }

        if (msg.type === "audio" && typeof msg.data === "string") {
          if (!pausedRef.current) {
            playerRef.current?.enqueuePcmBase64(msg.data);
          }
          return;
        }

        if (msg.type === "interrupted") {
          playerRef.current?.interrupt();
          return;
        }

        if (msg.type === "inputTranscript" && typeof msg.text === "string") {
          userDraftRef.current += msg.text;
          setLiveUserDraft(userDraftRef.current);
          return;
        }

        if (msg.type === "outputTranscript" && typeof msg.text === "string") {
          if (userDraftRef.current.trim()) {
            flushUserTurnForAnalysis();
          }
          partnerDraftRef.current += msg.text;
          setLivePartnerDraft(partnerDraftRef.current);
          return;
        }

        if (msg.type === "turnComplete") {
          if (userDraftRef.current.trim()) {
            flushUserTurnForAnalysis();
          }
          if (partnerDraftRef.current.trim()) {
            appendTranscript({
              id: `p-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              speaker: "partner",
              text: partnerDraftRef.current.trim(),
              timestamp: Date.now(),
            });
            partnerDraftRef.current = "";
            setLivePartnerDraft("");
          }
          return;
        }

        if (msg.type === "error" && typeof msg.message === "string") {
          setErrorMsg(msg.message);
          setConnState("error");
          return;
        }
      };

      ws.onclose = () => {
        clearPing();
        if (!shouldStayConnectedRef.current || pausedRef.current) return;
        const attempt = reconnectAttemptRef.current++;
        const delayMs = Math.min(10_000, 1000 * Math.pow(2, attempt));
        setConnState("reconnecting");
        reconnectTimerRef.current = setTimeout(() => {
          connectWebSocket(true);
        }, delayMs);
      };

      ws.onerror = () => {
        // onclose handles reconnect gracefully
      };
    },
    [partner, scenario, appendTranscript, flushUserTurnForAnalysis],
  );

  const handleStart = useCallback(async () => {
    setErrorMsg(null);
    stopAnyPlayback();
    shouldStayConnectedRef.current = true;
    pausedRef.current = false;
    sessionStartMsRef.current = sessionStartMsRef.current || Date.now();

    if (!playerRef.current) {
      playerRef.current = new LiveAudioPlayer();
    }
    playerRef.current.ensureContext();

    try {
      await startMicrophone();
      void requestWakeLock();
      connectWebSocket(transcriptRef.current.length > 0);
    } catch (err) {
      shouldStayConnectedRef.current = false;
      setConnState("error");
      setErrorMsg(
        err instanceof Error
          ? `Microphone access failed: ${err.message}`
          : "Could not access your microphone.",
      );
    }
  }, [connectWebSocket]);

  const handleTogglePause = () => {
    if (pausedRef.current) {
      pausedRef.current = false;
      setConnState("live");
      void startMicrophone().catch(() => {});
      void requestWakeLock();
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "resume" }));
      } else {
        connectWebSocket(true);
      }
    } else {
      pausedRef.current = true;
      flushUserTurnForAnalysis();
      playerRef.current?.interrupt();
      stopMicrophone();
      releaseWakeLock();
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "pause" }));
      }
      setConnState("paused");
    }
  };

  const saveCompletedSession = useCallback(() => {
    if (elapsedSeconds >= 5 || grammarScoresRef.current.length > 0) {
      const avg = (arr: number[]) =>
        arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0;
      const topPhonemes = Object.entries(phonemesSeenRef.current)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([sym]) => sym);

      const avgGrammar = avg(grammarScoresRef.current);
      onSessionComplete({
        id: `sess-${Date.now()}`,
        date: new Date().toISOString(),
        partnerId: partner.id,
        partnerName: partner.name,
        accent: partner.accent,
        scenarioTitle: scenario.title,
        durationSeconds: elapsedSeconds,
        turns: grammarScoresRef.current.length,
        avgGrammar,
        avgPronunciation: avgGrammar,
        avgOverall: avgGrammar,
        topGrammarIssue: weakSpotsRef.current[0]?.category || "",
        topPhonemes,
      });
    }
  }, [elapsedSeconds, partner, scenario, onSessionComplete]);

  const handleEndSession = useCallback(() => {
    shouldStayConnectedRef.current = false;
    pausedRef.current = false;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    clearPing();
    stopMicrophone();
    releaseWakeLock();
    playerRef.current?.interrupt();

    if (wsRef.current) {
      try {
        wsRef.current.onclose = null;
        wsRef.current.send(JSON.stringify({ type: "stop" }));
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }

    setConnState("idle");

    // Generate the full grammar report in groups of 15 sentences, then save the session summary
    void runChunkedReport({
      onDone: () => {
        saveCompletedSession();
      },
    });
  }, [runChunkedReport, saveCompletedSession]);

  useEffect(() => {
    if (autoStart && !autoStartedRef.current) {
      autoStartedRef.current = true;
      void handleStart();
    }
  }, [autoStart, handleStart]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      shouldStayConnectedRef.current = false;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      clearPing();
      stopMicrophone();
      releaseWakeLock();
      playerRef.current?.destroy();
      if (inputCtxRef.current && inputCtxRef.current.state !== "closed") {
        void inputCtxRef.current.close();
      }
      if (wsRef.current) {
        try {
          wsRef.current.onclose = null;
          wsRef.current.close();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const handleSendText = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = textInput.trim();
    if (!clean || wsRef.current?.readyState !== WebSocket.OPEN) return;
    const entry: TranscriptEntry = {
      id: `u-txt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      speaker: "user",
      text: clean,
      timestamp: Date.now(),
    };
    appendTranscript(entry);
    transcriptRef.current = [...transcriptRef.current, entry].slice(-MAX_TRANSCRIPT_ITEMS);
    wsRef.current.send(JSON.stringify({ type: "text", text: clean }));
    setTextInput("");
  };

  const handleCoachModeChange = (mode: CoachMode) => {
    onUpdatePrefs({ ...prefs, coachMode: mode });
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "updateContext", coachMode: mode }));
    }
  };

  const handleFeedbackLanguageChange = (lang: FeedbackLanguage) => {
    onUpdatePrefs({ ...prefs, feedbackLanguage: lang });
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "updateContext", feedbackLanguage: lang }));
    }
  };

  const handleSaveHinglishNote = useCallback(
    (id: string, hinglishText: string) => {
      setFeedbackMap((prev) =>
        prev[id] ? { ...prev, [id]: { ...prev[id], hinglishNote: hinglishText } } : prev,
      );
      onSaveHinglishNote(id, hinglishText);
    },
    [onSaveHinglishNote],
  );

  const handleTranslatePartnerLine = async (entryId: string, text: string) => {
    if (hinglishLines[entryId]) return;
    setConvertingLineId(entryId);
    try {
      const res = await fetch("/api/hinglish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, mode: "explain" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Conversion failed.");
      setHinglishLines((prev) => ({ ...prev, [entryId]: json.resultText }));
    } catch {
      setHinglishLines((prev) => ({
        ...prev,
        [entryId]: "Hinglish conversion failed. Please try again.",
      }));
    } finally {
      setConvertingLineId((prev) => (prev === entryId ? null : prev));
    }
  };

  const statusText =
    connState === "live"
      ? muted
        ? "Mic muted"
        : "Connected"
      : connState === "refreshing"
        ? "Refreshing link…"
        : connState === "reconnecting"
          ? "Reconnecting…"
          : connState === "connecting"
            ? "Connecting…"
            : connState === "paused"
              ? "Paused"
              : connState === "error"
                ? "Disconnected"
                : "Ready";

  const getUserLevel = useCallback(() => userLevelRef.current, []);
  const getPartnerLevel = useCallback(() => playerRef.current?.getOutputLevel() ?? 0, []);

  return (
    <div className="space-y-4 pb-8">
      {/* Compact Studio Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E6E3DC] pb-4">
        <div className="flex items-center gap-4 min-w-0">
          <button
            type="button"
            onClick={() => {
              if (connState !== "idle") handleEndSession();
              onBack();
            }}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#57534E] hover:text-[#141413] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Partners
          </button>
          <span className="text-[#D6D3CB]" aria-hidden="true">
            /
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium text-[#141413] truncate">
              {partner.name} · {scenario.title}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          {/* Coaching Priority Mode */}
          <div
            role="radiogroup"
            aria-label="Feedback focus"
            className="inline-flex items-center gap-0.5 rounded-lg bg-[#EFECE6] p-1"
          >
            {(
              [
                ["grammar-first", "Grammar first"],
                ["gentle", "Gentle"],
                ["natural", "Natural"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={prefs.coachMode === mode}
                onClick={() => handleCoachModeChange(mode)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  prefs.coachMode === mode
                    ? "bg-white text-[#141413] shadow-sm"
                    : "text-[#57534E] hover:text-[#141413]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs text-[#57534E] whitespace-nowrap">
            <span>{statusText}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-[#141413] tabular-nums">
              {formatDuration(elapsedSeconds)}
            </span>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-lg border border-[#B91C1C]/25 bg-[#FEF2F2] px-4 py-3 text-sm text-[#991B1B]"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => void handleStart()}
            className="text-xs font-semibold underline underline-offset-2 whitespace-nowrap cursor-pointer"
          >
            Reconnect
          </button>
        </div>
      )}

      {/* Main Two-Zone Studio Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:h-[calc(100vh-195px)] lg:min-h-[580px]">
        {/* Left Zone: Partner Stage & Live Transcript */}
        <section className="lg:col-span-7 flex flex-col overflow-hidden rounded-xl border border-[#E6E3DC] bg-white">
          {/* Partner Header + Waveform */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-5 border-b border-[#E6E3DC] p-5 shrink-0">
            <div className="h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-[#EFECE6]">
              {!portraitFailed ? (
                <img
                  src={partner.image}
                  alt={partner.name}
                  referrerPolicy="no-referrer"
                  onError={() => setPortraitFailed(true)}
                  className="h-full w-full object-cover object-top"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-lg font-display text-[#57534E]">
                  {partner.name[0]}
                </div>
              )}
            </div>
            <div className="flex-1 min-w-0 space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <h2 className="font-display text-xl font-medium text-[#141413]">
                    {partner.name}
                  </h2>
                  <p className="text-xs text-[#78716C]">
                    {partner.accent} · {partner.role} · {scenario.level}
                  </p>
                </div>
              </div>
              <AcousticWave
                getUserLevel={getUserLevel}
                getPartnerLevel={getPartnerLevel}
                isLive={connState === "live" || connState === "refreshing"}
                isPaused={connState === "paused"}
              />
            </div>
          </div>

          {/* Rolling Transcript */}
          <div className="flex-1 overflow-y-auto studio-scroll px-6 py-5 space-y-5">
            {transcript.length === 0 && !livePartnerDraft && !liveUserDraft && (
              <div className="space-y-4 py-4">
                <p className="text-sm text-[#57534E] leading-relaxed max-w-[56ch]">
                  {scenario.brief}
                </p>
                <div className="space-y-2 pt-2">
                  <p className="text-xs font-medium text-[#78716C]">Conversation starters</p>
                  {scenario.suggestedPrompts.map((prompt) => (
                    <p key={prompt} className="text-sm text-[#141413]">
                      &ldquo;{prompt}&rdquo;
                    </p>
                  ))}
                </div>
                <p className="text-xs text-[#78716C] pt-2">
                  Sessions automatically refresh their connection in the background so you can
                  practice comfortably for hours without losing context.
                </p>
              </div>
            )}

            {transcript.map((entry) => {
              const isUser = entry.speaker === "user";
              const isSelected = Boolean(entry.feedbackId && entry.feedbackId === activeFeedbackId);
              const entryFeedback = entry.feedbackId ? feedbackMap[entry.feedbackId] : undefined;
              return (
                <div
                  key={entry.id}
                  className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
                >
                  <div className="flex items-center gap-2 mb-1 text-xs text-[#78716C]">
                    <span>{isUser ? "You" : partner.name}</span>
                    {isUser && typeof entry.grammarScore === "number" && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-[#57534E]">
                          Grammar {entry.grammarScore}
                        </span>
                      </>
                    )}
                    {isUser && typeof entry.issueCount === "number" && entry.issueCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#B91C1C]">
                          {entry.issueCount} {entry.issueCount === 1 ? "fix" : "fixes"}
                        </span>
                      </>
                    )}
                  </div>
                  {isUser && entry.feedbackId ? (
                    <div className="max-w-[88%] flex flex-col items-end space-y-1.5">
                      <button
                        type="button"
                        onClick={() => setActiveFeedbackId(entry.feedbackId!)}
                        className={`rounded-xl px-4 py-2.5 text-left text-sm leading-relaxed transition-colors cursor-pointer ${
                          isSelected
                            ? "bg-[#1D4ED8] text-white"
                            : "bg-[#F0EEE9] text-[#141413] hover:bg-[#E6E3DC]"
                        }`}
                      >
                        {entry.text}
                      </button>
                      {entryFeedback && (
                        <div className="w-full rounded-lg border border-[#E6E3DC] bg-[#FAF9F7] px-3 py-2 text-left space-y-1.5">
                          {entryFeedback.grammarIssues.length === 0 ? (
                            <p className="text-xs font-medium text-[#047857]">Grammar clean</p>
                          ) : (
                            <div className="space-y-1">
                              {entryFeedback.grammarIssues.map((issue, idx) => (
                                <div key={`${entry.id}-gi-${idx}`} className="text-xs leading-snug">
                                  <p className="text-[#141413]">
                                    <span className="line-through text-[#B91C1C] decoration-[#B91C1C]/60">
                                      {issue.original}
                                    </span>
                                    <span className="mx-1.5 text-[#A8A29E]">→</span>
                                    <span className="font-semibold text-[#047857]">
                                      {issue.corrected}
                                    </span>
                                  </p>
                                  <p className="text-[11px] text-[#78716C]">
                                    {issue.category} · {issue.explanation}
                                  </p>
                                </div>
                              ))}
                            </div>
                          )}
                          {entryFeedback.coachingNote && (
                            <p className="text-[11px] text-[#57534E] leading-relaxed">
                              {entryFeedback.coachingNote}
                            </p>
                          )}
                          <button
                            type="button"
                            onClick={() => setActiveFeedbackId(entry.feedbackId!)}
                            className="text-[11px] font-medium text-[#1D4ED8] hover:underline underline-offset-2 cursor-pointer"
                          >
                            {isSelected ? "Viewing details" : "Open details"}
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className={`max-w-[85%] space-y-1 ${isUser ? "flex flex-col items-end" : ""}`}>
                      <div
                        className={`rounded-xl px-4 py-2.5 text-sm leading-relaxed ${
                          isUser ? "bg-[#F0EEE9] text-[#141413]" : "bg-[#FAF9F7] text-[#141413]"
                        }`}
                      >
                        {entry.text}
                      </div>
                      {isUser && entry.analysisStatus === "analyzing" && (
                        <p className="text-[11px] text-[#1D4ED8] px-1">Checking grammar…</p>
                      )}
                      {isUser && entry.analysisStatus === "error" && (
                        <div className="flex items-center gap-2 px-1 text-[11px] text-[#B91C1C]">
                          <span>{entry.analysisError || "Check failed."}</span>
                          <button
                            type="button"
                            onClick={() => void runChunkedReport()}
                            className="font-medium underline underline-offset-2 cursor-pointer shrink-0"
                          >
                            Retry
                          </button>
                        </div>
                      )}
                      {!isUser && (
                        <div className="px-1">
                          {hinglishLines[entry.id] ? (
                            <p className="text-xs text-[#57534E] leading-relaxed">
                              Hinglish: {hinglishLines[entry.id]}
                            </p>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleTranslatePartnerLine(entry.id, entry.text)}
                              className="text-xs text-[#78716C] hover:text-[#1D4ED8] transition-colors cursor-pointer"
                            >
                              {convertingLineId === entry.id
                                ? "Converting…"
                                : "Convert to Hinglish"}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {liveUserDraft && (
              <div className="flex flex-col items-end">
                <span className="text-xs text-[#78716C] mb-1">You</span>
                <div className="max-w-[85%] rounded-xl bg-[#F0EEE9]/80 px-4 py-2.5 text-sm text-[#57534E] leading-relaxed">
                  {liveUserDraft}
                </div>
              </div>
            )}

            {livePartnerDraft && (
              <div className="flex flex-col items-start">
                <span className="text-xs text-[#78716C] mb-1">{partner.name}</span>
                <div className="max-w-[85%] rounded-xl bg-[#FAF9F7] px-4 py-2.5 text-sm text-[#141413] leading-relaxed">
                  {livePartnerDraft}
                </div>
              </div>
            )}

            <div ref={scrollEndRef} />
          </div>

          {/* Primary Controls Bar */}
          <div className="border-t border-[#E6E3DC] bg-[#FAF9F7] px-5 py-3.5 shrink-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {connState === "idle" || connState === "error" ? (
                  <button
                    type="button"
                    onClick={() => void handleStart()}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#141413] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#292524] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Mic className="h-4 w-4" aria-hidden="true" />
                    {transcript.length > 0 ? "Resume conversation" : "Start speaking"}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setMuted((m) => !m)}
                      className={`inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        muted
                          ? "bg-[#FEF2F2] text-[#B91C1C] border border-[#B91C1C]/30"
                          : "bg-white text-[#141413] border border-[#E6E3DC] hover:bg-[#F0EEE9]"
                      }`}
                    >
                      {muted ? (
                        <MicOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Mic className="h-4 w-4" aria-hidden="true" />
                      )}
                      {muted ? "Unmute" : "Mute"}
                    </button>

                    <button
                      type="button"
                      onClick={handleTogglePause}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E6E3DC] bg-white px-4 py-2.5 text-sm font-medium text-[#141413] hover:bg-[#F0EEE9] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {connState === "paused" ? (
                        <>
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          Resume
                        </>
                      ) : (
                        <>
                          <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                          Pause
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleEndSession}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#292524] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                      End &amp; save
                    </button>
                  </>
                )}
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-[#57534E] cursor-pointer select-none whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={prefs.silenceGate}
                  onChange={(e) => onUpdatePrefs({ ...prefs, silenceGate: e.target.checked })}
                  className="accent-[#1D4ED8] rounded"
                />
                Pause mic during silence
              </label>
            </div>

            {connState === "live" && (
              <form onSubmit={handleSendText} className="flex items-center gap-2">
                <input
                  type="text"
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  placeholder="Or type a message if you can't speak right now…"
                  className="flex-1 rounded-lg border border-[#E6E3DC] bg-white px-3 py-2 text-sm text-[#141413] placeholder:text-[#A8A29E] focus:border-[#1D4ED8] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!textInput.trim()}
                  className="inline-flex items-center justify-center rounded-lg border border-[#E6E3DC] bg-white p-2 text-[#141413] hover:bg-[#F0EEE9] disabled:opacity-40 cursor-pointer"
                  aria-label="Send message"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            )}
          </div>
        </section>

        {/* Right Zone: Live Voice Status & End-of-Session Full Report */}
        <div className="lg:col-span-5 h-full min-h-[420px]">
          <CoachPanel
            feedback={activeFeedback}
            allFeedbacks={Object.values(feedbackMap)
              .filter((f) => Boolean(f.transcript))
              .sort((a, b) => b.timestamp - a.timestamp)}
            onSelectFeedback={(id) => setActiveFeedbackId(id)}
            analyzing={analyzing}
            pendingSentenceCount={
              transcript.filter(
                (t) => t.speaker === "user" && !t.feedbackId && t.text.trim().length >= 3,
              ).length
            }
            reportProgress={reportProgress}
            reportSummary={reportSummary}
            onGenerateReport={() => void runChunkedReport()}
            analyzeError={analyzeError}
            accent={partner.accent}
            voiceName={partner.voiceName}
            feedbackLanguage={prefs.feedbackLanguage}
            onToggleFeedbackLanguage={handleFeedbackLanguageChange}
            onSaveHinglishNote={handleSaveHinglishNote}
            weakSpots={weakSpots}
            onPracticeCorrected={(sentence) => {
              if (wsRef.current?.readyState === WebSocket.OPEN) {
                wsRef.current.send(
                  JSON.stringify({
                    type: "text",
                    text: `Let me repeat that correctly: "${sentence}"`,
                  }),
                );
              }
            }}
            onRetryAnalyze={() => void runChunkedReport()}
          />
        </div>
      </div>
    </div>
  );
}
