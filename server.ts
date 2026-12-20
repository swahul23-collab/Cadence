import "dotenv/config";
import express from "express";
import { createServer } from "http";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, Modality, type LiveServerMessage } from "@google/genai";
import { WebSocketServer, type WebSocket } from "ws";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";

// Rotate Live API connections proactively before the ~10-15 min upstream session limit
const SESSION_ROTATE_MS = 9 * 60 * 1000;
const WS_HEARTBEAT_MS = 25 * 1000;

function requireApiKey(): string {
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    throw new Error("GEMINI_API_KEY is not configured in the server environment.");
  }
  return key;
}

// Default client for standard Interactions API (grammar + pronunciation audio analysis)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || "",
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

// Dedicated v1beta client for Gemini Live API (real-time bidirectional audio)
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || "",
  apiVersion: "v1beta",
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

// Dedicated v1beta client for Gemini 3.8 TTS (native pronunciation & grammar playback)
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || "",
  apiVersion: "v1beta",
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

function formatGeminiError(err: unknown): { status: number; message: string; retryable: boolean } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  if (lower.includes("api_key_invalid") || lower.includes("permission_denied") || lower.includes("403")) {
    return {
      status: 403,
      message: "API key rejected. Please check your key in Settings > Secrets.",
      retryable: false,
    };
  }
  if (lower.includes("resource_exhausted") || lower.includes("429")) {
    return {
      status: 429,
      message: "Too many requests in a short window. Retrying in a few seconds.",
      retryable: true,
    };
  }
  if (lower.includes("not configured")) {
    return {
      status: 500,
      message: "Gemini API key is missing in Settings > Secrets.",
      retryable: false,
    };
  }
  return {
    status: 500,
    message: raw.length > 220 ? `${raw.slice(0, 220)}...` : raw || "Unexpected AI service error.",
    retryable: true,
  };
}

async function callOpenAIJson(prompt: string, taskName: string): Promise<Record<string, unknown>> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY is not configured in the server environment.");

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      messages: [
        { role: "system", content: "Follow the user's task carefully. Return only valid JSON matching the requested structure." },
        { role: "user", content: prompt },
      ],
      response_format: { type: "json_object" },
      temperature: 0.3,
    }),
  });

  const payload = await response.json() as {
    choices?: Array<{ message?: { content?: string | null } }>;
    error?: { message?: string };
  };
  if (!response.ok) {
    throw new Error(payload.error?.message || `OpenAI API request failed (${response.status}).`);
  }
  const content = payload.choices?.[0]?.message?.content;
  if (!content) throw new Error(`OpenAI returned an empty ${taskName} response.`);
  return JSON.parse(content) as Record<string, unknown>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withGeminiRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      const formatted = formatGeminiError(err);
      const isTransient = formatted.status === 429 || formatted.message.toLowerCase().includes("unavailable") || formatted.message.toLowerCase().includes("503");
      if (!isTransient || attempt >= maxRetries) {
        throw err;
      }
      const delayMs = 1500 * Math.pow(2, attempt) + Math.floor(Math.random() * 400);
      attempt += 1;
      await sleep(delayMs);
    }
  }
}

interface StartSessionPayload {
  type: "start";
  partnerName: string;
  partnerRole: string;
  accent: string;
  voiceName: string;
  scenarioTitle: string;
  scenarioBrief: string;
  openingLine: string;
  level: string;
  coachMode: "grammar-first" | "gentle" | "natural";
  feedbackLanguage?: "english" | "hinglish";
  recentTurns?: Array<{ speaker: "user" | "partner"; text: string }>;
  grammarWeakSpots?: Array<{ category: string; count: number; example?: string }>;
  isResume?: boolean;
}

