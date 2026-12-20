import { useCallback, useState } from "react";
import { PARTNERS } from "./data/partners.ts";
import type {
  GrammarWeakSpot,
  NavView,
  Partner,
  PracticeSessionRecord,
  SavedSentenceNote,
  Scenario,
} from "./types.ts";
import {
  clearSentenceNotes,
  clearSessions,
  loadPrefs,
  loadSentenceNotes,
  loadSessions,
  loadWeakSpots,
  savePrefs,
  saveSentenceNote,
  saveSession,
  saveWeakSpots,
  updateSentenceNoteHinglish,
  type StudioPrefs,
} from "./lib/storage.ts";
import { PartnersView } from "./components/PartnersView.tsx";
import { LiveStudio } from "./components/LiveStudio.tsx";
import { ShadowingView } from "./components/ShadowingView.tsx";
import { ProgressView } from "./components/ProgressView.tsx";

export default function App() {
  const [view, setView] = useState<NavView>("partners");
  const [selectedPartner, setSelectedPartner] = useState<Partner>(PARTNERS[0]);
  const [selectedScenario, setSelectedScenario] = useState<Scenario>(PARTNERS[0].scenarios[0]);
  const [autoStartStudio, setAutoStartStudio] = useState(false);

  const [prefs, setPrefs] = useState<StudioPrefs>(() => loadPrefs());
  const [sessions, setSessions] = useState<PracticeSessionRecord[]>(() => loadSessions());
  const [weakSpots, setWeakSpots] = useState<GrammarWeakSpot[]>(() => loadWeakSpots());
  const [sentenceNotes, setSentenceNotes] = useState<SavedSentenceNote[]>(() =>
    loadSentenceNotes(),
  );

  const handleStartScenario = useCallback((partner: Partner, scenario: Scenario) => {
    setSelectedPartner(partner);
    setSelectedScenario(scenario);
    setAutoStartStudio(true);
    setView("studio");
    window.scrollTo({ top: 0, behavior: "instant" });
  }, []);

  const handleUpdatePrefs = useCallback((next: StudioPrefs) => {
    setPrefs(next);
    savePrefs(next);
  }, []);

  const handleRecordWeakSpots = useCallback((spots: GrammarWeakSpot[]) => {
    setWeakSpots(spots);
    saveWeakSpots(spots);
  }, []);

  const handleSaveSentenceNote = useCallback((note: SavedSentenceNote) => {
    const next = saveSentenceNote(note);
    setSentenceNotes(next);
  }, []);

  const handleUpdateHinglishNote = useCallback((id: string, hinglishText: string) => {
    const next = updateSentenceNoteHinglish(id, hinglishText);
    setSentenceNotes(next);
  }, []);

  const handleSessionComplete = useCallback((record: PracticeSessionRecord) => {
    const next = saveSession(record);
    setSessions(next);
  }, []);

  const handleClearHistory = useCallback(() => {
    clearSessions();
    clearSentenceNotes();
    setSessions([]);
    setSentenceNotes([]);
  }, []);

  const navItems: Array<{ id: NavView; label: string }> = [
    { id: "partners", label: "Partners" },
    { id: "studio", label: "Studio" },
    { id: "shadowing", label: "Drills" },
    { id: "progress", label: "Progress" },
  ];

  return (
    <div className="min-h-screen bg-[#F7F6F3] text-[#141413]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-[#E6E3DC] bg-[#F7F6F3]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-8 px-6 py-4">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => setView("partners")}
            className="font-display text-xl font-semibold tracking-tight text-[#141413] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cadence
          </button>

          {/* Zone 2: 4 clean single-line navigation links */}
          <nav
            aria-label="Primary navigation"
            className="flex items-center gap-6 overflow-x-auto text-sm font-medium"
          >
            {navItems.map((item) => {
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === "studio") setAutoStartStudio(false);
                    setView(item.id);
                  }}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? "border-[#141413] text-[#141413]"
                      : "border-transparent text-[#57534E] hover:text-[#141413]"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => handleStartScenario(selectedPartner, selectedScenario)}
              className="rounded-lg bg-[#141413] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#292524] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Start Session
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="mx-auto max-w-[1360px] px-6 pt-8">
        {view === "partners" && (
          <PartnersView
            partners={PARTNERS}
            onStartScenario={handleStartScenario}
            onOpenDrills={() => setView("shadowing")}
          />
        )}

        {view === "studio" && (
          <LiveStudio
            key={`${selectedPartner.id}-${selectedScenario.id}`}
            partner={selectedPartner}
            scenario={selectedScenario}
            prefs={prefs}
            weakSpots={weakSpots}
            onUpdatePrefs={handleUpdatePrefs}
            onRecordWeakSpots={handleRecordWeakSpots}
            onSaveSentenceNote={handleSaveSentenceNote}
            onSaveHinglishNote={handleUpdateHinglishNote}
            onSessionComplete={handleSessionComplete}
            onBack={() => setView("partners")}
            autoStart={autoStartStudio}
          />
        )}

        {view === "shadowing" && (
          <ShadowingView
            feedbackLanguage={prefs.feedbackLanguage}
            onToggleFeedbackLanguage={(lang) =>
              handleUpdatePrefs({ ...prefs, feedbackLanguage: lang })
            }
            onSaveSentenceNote={handleSaveSentenceNote}
          />
        )}

        {view === "progress" && (
          <ProgressView
            sessions={sessions}
            weakSpots={weakSpots}
            sentenceNotes={sentenceNotes}
            onClearHistory={handleClearHistory}
            onStartPractice={() => handleStartScenario(selectedPartner, selectedScenario)}
          />
        )}
      </main>
    </div>
  );
}
