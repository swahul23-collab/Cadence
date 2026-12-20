import { useEffect, useRef } from "react";

interface AcousticWaveProps {
  getUserLevel: () => number;
  getPartnerLevel: () => number;
  isLive: boolean;
  isPaused: boolean;
}

export function AcousticWave({
  getUserLevel,
  getPartnerLevel,
  isLive,
  isPaused,
}: AcousticWaveProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const smoothedUser = useRef(0);
  const smoothedPartner = useRef(0);
  const phase = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let rafId = 0;

    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(100, Math.round(rect.width * dpr));
      const targetH = Math.max(40, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const w = canvas.width;
      const h = canvas.height;
      const midY = h / 2;

      ctx.clearRect(0, 0, w, h);

      const rawUser = isLive && !isPaused ? getUserLevel() : 0;
      const rawPartner = isLive && !isPaused ? getPartnerLevel() : 0;

      smoothedUser.current += (rawUser - smoothedUser.current) * 0.22;
      smoothedPartner.current += (rawPartner - smoothedPartner.current) * 0.24;

      if (!prefersReduced) {
        phase.current += 0.045 + smoothedPartner.current * 0.09 + smoothedUser.current * 0.08;
      }

      const partnerAmp = Math.max(0, smoothedPartner.current);
      const userAmp = Math.max(0, smoothedUser.current);
      const isPartnerSpeaking = partnerAmp > 0.04 && partnerAmp >= userAmp * 0.9;
      const isUserSpeaking = userAmp > 0.04 && !isPartnerSpeaking;

      const idleAmp = isLive && !isPaused ? h * 0.05 : h * 0.02;
      const activeAmp = isPartnerSpeaking
        ? h * (0.1 + partnerAmp * 0.36)
        : isUserSpeaking
          ? h * (0.1 + userAmp * 0.36)
          : idleAmp;

      // Baseline hairline
      ctx.beginPath();
      ctx.strokeStyle = "#E6E3DC";
      ctx.lineWidth = Math.max(1, dpr * 0.8);
      ctx.moveTo(0, midY);
      ctx.lineTo(w, midY);
      ctx.stroke();

      // Secondary subtle harmonic
      const barCount = 48;
      const gap = w / (barCount + 1);
      const barWidth = Math.max(2 * dpr, gap * 0.44);

      for (let i = 0; i < barCount; i++) {
        const norm = (i / (barCount - 1)) * 2 - 1; // -1..1
        const envelope = Math.pow(Math.max(0, 1 - norm * norm), 1.45);
        const wave1 = Math.sin(phase.current + i * 0.38);
        const wave2 = Math.cos(phase.current * 0.7 - i * 0.24) * 0.45;
        const mag = (0.35 + Math.abs(wave1 + wave2) * 0.55) * activeAmp * envelope;
        const minH = (isLive && !isPaused ? 2.5 : 1.5) * dpr;
        const barH = Math.max(minH, mag * 2);

        const x = gap * (i + 1) - barWidth / 2;
        const y = midY - barH / 2;

        if (isPartnerSpeaking) {
          ctx.fillStyle = `rgba(20, 20, 19, ${0.28 + envelope * 0.62})`;
        } else if (isUserSpeaking) {
          ctx.fillStyle = `rgba(29, 78, 216, ${0.32 + envelope * 0.6})`;
        } else if (isPaused) {
          ctx.fillStyle = "rgba(120, 113, 108, 0.25)";
        } else {
          ctx.fillStyle = "rgba(120, 113, 108, 0.35)";
        }

        const r = Math.min(barWidth / 2, barH / 2);
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, r);
        ctx.fill();
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [getUserLevel, getPartnerLevel, isLive, isPaused]);

  return (
    <canvas
      ref={canvasRef}
      aria-label="Live audio activity waveform"
      className="h-14 w-full block"
    />
  );
}