function buildLiveSystemInstruction(
  p: StartSessionPayload,
  recentTurns: Array<{ speaker: "user" | "partner"; text: string }>,
  weakSpots: Array<{ category: string; count: number; example?: string }>,
): string {
  const isHinglish = p.feedbackLanguage === "hinglish";

  const coachGuidance =
    p.coachMode === "grammar-first"
      ? [
          "GRAMMAR IS YOUR #1 PRIORITY. Listen closely to every sentence the learner speaks for verb tense, subject-verb agreement, articles (a/an/the), prepositions, plurals, word order, and sentence structure.",
          "Pay special attention to high-frequency Indian English slips: 'from two days' vs 'for two days', 'I am having/knowing' instead of 'I have/know', 'didn't knew/did you went', 'myself [name]', 'discuss about', 'revert back', 'return back', and missing articles.",
          isHinglish
            ? "LANGUAGE RULE: Keep the main conversation in natural English, BUT deliver your quick 1-line grammar correction in casual, everyday Roman-script Hinglish (never formal Devanagari Hindi!)—for example: 'Quick fix: \"I go yesterday\" nahi, \"I went yesterday\" bolo kyunki past time hai. So fir meeting kaisi rahi?' If the learner speaks Hinglish because they're stuck, warmly tell them the clean English way to say it and continue!"
            : "Whenever the learner makes a clear grammar mistake, quickly and warmly correct it in ONE brief natural beat before continuing the real conversation—for example: 'Quick fix—say \"I went there yesterday\" instead of \"I go there yesterday.\" So how did the meeting go?'",
          "If their grammar is solid, do NOT invent corrections—just keep the conversation flowing naturally and warmly.",
          "Keep corrections ultra-concise (under 18 words), encouraging, and zero-lecture.",
        ].join(" ")
      : p.coachMode === "gentle"
        ? isHinglish
          ? "Keep the conversation smooth in English, and whenever the learner gets stuck or makes a clear tense/article/preposition slip, give a quick friendly Hinglish cue (Roman script only, never formal Hindi) or naturally recast the right English sentence."
          : "Keep grammar accuracy high by naturally recasting (echoing back) the grammatically correct form inside your conversational response whenever the learner makes a tense, article, or agreement slip, without breaking character or lecturing."
        : isHinglish
          ? "Stay in character as a warm relatable conversation partner. Speak natural English, and if the learner drops a Hinglish phrase when stuck, understand it effortlessly and casually echo back the clean English phrasing."
          : "Stay 100% in character as a real human conversation partner. Respond naturally and let the live coaching panel handle explicit grammar and pronunciation notes.";

  const memoryBlock =
    recentTurns.length > 0
      ? [
          "",
          "Ongoing conversation context (continue seamlessly without greeting from scratch or mentioning any reconnect):",
          ...recentTurns.slice(-10).map((t) => `${t.speaker === "user" ? "Learner" : p.partnerName}: ${t.text}`),
        ].join("\n")
      : "";

  const weakSpotBlock =
    weakSpots.length > 0
      ? `\nRecurring grammar areas this learner is actively fixing: ${weakSpots
          .slice(0, 4)
          .map((w) => `${w.category} (${w.count}x${w.example ? `, e.g. "${w.example}"` : ""})`)
          .join("; ")}. Pay gentle extra attention to these.`
      : "";

  return [
    `You are ${p.partnerName}, ${p.partnerRole}.`,
    `Speak naturally in ${p.accent} English.`,
    `Scenario: ${p.scenarioTitle}. ${p.scenarioBrief}`,
    `Learner background: Primarily Indian English speaker building confident global spoken English.`,
    `Learner level: ${p.level}. Adjust your vocabulary and natural speaking pace slightly to keep the exchange realistic, supportive, and sustainable for long daily practice.`,
    "Sound genuinely human: use natural contractions, warm rhythm, brief conversational pauses, and keep each spoken turn concise (1 to 3 sentences, max ~50 words) so the learner speaks the majority of the time.",
    "Never use markdown, bullet points, stage directions, asterisks, Devanagari script, or emojis in your output—speak purely natural spoken dialogue.",
    coachGuidance,
    weakSpotBlock,
    memoryBlock,
    recentTurns.length === 0
      ? `When the conversation begins, greet the learner naturally in context and invite them to respond. A good opening beat is: "${p.openingLine}"`
      : "Continue naturally right where you left off. Do NOT say hello again or mention restarting the connection.",
  ]
    .filter(Boolean)
    .join("\n");
}

const SPEECH_COACH_SCHEMA = {
  type: "object",
  properties: {
    transcript: {
      type: "string",
      description: "Exact verbatim transcript of what the speaker actually said, preserving any grammatical errors they made so we can correct them accurately.",
    },
    grammarScore: {
      type: "integer",
      description: "Primary grammar accuracy score from 0 to 100 based on tense, agreement, articles, prepositions, word order, plurals, and sentence completeness.",
    },
    overallScore: {
      type: "integer",
      description: "Weighted overall speaking score (0-100): 55% grammar accuracy, 45% pronunciation clarity/rhythm/intonation.",
    },
    correctedSentence: {
      type: "string",
      description: "The minimal grammatically correct version of the learner's exact utterance (preserving their intended meaning and voice). Return the original if already grammatically correct.",
    },
    grammarIssues: {
      type: "array",
      description: "Specific grammar errors found in the learner's speech, ordered most important first (up to 4). Empty array if grammatically accurate.",
      items: {
        type: "object",
        properties: {
          original: { type: "string", description: "The exact phrase with the error." },
          corrected: { type: "string", description: "The corrected grammatical phrase." },
          category: {
            type: "string",
            enum: [
              "Tense",
              "Articles",
              "Prepositions",
              "Agreement",
              "Word Order",
              "Plurals",
              "Conditionals",
              "Pronouns",
              "Other",
            ],
          },
          rule: { type: "string", description: "Short rule label (2-5 words), e.g. 'Use past simple with yesterday'." },
          explanation: { type: "string", description: "One crisp, plain-English explanation (under 20 words)." },
        },
        required: ["original", "corrected", "category", "rule", "explanation"],
      },
    },
    nativeRewrite: {
      type: "string",
      description: "A slightly more natural, idiomatic English version of what the learner tried to express.",
    },
    clarity: {
      type: "integer",
      description: "Pronunciation clarity of consonants and vowels (0-100).",
    },
    rhythm: {
      type: "integer",
      description: "Natural English stress-timed rhythm, pausing, and linking (0-100).",
    },
    intonation: {
      type: "integer",
      description: "Natural pitch contour and sentence stress (0-100).",
    },
    naturalness: {
      type: "integer",
      description: "Overall naturalness and ease of listening (0-100).",
    },
    pacingWpm: {
      type: "integer",
      description: "Estimated speaking pace in words per minute.",
    },
    detectedWords: {
      type: "array",
      description: "Word-by-word pronunciation assessment of the spoken utterance (up to 32 words).",
      items: {
        type: "object",
        properties: {
          word: { type: "string" },
          status: {
            type: "string",
            enum: ["strong", "check", "focus"],
          },
          ipa: {
            type: "string",
            description: "Target standard IPA transcription for this word, e.g. /θɪŋk/.",
          },
          tip: {
            type: "string",
            description: "Short actionable phonetic tip (under 14 words) if check or focus, else empty string.",
          },
        },
        required: ["word", "status", "ipa", "tip"],
      },
    },
    phonemeFocus: {
      type: "array",
      description: "Up to 3 specific pronunciation or stress patterns to practice next.",
      items: {
        type: "object",
        properties: {
          symbol: { type: "string" },
          exampleWord: { type: "string" },
          guidance: { type: "string" },
        },
        required: ["symbol", "exampleWord", "guidance"],
      },
    },
    coachingNote: {
      type: "string",
      description: "One crisp, warm, actionable takeaway prioritizing the #1 grammar fix (if any), else the #1 pronunciation tip.",
    },
  },
  required: [
    "transcript",
    "grammarScore",
    "overallScore",
    "correctedSentence",
    "grammarIssues",
    "nativeRewrite",
    "clarity",
    "rhythm",
    "intonation",
    "naturalness",
    "pacingWpm",
    "detectedWords",
    "phonemeFocus",
    "coachingNote",
  ],
};

