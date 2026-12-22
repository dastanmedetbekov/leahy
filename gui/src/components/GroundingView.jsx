import React, { useState, useEffect } from "react";
import { Wind, Play, Pause, RotateCcw, CheckCircle2, Circle, HeartPulse, ArrowRight } from "lucide-react";
import { useI18n } from "../i18n";

const SENSORY_COUNTS = [5, 4, 3, 2, 1];

export default function GroundingView({ onUnpackThought }) {
  const { t } = useI18n();
  const [protocol, setProtocol] = useState("box"); // box | 478 | 54321
  const [active, setActive] = useState(false);
  const [breath, setBreath] = useState({ phase: "Inhale", countdown: 4, cycles: 0 });
  const [checkedSensory, setCheckedSensory] = useState({});

  const { phase, countdown, cycles } = breath;

  useEffect(() => {
    if (!active || protocol === "54321") return undefined;
    const timer = setInterval(() => {
      setBreath((prev) => {
        if (prev.countdown > 1) {
          return { ...prev, countdown: prev.countdown - 1 };
        }
        if (protocol === "box") {
          if (prev.phase === "Inhale") return { ...prev, phase: "Hold", countdown: 4 };
          if (prev.phase === "Hold") return { ...prev, phase: "Exhale", countdown: 4 };
          if (prev.phase === "Exhale") return { ...prev, phase: "Rest", countdown: 4 };
          return { phase: "Inhale", countdown: 4, cycles: prev.cycles + 1 };
        }
        // 4-7-8
        if (prev.phase === "Inhale") return { ...prev, phase: "Hold", countdown: 7 };
        if (prev.phase === "Hold") return { ...prev, phase: "Exhale", countdown: 8 };
        return { phase: "Inhale", countdown: 4, cycles: prev.cycles + 1 };
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [active, protocol]);

  const switchProtocol = (next) => {
    setProtocol(next);
    setActive(false);
    setBreath({ phase: "Inhale", countdown: 4, cycles: 0 });
  };

  const resetBreath = () => {
    setActive(false);
    setBreath({ phase: "Inhale", countdown: 4, cycles: 0 });
  };

  const toggleSensory = (count) => {
    setCheckedSensory((prev) => ({ ...prev, [count]: !prev[count] }));
  };

  const ringScale = !active
    ? "scale-95"
    : phase === "Inhale" || phase === "Hold"
    ? "scale-110"
    : "scale-90";

  const ringBorderColor = !active
    ? "var(--leahe-accent-border)"
    : phase === "Hold"
    ? "var(--leahe-warm)"
    : "var(--leahe-accent)";

  const phaseLabel = t(`grounding.phases.${active ? phase : "Ready"}`);

  return (
    <div className="max-w-4xl mx-auto space-y-5 min-w-0">
      <div className="leahe-card p-5 sm:p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b leahe-border pb-4">
          <div className="min-w-0">
            <h2 className="text-sm font-bold leahe-text flex items-center gap-2">
              <HeartPulse className="w-4 h-4 leahe-warm-text shrink-0" />
              {t("grounding.title")}
            </h2>
            <p className="text-xs leahe-muted mt-0.5">{t("grounding.subtitle")}</p>
          </div>

          <div className="flex flex-wrap gap-2">
            {[
              { id: "box", label: t("grounding.tabs.box") },
              { id: "478", label: t("grounding.tabs.fourSevenEight") },
              { id: "54321", label: t("grounding.tabs.sensory") },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => switchProtocol(item.id)}
                className={`min-h-[44px] md:min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition ${
                  protocol === item.id ? "leahe-btn-primary" : "leahe-btn-secondary"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {protocol !== "54321" ? (
          <div className="text-center py-6 sm:py-10 space-y-6">
            <div className="relative flex items-center justify-center py-4">
              <div
                style={{
                  borderColor: ringBorderColor,
                  boxShadow: "var(--leahe-shadow-card)",
                }}
                className={`w-48 h-48 sm:w-56 sm:h-56 rounded-full border-4 ${ringScale} transition-all duration-1000 ease-in-out flex flex-col items-center justify-center leahe-recessed`}
              >
                <Wind
                  className={`w-5 h-5 mb-2 ${active ? "leahe-sage-text" : "leahe-muted"}`}
                />
                <div
                  className={`text-4xl sm:text-5xl font-black tabular-nums ${
                    active ? "leahe-text" : "leahe-muted"
                  }`}
                >
                  {countdown}
                </div>
                <div
                  className={`text-xs sm:text-sm font-bold uppercase tracking-widest mt-1 ${
                    active && phase === "Hold" ? "leahe-warm-text" : "leahe-sage-text"
                  }`}
                >
                  {phaseLabel}
                </div>
                <div className="text-[11px] leahe-muted mt-1 font-mono">
                  {t("grounding.cycles", { count: cycles })}
                </div>
              </div>
            </div>

            <p className="text-xs leahe-muted max-w-md mx-auto leading-relaxed">
              {protocol === "box" ? t("grounding.boxDesc") : t("grounding.fourSevenEightDesc")}
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setActive(!active)}
                className="min-h-[44px] md:min-h-[40px] px-6 py-2 rounded-xl text-xs font-semibold leahe-btn-primary transition flex items-center gap-2"
              >
                {active ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {active ? t("grounding.pauseBtn") : t("grounding.startBtn")}
              </button>
              <button
                type="button"
                onClick={resetBreath}
                className="min-h-[44px] md:min-h-[40px] px-4 py-2 rounded-xl text-xs font-medium leahe-btn-secondary flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {t("grounding.resetBtn")}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-bold leahe-text text-sm">{t("grounding.sensoryTitle")}</h3>
                <p className="leahe-muted mt-0.5">{t("grounding.sensoryDesc")}</p>
              </div>
              <button
                type="button"
                onClick={() => setCheckedSensory({})}
                className="min-h-[38px] px-3.5 py-1 rounded-xl leahe-btn-secondary text-[11px] shrink-0"
              >
                {t("grounding.clearChecks")}
              </button>
            </div>

            <div className="space-y-2.5 pt-1">
              {SENSORY_COUNTS.map((count, idx) => {
                const done = !!checkedSensory[count];
                const isWarm = idx % 2 === 1;
                return (
                  <button
                    key={count}
                    type="button"
                    onClick={() => toggleSensory(count)}
                    style={
                      done
                        ? {
                            backgroundColor: "var(--leahe-accent-soft)",
                            border: "1px solid var(--leahe-accent-border)",
                          }
                        : undefined
                    }
                    className={`w-full min-h-[56px] p-4 rounded-2xl text-left flex items-center justify-between gap-3 transition ${
                      done ? "opacity-85" : "leahe-card-recessed hover:opacity-95"
                    }`}
                  >
                    <div className="min-w-0">
                      <span
                        className={`font-bold ${isWarm ? "leahe-warm-text" : "leahe-sage-text"}`}
                      >
                        {t(`grounding.sensoryItems.${count}.label`)}
                      </span>{" "}
                      <span className={done ? "line-through leahe-muted" : "leahe-text"}>
                        {t(`grounding.sensoryItems.${count}.prompt`)}
                      </span>
                    </div>
                    {done ? (
                      <CheckCircle2 className="w-5 h-5 leahe-sage-text shrink-0" />
                    ) : (
                      <Circle className="w-5 h-5 leahe-muted shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {onUnpackThought && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={onUnpackThought}
            className="min-h-[44px] md:min-h-[38px] px-4 py-2 rounded-xl text-xs font-medium leahe-btn-secondary inline-flex items-center gap-2"
          >
            <span>{t("grounding.unpackAfterCalm")}</span>
            <ArrowRight className="w-3.5 h-3.5 leahe-sage-text shrink-0" />
          </button>
        </div>
      )}
    </div>
  );
}
