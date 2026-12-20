import { useState } from "react";
import { ArrowRight, Mic } from "lucide-react";
import type { Partner, Scenario } from "../types.ts";
import { STUDIO_HERO_IMAGE } from "../data/partners.ts";

interface PartnersViewProps {
  partners: Partner[];
  onStartScenario: (partner: Partner, scenario: Scenario) => void;
  onOpenDrills: () => void;
}

export function PartnersView({
  partners,
  onStartScenario,
  onOpenDrills,
}: PartnersViewProps) {
  const [heroFailed, setHeroFailed] = useState(false);
  const [failedPortraits, setFailedPortraits] = useState<Record<string, boolean>>({});
  const [levelFilter, setLevelFilter] = useState<"All" | "B1–B2" | "B2" | "C1">("All");

  const filteredPartners = partners.map((partner) => ({
    ...partner,
    scenarios:
      levelFilter === "All"
        ? partner.scenarios
        : partner.scenarios.filter((s) => s.level.includes(levelFilter)),
  }));

  return (
    <div className="space-y-20 pb-16">
      {/* Editorial Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch pt-4">
        <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
          <p className="text-sm text-[#57534E] font-medium">
            Built for Indian speakers · Grammar first · Hinglish ready
          </p>
          <h1
            className="font-display font-medium tracking-[-0.02em] text-[#141413] leading-[1.08]"
            style={{ fontSize: "clamp(2.4rem, 4.2vw, 3.6rem)" }}
          >
            Spoken English that corrects your grammar—in English or Hinglish.
          </h1>
          <p className="text-base text-[#57534E] leading-relaxed max-w-[54ch]">
            Practice interviews, client calls, and everyday chai-time conversations with realistic
            partners for hours a day. Every turn fixes grammar first—with everyday Roman-script
            Hinglish explanations whenever you need them, never stiff textbook Hindi.
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-2">
            <button
              type="button"
              onClick={() => onStartScenario(partners[1], partners[1].scenarios[0])}
              className="inline-flex items-center gap-2 rounded-lg bg-[#141413] px-6 py-3 text-sm font-medium text-white transition-colors hover:bg-[#292524] cursor-pointer whitespace-nowrap"
            >
              <Mic className="h-4 w-4" aria-hidden="true" />
              Start a conversation
            </button>
            <button
              type="button"
              onClick={onOpenDrills}
              className="inline-flex items-center gap-1.5 px-3 py-3 text-sm font-medium text-[#141413] underline decoration-[#D6D3CB] underline-offset-4 transition-colors hover:decoration-[#141413] cursor-pointer whitespace-nowrap"
            >
              Hinglish to English drills
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="lg:col-span-6">
          <div className="relative h-full min-h-[280px] lg:min-h-[420px] w-full overflow-hidden rounded-xl bg-[#EAE6DE]">
            {!heroFailed ? (
              <img
                src={STUDIO_HERO_IMAGE}
                alt="Sunlit acoustic recording studio with a matte black condenser microphone on a pale oak desk"
                referrerPolicy="no-referrer"
                onError={() => setHeroFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#EFECE6] to-[#E2DDD3] p-8 text-center">
                <Mic className="h-8 w-8 text-[#57534E] mb-3" aria-hidden="true" />
                <p className="font-display text-lg text-[#141413]">Cadence Acoustic Studio</p>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Quiet Feature Strip (full-width below split) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 border-y border-[#E6E3DC] py-8">
        <div>
          <p className="text-sm font-semibold text-[#141413]">01. Everyday Hinglish mode</p>
          <p className="text-sm text-[#57534E] mt-1.5 leading-relaxed">
            Switch any grammar tip or partner line into casual Roman Hinglish—easy to read, zero textbook Hindi.
          </p>
        </div>
        <div>
          <p className="text-sm font-semibold text-[#141413]">02. Indian grammar traps fixed</p>
          <p className="text-sm text-[#57534E] mt-1.5 leading-relaxed">
            Catches &ldquo;from two days&rdquo;, &ldquo;am having a doubt&rdquo;, &ldquo;revert back&rdquo;, &ldquo;myself&rdquo;, and tense slips gently.
          </p>
        </div>
        <div>
          <p className="text-sm font-semibold text-[#141413]">03. Built for 5+ hour days</p>
          <p className="text-sm text-[#57534E] mt-1.5 leading-relaxed">
            Automatic background connection refresh preserves full context without interrupting long sessions.
          </p>
        </div>
        <div>
          <p className="text-sm font-semibold text-[#141413]">04. Global sound clarity</p>
          <p className="text-sm text-[#57534E] mt-1.5 leading-relaxed">
            Practice /v/ vs /w/, /θ/, and word stress so your English sounds crisp on US and UK calls.
          </p>
        </div>
      </section>

      {/* Partner Directory */}
      <section className="space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-3xl font-medium tracking-tight text-[#141413]">
              Conversation partners
            </h2>
            <p className="text-sm text-[#57534E]">
              Choose a voice, accent, and real-world scenario to enter the live studio.
            </p>
          </div>

          {/* Interactive level filter buttons */}
          <div
            role="tablist"
            aria-label="Filter scenarios by level"
            className="inline-flex items-center gap-1 rounded-lg bg-[#EFECE6] p-1 self-start sm:self-auto"
          >
            {(["All", "B1–B2", "B2", "C1"] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                role="tab"
                aria-selected={levelFilter === lvl}
                onClick={() => setLevelFilter(lvl)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  levelFilter === lvl
                    ? "bg-white text-[#141413] shadow-sm"
                    : "text-[#57534E] hover:text-[#141413]"
                }`}
              >
                {lvl === "All" ? "All levels" : lvl}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {filteredPartners.map((partner) => (
            <article
              key={partner.id}
              className="flex flex-col overflow-hidden rounded-xl border border-[#E6E3DC] bg-white"
            >
              <div className="aspect-[3/4] w-full overflow-hidden bg-[#EFECE6]">
                {!failedPortraits[partner.id] ? (
                  <img
                    src={partner.image}
                    alt={`${partner.name}, ${partner.role} in ${partner.location}`}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedPortraits((prev) => ({ ...prev, [partner.id]: true }))
                    }
                    className="h-full w-full object-cover object-top"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#F0EEE9] to-[#E2DDD3]">
                    <span className="font-display text-3xl text-[#57534E]">
                      {partner.name
                        .split(" ")
                        .map((n) => n[0])
                        .join("")}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex flex-1 flex-col p-5">
                <p className="text-xs text-[#78716C]">
                  {partner.accent} · {partner.location}
                </p>
                <h3 className="font-display text-xl font-medium text-[#141413] mt-1">
                  {partner.name}
                </h3>
                <p className="text-xs text-[#57534E] mt-0.5">{partner.role}</p>
                <p className="text-sm text-[#57534E] leading-relaxed mt-3 flex-1">
                  {partner.bio}
                </p>

                <div className="mt-5 pt-4 border-t border-[#E6E3DC] space-y-2">
                  {partner.scenarios.length > 0 ? (
                    partner.scenarios.map((scenario) => (
                      <button
                        key={scenario.id}
                        type="button"
                        onClick={() => onStartScenario(partner, scenario)}
                        className="group flex w-full items-center justify-between gap-2 rounded-lg py-2 px-2.5 text-left transition-colors hover:bg-[#F7F6F3] cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#141413] truncate">
                            {scenario.title}
                          </p>
                          <p className="text-xs text-[#78716C] truncate">
                            {scenario.focusTag} · {scenario.level}
                          </p>
                        </div>
                        <ArrowRight
                          className="h-4 w-4 shrink-0 text-[#78716C] transition-transform group-hover:translate-x-0.5 group-hover:text-[#141413]"
                          aria-hidden="true"
                        />
                      </button>
                    ))
                  ) : (
                    <p className="text-xs text-[#78716C] py-2">
                      No scenarios match {levelFilter} for {partner.name}.
                    </p>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