function sanitizeVoiceName(name: string | undefined): string {
  const allowed = new Set([
    "Zephyr",
    "Charon",
    "Kore",
    "Puck",
    "Fenrir",
    "Aoede",
    "Leda",
    "Orus",
  ]);
  if (name && allowed.has(name)) {
    return name;
  }
  return "Zephyr";
}

function sanitizeLanguageCode(accent: string | undefined): string {
  if (!accent) return "en-US";
  const lower = accent.toLowerCase();
  if (lower.includes("british") || lower.includes("uk")) return "en-GB";
  if (lower.includes("indian")) return "en-IN";
  if (lower.includes("australian")) return "en-AU";
  return "en-US";
}

const HINGLISH_CONVERT_SCHEMA = {
  type: "object",
  properties: {
    resultText: {
      type: "string",
      description: "Primary converted output in casual everyday Roman-script Hinglish (when mode=explain) OR natural everyday spoken English (when mode=to-english).",
    },
    officeEnglish: {
      type: "string",
      description: "Polite workplace/interview English version when mode=to-english, or empty string when mode=explain.",
    },
    hinglishTip: {
      type: "string",
      description: "One short friendly note in everyday Roman-script Hinglish explaining the grammar choice or nuance (never Devanagari Hindi!).",
    },
  },
  required: ["resultText", "officeEnglish", "hinglishTip"],
};

const SESSION_REPORT_SCHEMA = {
  type: "object",
  properties: {
    chunkSummary: {
      type: "string",
      description:
        "One or two concise encouraging sentences summarizing the main grammar habit to focus on from this batch of sentences.",
    },
    results: {
      type: "array",
      description: "One entry per input sentence, preserving the exact input id.",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          grammarScore: {
            type: "number",
            description: "0-100 grammar accuracy score for the sentence.",
          },
          correctedSentence: {
            type: "string",
            description: "Minimal grammatically accurate version of the sentence (same meaning, in English).",
          },
          nativeRewrite: {
            type: "string",
            description: "Natural fluent spoken English version a confident speaker would say (in English).",
          },
          grammarIssues: {
            type: "array",
            items: {
              type: "object",
              properties: {
                original: { type: "string" },
                corrected: { type: "string" },
                category: {
                  type: "string",
                  description: "Short label e.g. Tense, Articles, Preposition, Stative verb, Word order, Subject-verb, Indian English idiom.",
                },
                rule: { type: "string", description: "Short 3-7 word rule." },
                explanation: { type: "string", description: "Clear 1-sentence explanation." },
              },
              required: ["original", "corrected", "category", "rule", "explanation"],
            },
          },
          pronunciationTips: {
            type: "array",
            description:
              "0 to 2 genuinely tricky words from the sentence that Indian English learners commonly mis-stress or mispronounce (e.g. /v/ vs /w/, /θ/ vs /t/, silent letters, word stress like comFORTable, deVELopment, caREER, confidence, come).",
            items: {
              type: "object",
              properties: {
                word: { type: "string" },
                ipa: { type: "string" },
                symbol: { type: "string", description: "Key sound or stress label e.g. /v/ vs /w/, /θ/, stress" },
                guidance: { type: "string", description: "Short 1-sentence mouth/stress tip." },
              },
              required: ["word", "ipa", "symbol", "guidance"],
            },
          },
          coachingNote: {
            type: "string",
            description: "One crisp actionable takeaway for this sentence.",
          },
        },
        required: [
          "id",
          "grammarScore",
          "correctedSentence",
          "nativeRewrite",
          "grammarIssues",
          "pronunciationTips",
          "coachingNote",
        ],
      },
    },
  },
  required: ["chunkSummary", "results"],
};

