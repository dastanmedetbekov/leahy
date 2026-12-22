import React, { useState } from "react";
import {
  Search,
  ArrowRight,
  Trash2,
  X,
  SlidersHorizontal,
  Feather,
} from "lucide-react";
import { useI18n } from "../i18n";

export default function JournalHistoryView({
  entries,
  totalEntries = 0,
  hasMore = false,
  onLoadMore,
  distortions,
  searchQuery,
  setSearchQuery,
  distortionFilter,
  setDistortionFilter,
  onSelectEntry,
  onRequestDeleteEntry,
  onWriteFirst,
}) {
  const {
    t,
    translateDistortionName,
    translateEmotion,
    translateEntryType,
  } = useI18n();

  const [showFilters, setShowFilters] = useState(
    Boolean(searchQuery || distortionFilter)
  );
  const [entryTypeFilter, setEntryTypeFilter] = useState("all");
  const [sortBy, setSortBy] = useState("newest");

  const matchesCategory = (e, cat) => {
    if (cat === "cbt_record") return e.entry_type === "cbt_record";
    if (cat === "decat") {
      return (
        e.technique_used === "what_if_decatastrophize" ||
        e.situation?.includes("Decatastrophizing") ||
        (e.distortions?.some((d) => String(d).toLowerCase().includes("catastrophiz")) &&
          e.alternative_thought?.includes("Worst Case"))
      );
    }
    if (cat === "win") {
      return (
        e.entry_type === "credit" ||
        e.situation?.includes("Positive Data Log") ||
        e.primary_emotion === "Accomplished"
      );
    }
    if (cat === "quick") {
      return e.entry_type === "quick" && !matchesCategory(e, "win");
    }
    return true;
  };

  const filteredEntries = (entries || []).filter((e) => matchesCategory(e, entryTypeFilter));

  const sortedEntries = [...filteredEntries].sort((a, b) => {
    if (sortBy === "oldest") return (a.timestamp || "").localeCompare(b.timestamp || "");
    if (sortBy === "lowest_mood") return (a.initial_mood || 5) - (b.initial_mood || 5);
    if (sortBy === "highest_relief") {
      const reliefA = (a.final_mood ?? a.initial_mood) - a.initial_mood;
      const reliefB = (b.final_mood ?? b.initial_mood) - b.initial_mood;
      return reliefB - reliefA;
    }
    return (b.timestamp || "").localeCompare(a.timestamp || "");
  });

  const cbtCount = entries.filter((e) => matchesCategory(e, "cbt_record")).length;
  const quickCount = entries.filter((e) => matchesCategory(e, "quick")).length;
  const decatCount = entries.filter((e) => matchesCategory(e, "decat")).length;
  const winCount = entries.filter((e) => matchesCategory(e, "win")).length;

  const filterPills = [
    { id: "all", label: t("journal.filters.all", { count: entries.length }) },
    { id: "cbt_record", label: t("journal.filters.cbt", { count: cbtCount }) },
    { id: "quick", label: t("journal.filters.quick", { count: quickCount }) },
    { id: "decat", label: t("journal.filters.decat", { count: decatCount }) },
    { id: "win", label: t("journal.filters.wins", { count: winCount }) },
  ];

  const hasActiveFilter = Boolean(
    searchQuery || distortionFilter || entryTypeFilter !== "all" || sortBy !== "newest"
  );

  const resetAllFilters = () => {
    setSearchQuery("");
    setDistortionFilter("");
    setEntryTypeFilter("all");
    setSortBy("newest");
  };

  return (
    <div className="max-w-2xl mx-auto py-2 sm:py-4 space-y-6 min-w-0 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b leahe-border">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <h2 className="leahe-serif text-2xl sm:text-3xl font-semibold leahe-text">
            {t("nav.journal")}
          </h2>
          {entries.length > 0 && (
            <span className="text-xs font-mono leahe-subtle">{entries.length}</span>
          )}
        </div>

        <button
          type="button"
          data-testid="toggle-journal-filters"
          onClick={() => setShowFilters((v) => !v)}
          className={`min-h-[40px] md:min-h-[32px] px-3 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition shrink-0 ${
            showFilters || hasActiveFilter
              ? "leahe-pill-sage"
              : "leahe-btn-secondary leahe-muted"
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
          <span>
            {showFilters ? t("journal.hideFilters") : t("journal.filterToggle")}
          </span>
        </button>
      </div>

      {showFilters && (
        <div className="leahe-card-recessed p-3.5 space-y-3 animate-fade-in">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="flex items-center gap-2 flex-1 min-w-0 leahe-input px-3 min-h-[40px] md:min-h-[34px]">
              <Search className="w-3.5 h-3.5 leahe-muted shrink-0" />
              <input
                type="text"
                placeholder={t("journal.searchPlaceholder")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full min-w-0 bg-transparent text-xs leahe-text placeholder:opacity-60 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label={t("journal.clearSearch")}
                  className="p-1 leahe-muted hover:opacity-80"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="min-h-[40px] md:min-h-[34px] text-xs px-3 py-1 leahe-input"
            >
              <option value="newest">{t("journal.sortNewest")}</option>
              <option value="oldest">{t("journal.sortOldest")}</option>
              <option value="lowest_mood">{t("journal.sortLowestMood")}</option>
              <option value="highest_relief">{t("journal.sortHighestRelief")}</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5 min-w-0">
              {filterPills.map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setEntryTypeFilter(pill.id)}
                  className={`min-h-[34px] md:min-h-[28px] px-2.5 py-1 rounded-lg text-[11px] font-medium transition ${
                    entryTypeFilter === pill.id
                      ? "leahe-btn-primary"
                      : "leahe-btn-secondary leahe-muted"
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <select
              value={distortionFilter}
              onChange={(e) => setDistortionFilter(e.target.value)}
              className="min-h-[36px] md:min-h-[28px] text-[11px] px-2.5 py-1 leahe-input max-w-full sm:max-w-[220px]"
            >
              <option value="">
                {t("journal.allDistortions", { count: distortions.length })}
              </option>
              {distortions.map((d) => (
                <option key={d.code} value={d.code}>
                  {translateDistortionName(d.name)}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {sortedEntries.length === 0 ? (
        <div className="py-12 text-center space-y-3">
          <h3 className="leahe-serif text-lg font-medium leahe-text">
            {hasActiveFilter ? t("journal.noMatchesTitle") : t("journal.emptyTitle")}
          </h3>
          <p className="text-[13px] leahe-muted max-w-md mx-auto leading-relaxed">
            {hasActiveFilter ? t("journal.noMatchesDesc") : t("journal.emptyNote")}
          </p>
          {hasActiveFilter ? (
            <div className="pt-1">
              <button
                type="button"
                onClick={resetAllFilters}
                className="min-h-[42px] md:min-h-[36px] px-4 py-2 rounded-xl text-xs font-medium leahe-btn-secondary inline-flex items-center gap-1.5"
              >
                <X className="w-3.5 h-3.5 leahe-sage-text" />
                <span>{t("journal.resetFilters")}</span>
              </button>
            </div>
          ) : (
            onWriteFirst && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onWriteFirst}
                  className="min-h-[42px] md:min-h-[36px] px-4 py-2 rounded-xl text-xs font-medium leahe-btn-secondary inline-flex items-center gap-1.5"
                >
                  <Feather className="w-3.5 h-3.5 leahe-sage-text" />
                  <span>{t("journal.writeFirstCta")}</span>
                </button>
              </div>
            )
          )}
        </div>
      ) : (
        <div>
          {sortedEntries.map((entry, idx) => {
            const moodShift =
              entry.final_mood !== null && entry.final_mood !== undefined
                ? entry.final_mood - entry.initial_mood
                : null;
            const isCbt = entry.entry_type === "cbt_record";

            return (
              <div
                key={entry.id}
                className={idx > 0 ? "border-t leahe-border py-1" : "py-1"}
              >
                <article
                  onClick={() => onSelectEntry(entry)}
                  className="group py-4 cursor-pointer transition hover:bg-[var(--leahe-recessed)]/50 -mx-3 px-3 rounded-xl space-y-2 min-w-0"
                >
                  <div className="flex items-center justify-between gap-2 text-xs leahe-subtle">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="font-mono">
                        {entry.timestamp?.slice(0, 16).replace("T", " ")}
                      </span>
                      {entry.primary_emotion && (
                        <>
                          <span>·</span>
                          <span className="leahe-muted font-medium">
                            {translateEmotion(entry.primary_emotion)}
                          </span>
                        </>
                      )}
                      <span>·</span>
                      <span className={isCbt ? "leahe-sage-text font-medium" : "leahe-subtle"}>
                        {translateEntryType(entry.entry_type)}
                      </span>
                    </div>

                    <button
                      type="button"
                      aria-label={t("journal.deleteAria")}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRequestDeleteEntry(entry);
                      }}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg leahe-muted hover:opacity-80 transition md:opacity-0 md:group-hover:opacity-100 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5 leahe-warm-text" />
                    </button>
                  </div>

                  {entry.automatic_thought ? (
                    <div className="space-y-1.5">
                      {entry.situation && (
                        <p className="text-[13px] leahe-muted line-clamp-1">
                          {entry.situation}
                        </p>
                      )}
                      <p className="leahe-serif text-[16px] leahe-text leading-snug break-words">
                        &ldquo;{entry.automatic_thought}&rdquo;
                      </p>
                      {entry.alternative_thought && (
                        <p className="text-[13px] leahe-sage-text line-clamp-2 leading-relaxed break-words">
                          {entry.alternative_thought}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-[15px] leahe-text leading-relaxed break-words">
                      {entry.situation || t("journal.checkinFallback")}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      {entry.distortions?.slice(0, 2).map((d, dIdx) => (
                        <span
                          key={dIdx}
                          className="text-[11px] px-2 py-0.5 rounded-md leahe-pill-warm truncate max-w-full"
                        >
                          {translateDistortionName(d)}
                        </span>
                      ))}
                      {entry.distortions?.length > 2 && (
                        <span className="text-[11px] leahe-subtle">
                          +{entry.distortions.length - 2}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 text-xs font-mono leahe-muted shrink-0">
                      <span
                        className={
                          entry.initial_mood <= 3 ? "leahe-warm-text font-semibold" : ""
                        }
                      >
                        {entry.initial_mood}/10
                      </span>
                      {entry.final_mood !== null && entry.final_mood !== undefined && (
                        <>
                          <ArrowRight className="w-3 h-3 leahe-subtle" />
                          <span className="leahe-sage-text font-semibold">
                            {entry.final_mood}/10
                          </span>
                          {moodShift !== null && moodShift !== 0 && (
                            <span className={moodShift > 0 ? "leahe-sage-text" : "leahe-warm-text"}>
                              ({moodShift > 0 ? `+${moodShift}` : moodShift})
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </article>
              </div>
            );
          })}
          {hasMore && onLoadMore && (
            <div className="pt-4 text-center">
              <button
                type="button"
                onClick={onLoadMore}
                className="min-h-[44px] md:min-h-[36px] px-5 py-2 rounded-xl text-xs font-medium leahe-btn-secondary"
              >
                {t("journal.loadMore", { shown: entries.length, total: totalEntries || entries.length })}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
