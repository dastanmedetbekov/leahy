import React, { useState } from "react";
import {
  TrendingUp,
  Activity,
  Flame,
  ShieldCheck,
  Target,
  BarChart3,
  Award,
} from "lucide-react";
import { useI18n } from "../i18n";

function MoodTimelineChart({ entries }) {
  const { t, translateEmotion } = useI18n();
  const [hoveredIdx, setHoveredIdx] = useState(null);

  const chronological = [...(entries || [])]
    .sort((a, b) => (a.timestamp || "").localeCompare(b.timestamp || ""))
    .slice(-18);

  if (chronological.length === 0) {
    return (
      <div className="p-8 text-center text-xs leahe-muted leahe-card-recessed">
        {t("stats.timelineEmpty")}
      </div>
    );
  }

  const width = 760;
  const height = 240;
  const padL = 36;
  const padR = 20;
  const padT = 20;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xFor = (idx) => {
    if (chronological.length === 1) return padL + plotW / 2;
    return padL + (idx / (chronological.length - 1)) * plotW;
  };
  const yFor = (mood) => {
    const clamped = Math.max(1, Math.min(10, Number(mood) || 5));
    return padT + ((10 - clamped) / 9) * plotH;
  };

  const initialPoints = chronological.map((e, i) => `${xFor(i)},${yFor(e.initial_mood)}`).join(" ");
  const cbtFinalPoints = chronological
    .map((e, i) =>
      e.final_mood !== null && e.final_mood !== undefined
        ? { idx: i, x: xFor(i), y: yFor(e.final_mood), val: e.final_mood }
        : null
    )
    .filter(Boolean);

  const postPath =
    cbtFinalPoints.length > 1
      ? cbtFinalPoints.map((p, k) => `${k === 0 ? "M" : "L"}${p.x},${p.y}`).join(" ")
      : "";

  const activeEntry = hoveredIdx !== null ? chronological[hoveredIdx] : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5 leahe-muted">
            <span
              className="w-2.5 h-2.5 rounded-full"
              style={{ backgroundColor: "var(--leahe-warm)" }}
            />
            {t("stats.legendPre")}
          </span>
          <span className="flex items-center gap-1.5 leahe-muted">
            <span
              className="w-2.5 h-2.5 rounded-full"
              style={{ backgroundColor: "var(--leahe-accent)" }}
            />
            {t("stats.legendPost")}
          </span>
        </div>
        {activeEntry && (
          <div className="text-[11px] leahe-card-recessed px-2.5 py-1 font-mono leahe-text">
            {activeEntry.timestamp?.slice(0, 10)} |{" "}
            {translateEmotion(activeEntry.primary_emotion)}:{" "}
            <span className="leahe-warm-text">{activeEntry.initial_mood}/10</span>
            {activeEntry.final_mood !== null && activeEntry.final_mood !== undefined && (
              <>
                {" -> "}
                <span className="leahe-sage-text">{activeEntry.final_mood}/10</span>
              </>
            )}
          </div>
        )}
      </div>

      <div className="w-full overflow-hidden">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto max-h-[260px] select-none"
          role="img"
          aria-label={t("stats.timelineTitle")}
        >
          {/* Horizontal gridlines 2, 4, 6, 8, 10 */}
          {[2, 4, 6, 8, 10].map((lvl) => {
            const y = yFor(lvl);
            return (
              <g key={lvl}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="var(--leahe-border-strong)"
                  strokeDasharray="3 3"
                />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  fontSize="10"
                  fill="var(--leahe-text-subtle)"
                >
                  {lvl}
                </text>
              </g>
            );
          })}

          {/* Vertical pre -> post shift connectors */}
          {chronological.map((e, i) => {
            if (e.final_mood === null || e.final_mood === undefined) return null;
            return (
              <line
                key={`shift-${e.id || i}`}
                x1={xFor(i)}
                y1={yFor(e.initial_mood)}
                x2={xFor(i)}
                y2={yFor(e.final_mood)}
                stroke="var(--leahe-accent)"
                strokeOpacity="0.45"
                strokeWidth="2"
                strokeDasharray="3 2"
              />
            );
          })}

          {/* Initial Mood Line (Warm Peach) */}
          {chronological.length > 1 && (
            <polyline
              fill="none"
              stroke="var(--leahe-warm)"
              strokeWidth="2.4"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={initialPoints}
            />
          )}

          {/* Post Mood Line (Soft Sage) */}
          {postPath && (
            <path
              d={postPath}
              fill="none"
              stroke="var(--leahe-accent)"
              strokeWidth="2.6"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}

          {/* Data Nodes + Date Labels */}
          {chronological.map((e, i) => {
            const x = xFor(i);
            const yInit = yFor(e.initial_mood);
            const hasFinal = e.final_mood !== null && e.final_mood !== undefined;
            const yFinal = hasFinal ? yFor(e.final_mood) : null;
            const showDate =
              i === 0 ||
              i === chronological.length - 1 ||
              chronological.length <= 8 ||
              i % 3 === 0;

            return (
              <g
                key={e.id || i}
                onMouseEnter={() => setHoveredIdx(i)}
                onClick={() => setHoveredIdx(i)}
                className="cursor-pointer"
              >
                <circle
                  cx={x}
                  cy={yInit}
                  r={14}
                  fill="transparent"
                />
                <circle
                  cx={x}
                  cy={yInit}
                  r={hoveredIdx === i ? 6 : 4.5}
                  fill="var(--leahe-warm)"
                  stroke="var(--leahe-surface)"
                  strokeWidth="1.5"
                />
                {hasFinal && (
                  <>
                    <circle
                      cx={x}
                      cy={yFinal}
                      r={14}
                      fill="transparent"
                    />
                    <circle
                      cx={x}
                      cy={yFinal}
                      r={hoveredIdx === i ? 6.5 : 5}
                      fill="var(--leahe-accent)"
                      stroke="var(--leahe-surface)"
                      strokeWidth="1.5"
                    />
                  </>
                )}
                {showDate && (
                  <text
                    x={x}
                    y={height - 10}
                    textAnchor="middle"
                    fontSize="10"
                    fill="var(--leahe-text-subtle)"
                  >
                    {e.timestamp?.slice(5, 10)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export default function StatsDashboardView({ stats, entries, experiments, ladders }) {
  const { t, translateDistortionName, translateMethod } = useI18n();

  const totalEntries = stats?.total_entries || 0;
  const avgMood = stats?.avg_mood ? Number(stats.avg_mood).toFixed(1) : t("common.na");
  const avgDelta =
    stats?.avg_mood_delta !== null && stats?.avg_mood_delta !== undefined
      ? `${stats.avg_mood_delta >= 0 ? "+" : ""}${Number(stats.avg_mood_delta).toFixed(1)}`
      : t("common.na");
  const avgRelief =
    stats?.avg_relief_percent !== null && stats?.avg_relief_percent !== undefined
      ? `${stats.avg_relief_percent > 0 ? "+" : ""}${Math.round(stats.avg_relief_percent)}%`
      : t("common.na");
  const improvementRate =
    stats?.improvement_rate !== undefined ? `${Math.round(stats.improvement_rate)}%` : "0%";

  const completedExp = (experiments || []).filter((e) => e.is_completed);
  const disprovenExp = completedExp.filter((e) => !e.fear_realized);
  const disconfirmationRate =
    completedExp.length > 0 ? Math.round((disprovenExp.length / completedExp.length) * 100) : null;

  const allSteps = (ladders || []).flatMap((l) => l.steps || []);
  const masteredSteps = allSteps.filter((s) => s.is_mastered).length;

  const distortions = stats?.distortions || [];
  const techniques = stats?.techniques || [];
  const maxDistCount = distortions.length > 0 ? Math.max(...distortions.map((d) => d.count)) : 1;

  if (totalEntries === 0 && (!experiments || experiments.length === 0)) {
    return (
      <div className="max-w-4xl mx-auto leahe-card p-8 sm:p-12 text-center space-y-4">
        <div
          className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto"
          style={{
            backgroundColor: "var(--leahe-accent-soft)",
            color: "var(--leahe-accent)",
          }}
        >
          <BarChart3 className="w-7 h-7" />
        </div>
        <h3 className="text-base font-bold leahe-text">{t("stats.emptyTitle")}</h3>
        <p className="text-xs leahe-muted max-w-md mx-auto leading-relaxed">
          {t("stats.emptyDesc")}
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-5 min-w-0">
      {/* KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="leahe-card p-4 sm:p-5 min-w-0">
          <div className="flex items-center justify-between text-[11px] leahe-muted">
            <span>{t("stats.totalRecords")}</span>
            <Activity className="w-4 h-4 leahe-sage-text shrink-0" />
          </div>
          <div className="text-2xl font-bold leahe-text mt-1">{totalEntries}</div>
          <div className="text-[11px] leahe-muted mt-1">
            {t("stats.recordsSplit", {
              cbt: stats?.cbt_entries_count || 0,
              quick: stats?.quick_entries_count || 0,
            })}
          </div>
        </div>

        <div className="leahe-card p-4 sm:p-5 min-w-0">
          <div className="flex items-center justify-between text-[11px] leahe-muted">
            <span>{t("stats.avgMoodShift")}</span>
            <TrendingUp className="w-4 h-4 leahe-sage-text shrink-0" />
          </div>
          <div className="text-2xl font-bold leahe-sage-text mt-1">{avgDelta}</div>
          <div className="text-[11px] leahe-muted mt-1">
            {t("stats.baselineSummary", { avg: avgMood, rate: improvementRate })}
          </div>
        </div>

        <div className="leahe-card p-4 sm:p-5 min-w-0">
          <div className="flex items-center justify-between text-[11px] leahe-muted">
            <span>{t("stats.distressRelief")}</span>
            <ShieldCheck className="w-4 h-4 leahe-sage-text shrink-0" />
          </div>
          <div className="text-2xl font-bold leahe-sage-text mt-1">{avgRelief}</div>
          <div className="text-[11px] leahe-muted mt-1">{t("stats.distressReliefSub")}</div>
        </div>

        <div className="leahe-card p-4 sm:p-5 min-w-0">
          <div className="flex items-center justify-between text-[11px] leahe-muted">
            <span>{t("stats.practiceStreak")}</span>
            <Flame className="w-4 h-4 leahe-warm-text shrink-0" />
          </div>
          <div className="text-2xl font-bold leahe-warm-text mt-1">
            {stats?.current_streak || 0} {t("common.days")}
          </div>
          <div className="text-[11px] leahe-muted mt-1">
            {t("stats.bestStreak", { count: stats?.longest_streak || 0 })}
          </div>
        </div>
      </div>

      {/* SVG Mood Pre-vs-Post Timeline */}
      <section className="leahe-card p-5 space-y-4 min-w-0">
        <div>
          <h3 className="text-sm font-bold leahe-text">{t("stats.timelineTitle")}</h3>
          <p className="text-xs leahe-muted">{t("stats.timelineDesc")}</p>
        </div>
        <MoodTimelineChart entries={entries} />
      </section>

      {/* Two-column Analytics Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 min-w-0">
        {/* Distortion Frequency Chart */}
        <section className="leahe-card p-5 space-y-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold leahe-text">{t("stats.distortionTitle")}</h3>
            <span className="text-[11px] leahe-muted shrink-0">
              {t("stats.detectedCount", { count: distortions.length })}
            </span>
          </div>

          {distortions.length === 0 ? (
            <p className="text-xs leahe-muted italic">{t("stats.distortionEmpty")}</p>
          ) : (
            <div className="space-y-3">
              {distortions.slice(0, 7).map((d) => {
                const widthPct = Math.max(8, Math.round((d.count / maxDistCount) * 100));
                return (
                  <div key={d.code} className="space-y-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium leahe-text truncate">
                        {translateDistortionName(d.name)}
                      </span>
                      <span className="font-mono text-[11px] leahe-muted shrink-0">
                        {d.count} ({Math.round(d.percentage)}%)
                      </span>
                    </div>
                    <div className="h-2.5 rounded-full leahe-recessed overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${widthPct}%`,
                          backgroundColor: "var(--leahe-warm)",
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Burns Technique Efficacy & Behavioral Disconfirmation */}
        <div className="space-y-5 min-w-0">
          <section className="leahe-card p-5 space-y-3 min-w-0">
            <h3 className="text-sm font-bold leahe-text flex items-center gap-2">
              <Award className="w-4 h-4 leahe-sage-text" />
              {t("stats.efficacyTitle")}
            </h3>

            {techniques.length === 0 ? (
              <p className="text-xs leahe-muted italic">{t("stats.efficacyEmpty")}</p>
            ) : (
              <div className="space-y-2.5">
                {techniques.map((item) => (
                  <div
                    key={item.code}
                    className="p-3.5 leahe-card-recessed flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold leahe-text truncate">
                        {translateMethod(item.code || item.name)}
                      </div>
                      <div className="text-[11px] leahe-muted">
                        {t("stats.sessionsCount", { count: item.count })}
                      </div>
                    </div>
                    <div className="text-right shrink-0 font-mono">
                      <div className="leahe-sage-text font-bold">
                        {Number(item.avg_mood_delta || 0) > 0 ? "+" : ""}
                        {Number(item.avg_mood_delta || 0).toFixed(1)} {t("stats.moodSuffix")}
                      </div>
                      <div className="text-[10px] leahe-muted">
                        {Math.round(item.avg_distress_relief || 0) >= 0 ? "-" : "+"}
                        {Math.abs(Math.round(item.avg_distress_relief || 0))}% {t("stats.distressSuffix")}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="leahe-card p-5 space-y-3 min-w-0">
            <h3 className="text-sm font-bold leahe-text flex items-center gap-2">
              <Target className="w-4 h-4 leahe-sage-text" />
              {t("stats.behavioralTitle")}
            </h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 leahe-card-recessed">
                <span className="leahe-muted">{t("stats.fearDisconfirmation")}</span>
                <div className="text-lg font-bold leahe-sage-text mt-0.5">
                  {disconfirmationRate !== null ? `${disconfirmationRate}%` : t("common.na")}
                </div>
                <div className="text-[10px] leahe-muted mt-0.5">
                  {t("stats.fearsDisproven", {
                    disproven: disprovenExp.length,
                    completed: completedExp.length,
                  })}
                </div>
              </div>
              <div className="p-3.5 leahe-card-recessed">
                <span className="leahe-muted">{t("stats.exposureMastery")}</span>
                <div className="text-lg font-bold leahe-warm-text mt-0.5">
                  {masteredSteps}/{allSteps.length}
                </div>
                <div className="text-[10px] leahe-muted mt-0.5">
                  {t("stats.acrossLadders", { count: (ladders || []).length })}
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