function safeJsonSend(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "15mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, uptime: Math.round(process.uptime()) });
  });

  // Multimodal grammar-first + pronunciation analysis directly on the audio waveform
  app.post("/api/analyze-pronunciation", async (req, res) => {
    try {
      requireApiKey();
      const {
        audioBase64,
        mimeType = "audio/wav",
        transcriptHint = "",
        expectedText = "",
        targetAccent = "Indian Neutral",
        partnerContext = "",
        durationSeconds = 0,
        feedbackLanguage = "english",
      } = req.body ?? {};

      const useHinglish = feedbackLanguage === "hinglish";

      if (typeof audioBase64 !== "string" || audioBase64.length < 120) {
        res.status(400).json({ error: "No usable audio recording was received." });
        return;
      }

      if (audioBase64.length > 10_000_000) {
        res.status(413).json({ error: "Audio clip is too large. Please record a shorter turn." });
        return;
      }

      const safeMime =
        typeof mimeType === "string" &&
        ["audio/wav", "audio/webm", "audio/mp4", "audio/mpeg", "audio/ogg"].some((m) =>
          mimeType.startsWith(m),
        )
          ? mimeType
          : "audio/wav";

      const promptParts = [
        "You are an expert spoken English coach focused on Indian learners where GRAMMAR ACCURACY is the FIRST priority and pronunciation clarity is the SECOND priority.",
        "Analyze the attached spoken audio clip directly from the sound waveform.",
        "Transcribe EXACTLY what the learner said—do NOT silently fix their grammar mistakes in `transcript`! Preserve missing articles, wrong verb tenses, missing plural -s, wrong prepositions, Indian English literal translations, and word order slips in `transcript` so the correction diff is truthful and crystal clear.",
        `Target accent reference: ${String(targetAccent).slice(0, 80)}.`,
        durationSeconds > 0
          ? `Approximate clip duration: ${Number(durationSeconds).toFixed(1)} seconds.`
          : "",
        expectedText
          ? `The learner was practicing/shadowing this target sentence: "${String(expectedText).slice(0, 400)}". Compare their grammar and pronunciation carefully against it.`
          : "",
        transcriptHint
          ? `Live speech recognizer hint (double-check carefully against actual audio): "${String(transcriptHint).slice(0, 500)}".`
          : "",
        partnerContext
          ? `Previous partner line for context: "${String(partnerContext).slice(0, 300)}".`
          : "",
        "1. GRAMMAR FIRST: Check verb tense, subject-verb agreement, articles (a/an/the), prepositions, singular/plural forms, conditionals, pronouns, and clause order. Catch high-frequency Indian English traps respectfully: 'from two days' vs 'for two days', stative verbs in '-ing' ('I am having a doubt' -> 'I have a question', 'I am knowing' -> 'I know'), 'did you went / didn't knew', 'myself [name]', redundant prepositions ('discuss about', 'return back', 'revert back'), and missing 'the/a/an'.",
        "2. PRONUNCIATION SECOND: Listen to /v/ vs /w/ (very/well, vest/west), /θ/ and /ð/ (think/three/this), vowel length, final consonants, consonant clusters, syllable stress (deVELopment, comFORTable, caREER), and intonation.",
        "3. Score honestly and consistently (grammarScore carries 55% weight in overallScore). Never mock Indian accents—only flag articulation that genuinely reduces global clarity.",
        useHinglish
          ? "4. FEEDBACK LANGUAGE = HINGLISH: Write `rule`, `explanation`, `coachingNote`, `phonemeFocus[].guidance`, and `detectedWords[].tip` in super clear, casual everyday Roman-script Hinglish (like 'Yahan past time hai isliye \"went\" use karo, \"go\" nahi.' or 'Tongue tip ko teeth ke beech lightly touch karke /θ/ bolo.'). NEVER use Devanagari script or difficult shuddh Hindi words! Keep `transcript`, `original`, `corrected`, `correctedSentence`, and `nativeRewrite` strictly in English."
          : "4. FEEDBACK LANGUAGE = ENGLISH: Write all explanations and tips in crisp, encouraging plain English.",
        "If the clip is mostly silent, background noise, or unintelligible, return empty transcript, grammarScore 0, overallScore 0, empty arrays, and a short note asking the learner to speak closer to the mic.",
      ]
        .filter(Boolean)
        .join("\n");

      const interaction = await withGeminiRetry(() =>
        ai.interactions.create({
          model: "gemini-helium",
          input: [
            {
              type: "audio",
              mime_type: safeMime,
              data: audioBase64,
            },
            {
              type: "text",
              text: promptParts,
            },
          ],
          generation_config: {
            thinking_level: "low",
          },
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: SPEECH_COACH_SCHEMA,
          },
          store: false,
        }),
      );

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: "Speech coach returned an empty response." });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json(parsed);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // High-fidelity native TTS playback for corrected grammar sentences and tricky words
  app.post("/api/tts", async (req, res) => {
    try {
      requireApiKey();
      const {
        text,
        voice = "Zephyr",
        accent = "General American",
        slow = false,
      } = req.body ?? {};

      if (typeof text !== "string" || !text.trim()) {
        res.status(400).json({ error: "Text is required for speech synthesis." });
        return;
      }

      const cleanText = text.trim().slice(0, 340);
      const safeVoice = sanitizeVoiceName(typeof voice === "string" ? voice : undefined);
      const language = sanitizeLanguageCode(typeof accent === "string" ? accent : undefined);
      const style = slow
        ? `Clear, unhurried, carefully articulated ${accent} English coach speaking slightly slower so every grammar ending, verb suffix, article, and final consonant is easy to hear.`
        : `Natural, warm, crisp ${accent} conversational English speaker with realistic rhythm and clear enunciation.`;

      const interaction = await withGeminiRetry(
        () =>
          audioAi.interactions.create({
            model: "gemini-3.8-flash-lite-tts",
            input: [
              {
                type: "text",
                text: cleanText,
                annotations: [
                  {
                    type: "speech_metadata",
                    style,
                  },
                ],
              },
            ],
            response_format: { type: "audio" },
            generation_config: {
              speech_config: [
                {
                  language,
                  voice: safeVoice,
                },
              ],
            },
            store: false,
          }),
        1,
      );

      const audio = interaction.output_audio;
      if (!audio?.data) {
        res.status(502).json({ error: "Speech synthesis did not return audio." });
        return;
      }

      res.json({
        audio: audio.data,
        mimeType: audio.mime_type || "audio/wav",
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // One-click Hinglish explainer & Hinglish -> natural/office English converter
  app.post("/api/hinglish", async (req, res) => {
    try {
      if (process.env.AI_TEXT_PROVIDER !== "openai") requireApiKey();
      const { text, mode = "explain", context = "" } = req.body ?? {};
      if (typeof text !== "string" || !text.trim()) {
        res.status(400).json({ error: "Text is required." });
        return;
      }

      const cleanText = text.trim().slice(0, 700);
      const isToEnglish = mode === "to-english";

      const prompt = isToEnglish
        ? [
            "Convert this everyday Indian Hinglish (or broken English) sentence into crisp, grammatically accurate spoken English.",
            `Input: "${cleanText}"`,
            "1. `resultText`: Natural everyday spoken English (how someone actually says it smoothly in conversation).",
            "2. `officeEnglish`: Polite, confident workplace/interview English.",
            "3. `hinglishTip`: One short friendly tip in everyday Roman-script Hinglish (NO Devanagari script, NO formal shuddh Hindi words!) highlighting the key grammar/phrase upgrade.",
          ].join("\n")
        : [
            "Convert this English explanation/sentence into simple, natural, everyday 21st-century Roman-script Hinglish (the casual mix young Indians use in WhatsApp & daily speech).",
            `English text: "${cleanText}"`,
            context ? `Context: "${String(context).slice(0, 240)}"` : "",
            "Rules: STRICTLY Roman script (English alphabet only, NEVER Devanagari). Avoid textbook/shuddh Hindi words—keep common English words natural (like meeting, office, grammar, tense, simple, habit, issue).",
            "Return `resultText` as the crisp Hinglish version, `officeEnglish` as empty string, and `hinglishTip` as a super short memory hook in Hinglish (or empty string).",
          ]
            .filter(Boolean)
            .join("\n");

      if (process.env.AI_TEXT_PROVIDER === "openai") {
        const result = await callOpenAIJson(prompt, "Hinglish converter");
        res.json(result);
      } else {
        const interaction = await withGeminiRetry(
          () => ai.interactions.create({
            model: "gemini-helium",
            input: prompt,
            generation_config: { thinking_level: "low" },
            response_format: { type: "text", mime_type: "application/json", schema: HINGLISH_CONVERT_SCHEMA },
            store: false,
          }),
          1,
        );
        const rawText = interaction.output_text?.trim();
        if (!rawText) {
          res.status(502).json({ error: "Hinglish converter returned an empty response." });
          return;
        }
        res.json(JSON.parse(rawText));
      }
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Batched sentence-group grammar report (replaces per-turn audio calls to prevent 429 exhaustion)
  app.post("/api/analyze-session", async (req, res) => {
    try {
      if (process.env.AI_TEXT_PROVIDER !== "openai") requireApiKey();
      const {
        sentences,
        targetAccent = "Indian Neutral",
        feedbackLanguage = "english",
      } = req.body ?? {};

      if (!Array.isArray(sentences) || sentences.length === 0) {
        res.status(400).json({ error: "At least one sentence is required for a report." });
        return;
      }

      const cleaned = sentences
        .slice(0, 20)
        .filter(
          (item): item is { id: string; text: string; partnerContext?: string } =>
            Boolean(item && typeof item.id === "string" && typeof item.text === "string" && item.text.trim()),
        )
        .map((item) => ({
          id: item.id.slice(0, 80),
          text: item.text.trim().slice(0, 400),
          partnerContext:
            typeof item.partnerContext === "string"
              ? item.partnerContext.trim().slice(0, 220)
              : "",
        }));

      if (cleaned.length === 0) {
        res.status(400).json({ error: "No valid spoken sentences found in this group." });
        return;
      }

      const useHinglish = feedbackLanguage === "hinglish";

      const listBlock = cleaned
        .map(
          (s, idx) =>
            `${idx + 1}. id="${s.id}" | learner_said="${s.text}"${
              s.partnerContext ? ` | after_partner_said="${s.partnerContext}"` : ""
            }`,
        )
        .join("\n");

      const prompt = [
        "You are an expert spoken English coach focused on Indian learners where GRAMMAR ACCURACY is the FIRST priority.",
        "Review ALL the learner sentences below from a live spoken conversation transcript. Return one result object for EVERY input `id`—do not skip any sentence.",
        `Target accent reference: ${String(targetAccent).slice(0, 80)}.`,
        "For each sentence:",
        "1. GRAMMAR FIRST: Carefully check verb tense, subject-verb agreement, articles (a/an/the), prepositions, plurals, conditionals, pronouns, and word order. Flag common Indian English slips respectfully: 'from two days' vs 'for two days', stative '-ing' ('I am having a doubt' -> 'I have a question', 'I am knowing' -> 'I know'), 'did you went / didn't knew', 'myself [name]', redundant prepositions ('discuss about', 'revert back', 'return back'), and missing 'the/a/an'.",
        "   - Note: These come from live speech-to-text, so ignore pure punctuation/capitalization quirks; focus on genuine spoken grammar and phrasing mistakes.",
        "   - If a sentence is already grammatically clean, return grammarScore 90-100, grammarIssues: [], and set correctedSentence equal to the clean spoken sentence.",
        "2. PRONUNCIATION TIPS (from text): Pick 0-2 genuinely tricky words inside that sentence where Indian English learners commonly benefit from stress or sound reminders (e.g. /v/ vs /w/, /θ/ vs /t/, silent letters, word stress like comFORTable, deVELopment, caREER, confidence, come). Leave empty if the sentence only has trivial words.",
        "3. `correctedSentence` and `nativeRewrite` MUST always be natural English.",
        useHinglish
          ? "4. FEEDBACK LANGUAGE = HINGLISH: Write `rule`, `explanation`, `coachingNote`, `pronunciationTips[].guidance`, and `chunkSummary` in crisp casual everyday Roman-script Hinglish (never Devanagari script, never textbook shuddh Hindi!). Keep `original`, `corrected`, `correctedSentence`, `nativeRewrite`, and `word` strictly in English."
          : "4. FEEDBACK LANGUAGE = ENGLISH: Write all rules, explanations, notes, guidance, and summary in clear encouraging plain English.",
        "",
        "Sentences to review:",
        listBlock,
      ].join("\n");

      if (process.env.AI_TEXT_PROVIDER === "openai") {
        const result = await callOpenAIJson(prompt, "Session report");
        res.json(result);
      } else {
        const interaction = await withGeminiRetry(
          () => ai.interactions.create({
            model: "gemini-helium",
            input: prompt,
            generation_config: { thinking_level: "low" },
            response_format: { type: "text", mime_type: "application/json", schema: SESSION_REPORT_SCHEMA },
            store: false,
          }),
          2,
        );
        const rawText = interaction.output_text?.trim();
        if (!rawText) {
          res.status(502).json({ error: "Session report returned an empty response." });
          return;
        }
        res.json(JSON.parse(rawText));
      }
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  const httpServer = createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (req, socket, head) => {
    const pathname = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`).pathname;
    if (pathname === "/api/live") {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on("connection", (clientWs: WebSocket) => {
    type LiveSession = Awaited<ReturnType<typeof liveAi.live.connect>>;
    let liveSession: LiveSession | null = null;
    let sessionConfig: StartSessionPayload | null = null;
    let rollingTurns: Array<{ speaker: "user" | "partner"; text: string }> = [];
    let weakSpots: Array<{ category: string; count: number; example?: string }> = [];
    let currentUserDraft = "";
    let currentPartnerDraft = "";
    let isClientClosed = false;
    let isRotating = false;
    let rotatePending = false;
    let sessionOpenedAt = 0;
    let isAlive = true;
    let rotateTimer: ReturnType<typeof setTimeout> | null = null;
    let userPaused = false;

    const recordTurn = (speaker: "user" | "partner", raw: string) => {
      const text = raw.trim();
      if (!text) return;
      const last = rollingTurns[rollingTurns.length - 1];
      if (last && last.speaker === speaker && last.text.length < 300) {
        last.text = `${last.text} ${text}`.replace(/\s+/g, " ").trim();
      } else {
        rollingTurns.push({ speaker, text });
      }
      if (rollingTurns.length > 16) {
        rollingTurns = rollingTurns.slice(-16);
      }
    };

    const closeLiveSession = (target: LiveSession | null) => {
      if (!target) return;
      try {
        target.close();
      } catch {
        // ignore close errors
      }
    };

    const clearRotateTimer = () => {
      if (rotateTimer) {
        clearTimeout(rotateTimer);
        rotateTimer = null;
      }
    };

    const heartbeat = setInterval(() => {
      if (!isAlive) {
        clientWs.terminate();
        return;
      }
      isAlive = false;
      try {
        clientWs.ping();
      } catch {
        // ignore
      }
      // Also send lightweight app-level keepalive
      safeJsonSend(clientWs, { type: "pong" });
    }, WS_HEARTBEAT_MS);

    clientWs.on("pong", () => {
      isAlive = true;
    });

    const cleanupAll = () => {
      isClientClosed = true;
      clearInterval(heartbeat);
      clearRotateTimer();
      closeLiveSession(liveSession);
      liveSession = null;
    };

    clientWs.on("close", cleanupAll);
    clientWs.on("error", cleanupAll);

    const openUpstreamSession = async (isSeamlessRotation: boolean) => {
      if (isClientClosed || !sessionConfig || isRotating) return;
      isRotating = true;
      rotatePending = false;
      clearRotateTimer();

      const previousSession = liveSession;
      let createdSession: LiveSession | null = null;

      if (isSeamlessRotation) {
        safeJsonSend(clientWs, { type: "rotating" });
      }

      try {
        requireApiKey();
        const instruction = buildLiveSystemInstruction(
          sessionConfig,
          rollingTurns,
          weakSpots,
        );

        createdSession = await liveAi.live.connect({
          model: "gemini-4-live",
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: sessionConfig.voiceName,
                },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            systemInstruction: instruction,
          },
          callbacks: {
            onopen: () => {
              if (isClientClosed) return;
              sessionOpenedAt = Date.now();
              safeJsonSend(clientWs, {
                type: "ready",
                rotated: isSeamlessRotation,
              });
            },
            onmessage: (message: LiveServerMessage) => {
              if (isClientClosed || liveSession !== createdSession) return;

              // Server warning that this Live connection will expire soon — rotate seamlessly!
              if (message.goAway) {
                rotatePending = true;
              }

              const content = message.serverContent;
              if (!content) return;

              if (content.interrupted) {
                safeJsonSend(clientWs, { type: "interrupted" });
              }

              if (content.inputTranscription?.text) {
                currentUserDraft += content.inputTranscription.text;
                safeJsonSend(clientWs, {
                  type: "inputTranscript",
                  text: content.inputTranscription.text,
                });
              }

              if (content.outputTranscription?.text) {
                if (currentUserDraft.trim()) {
                  recordTurn("user", currentUserDraft);
                  currentUserDraft = "";
                }
                currentPartnerDraft += content.outputTranscription.text;
                safeJsonSend(clientWs, {
                  type: "outputTranscript",
                  text: content.outputTranscription.text,
                });
              }

              for (const part of content.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  safeJsonSend(clientWs, {
                    type: "audio",
                    data: part.inlineData.data,
                  });
                }
              }

              if (content.turnComplete) {
                if (currentUserDraft.trim()) {
                  recordTurn("user", currentUserDraft);
                  currentUserDraft = "";
                }
                if (currentPartnerDraft.trim()) {
                  recordTurn("partner", currentPartnerDraft);
                  currentPartnerDraft = "";
                }
                safeJsonSend(clientWs, { type: "turnComplete" });

                // Rotate cleanly at a natural quiet boundary when approaching session age limit
                if (
                  !userPaused &&
                  (rotatePending || Date.now() - sessionOpenedAt >= SESSION_ROTATE_MS)
                ) {
                  setTimeout(() => {
                    if (!isClientClosed && !userPaused) {
                      void openUpstreamSession(true);
                    }
                  }, 150);
                }
              }
            },
            onerror: (err: unknown) => {
              if (isClientClosed || liveSession !== createdSession) return;
              const formatted = formatGeminiError(err);
              if (formatted.retryable && !userPaused) {
                safeJsonSend(clientWs, { type: "rotating" });
                setTimeout(() => {
                  if (!isClientClosed && !userPaused) {
                    void openUpstreamSession(true);
                  }
                }, 1200);
              } else {
                safeJsonSend(clientWs, { type: "error", message: formatted.message });
              }
            },
            onclose: () => {
              if (isClientClosed || liveSession !== createdSession) return;
              // Unexpected upstream close during a multi-hour talk -> auto-rotate seamlessly!
              if (!userPaused) {
                safeJsonSend(clientWs, { type: "rotating" });
                setTimeout(() => {
                  if (!isClientClosed && !userPaused) {
                    void openUpstreamSession(true);
                  }
                }, 800);
              }
            },
          },
        });

        if (isClientClosed) {
          closeLiveSession(createdSession);
          return;
        }

        // Swap active session pointer cleanly BEFORE closing previous session
        liveSession = createdSession;
        sessionOpenedAt = Date.now();
        closeLiveSession(previousSession);

        // Schedule proactive soft rotation reminder
        rotateTimer = setTimeout(() => {
          rotatePending = true;
        }, SESSION_ROTATE_MS);

        // Only speak an opening greeting when starting a brand-new conversation with no history
        if (!isSeamlessRotation && !sessionConfig.isResume && rollingTurns.length === 0) {
          createdSession.sendRealtimeInput({
            text: `Begin the conversation right now naturally as ${sessionConfig.partnerName}. Open with one warm, realistic first line fitting "${sessionConfig.scenarioTitle}".`,
          });
        }
      } catch (err) {
        const formatted = formatGeminiError(err);
        safeJsonSend(clientWs, { type: "error", message: formatted.message });
      } finally {
        isRotating = false;
      }
    };

    clientWs.on("message", async (rawData) => {
      isAlive = true;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString());
      } catch {
        return;
      }

      if (msg.type === "ping") {
        safeJsonSend(clientWs, { type: "pong" });
        return;
      }

      if (msg.type === "start") {
        if (sessionConfig && liveSession) return;
        userPaused = false;

        const rawTurns = Array.isArray(msg.recentTurns) ? msg.recentTurns : [];
        rollingTurns = rawTurns
          .slice(-14)
          .filter(
            (t): t is { speaker: "user" | "partner"; text: string } =>
              Boolean(t && (t.speaker === "user" || t.speaker === "partner") && typeof t.text === "string"),
          )
          .map((t) => ({ speaker: t.speaker, text: t.text.slice(0, 320) }));

        const rawWeak = Array.isArray(msg.grammarWeakSpots) ? msg.grammarWeakSpots : [];
        weakSpots = rawWeak
          .slice(0, 6)
          .filter(
            (w): w is { category: string; count: number; example?: string } =>
              Boolean(w && typeof w.category === "string" && typeof w.count === "number"),
          );

        sessionConfig = {
          type: "start",
          partnerName: String(msg.partnerName || "Claire Mercer").slice(0, 60),
          partnerRole: String(msg.partnerRole || "Senior Product Lead").slice(0, 80),
          accent: String(msg.accent || "General American").slice(0, 40),
          voiceName: sanitizeVoiceName(typeof msg.voiceName === "string" ? msg.voiceName : undefined),
          scenarioTitle: String(msg.scenarioTitle || "Everyday Conversation").slice(0, 80),
          scenarioBrief: String(msg.scenarioBrief || "").slice(0, 500),
          openingLine: String(
            msg.openingLine || "Hey there—good to talk with you. How's your day going?",
          ).slice(0, 240),
          level: String(msg.level || "Intermediate (B2)").slice(0, 40),
          coachMode:
            msg.coachMode === "natural" || msg.coachMode === "gentle"
              ? msg.coachMode
              : "grammar-first",
          feedbackLanguage: msg.feedbackLanguage === "hinglish" ? "hinglish" : "english",
          isResume: Boolean(msg.isResume),
        };

        await openUpstreamSession(Boolean(msg.isResume));
        return;
      }

      if (msg.type === "updateContext") {
        let contextChanged = false;
        if (Array.isArray(msg.grammarWeakSpots)) {
          weakSpots = msg.grammarWeakSpots
            .slice(0, 6)
            .filter(
              (w): w is { category: string; count: number; example?: string } =>
                Boolean(w && typeof w.category === "string" && typeof w.count === "number"),
            );
          contextChanged = true;
        }
        if (sessionConfig && (msg.feedbackLanguage === "english" || msg.feedbackLanguage === "hinglish")) {
          if (sessionConfig.feedbackLanguage !== msg.feedbackLanguage) {
            sessionConfig.feedbackLanguage = msg.feedbackLanguage;
            contextChanged = true;
          }
        }
        if (sessionConfig && (msg.coachMode === "grammar-first" || msg.coachMode === "gentle" || msg.coachMode === "natural")) {
          if (sessionConfig.coachMode !== msg.coachMode) {
            sessionConfig.coachMode = msg.coachMode;
            contextChanged = true;
          }
        }
        if (contextChanged && liveSession && sessionConfig) {
          const maybeUpdate = (
            liveSession as unknown as {
              sendContextUpdate?: (update: { systemInstruction: string }) => void;
            }
          ).sendContextUpdate;
          if (typeof maybeUpdate === "function") {
            try {
              maybeUpdate.call(liveSession, {
                systemInstruction: buildLiveSystemInstruction(
                  sessionConfig,
                  rollingTurns,
                  weakSpots,
                ),
              });
            } catch {
              // fallback: applies cleanly on next automatic rotation
            }
          }
        }
        return;
      }

      if (msg.type === "pause") {
        userPaused = true;
        clearRotateTimer();
        closeLiveSession(liveSession);
        liveSession = null;
        safeJsonSend(clientWs, { type: "paused" });
        return;
      }

      if (msg.type === "resume") {
        userPaused = false;
        if (!liveSession && sessionConfig) {
          await openUpstreamSession(true);
        }
        return;
      }

      if (!liveSession || isClientClosed || userPaused) return;

      if (msg.type === "audio" && typeof msg.data === "string") {
        try {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: "audio/pcm;rate=16000",
            },
          });
        } catch {
          // ignore transient send error during rotation
        }
        return;
      }

      if (msg.type === "text" && typeof msg.text === "string" && msg.text.trim()) {
        const cleanText = msg.text.trim().slice(0, 600);
        recordTurn("user", cleanText);
        try {
          liveSession.sendRealtimeInput({ text: cleanText });
        } catch {
          // ignore transient error
        }
        return;
      }

      if (msg.type === "endTurn") {
        try {
          liveSession.sendRealtimeInput({ audioStreamEnd: true });
        } catch {
          // ignore
        }
        return;
      }

      if (msg.type === "stop") {
        cleanupAll();
      }
    });
  });

  if (isProduction) {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== "true",
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Cadence server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
