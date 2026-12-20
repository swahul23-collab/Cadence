# Cadence

Cadence is a spoken-English practice app with conversation partners, shadowing drills, grammar feedback, and progress tracking.

## Requirements

- Node.js 22 or newer
- npm
- An OpenAI API key for OpenAI text feedback
- A Gemini API key for the existing live voice, pronunciation-audio analysis, and text-to-speech features

## Setup

1. Install dependencies: `npm install`
2. Copy `.env.example` to `.env` (or `.env.local`).
3. Set `OPENAI_API_KEY` and keep `AI_TEXT_PROVIDER=openai` to use OpenAI for Hinglish conversion and session reports.
4. Set `GEMINI_API_KEY` as well; the live voice studio, audio pronunciation analysis, and TTS still use Gemini.
5. Start the app: `npm run dev`

To use Gemini for the text features instead, set `AI_TEXT_PROVIDER=gemini` or remove that setting.

## Build

- `npm run lint` — TypeScript check
- `npm run build` — production frontend build
- `npm start` — start the server in production mode

API keys are read by the server only. Do not put either key in frontend code or a `VITE_` environment variable.
