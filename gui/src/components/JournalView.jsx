import React, { useState, useMemo } from "react";
import { ArrowRight, AlertCircle, Feather, BookOpen, Circle, CheckCircle2 } from "lucide-react";
import { createEntry } from "../api";
import { useI18n } from "../i18n";

const QUICK_EMOTIONS = [
  "Calm",
  "Anxious",
  "Self-critical",
  "Frustrated",
  "Sad",
  "Overwhelmed",
  "Hopeful",
];

function renderEmotionSelectOptions(emotions, translateEmotion, translateEmotionCategory) {
  if (emotions && !Array.isArray(emotions) && typeof emotions === "object") {
    if (emotions.categories) {
      return emotions.categories.map((cat, ci) => (
        <optgroup key={ci} label={translateEmotionCategory(cat.category)}>
          {cat.emotions.map((em, ei) => (
            <option key={ei} value={em}>
              {translateEmotion(em)}
            </option>
          ))}
        </optgroup>
      ));
    }
    return Object.entries(emotions).map(([cat, list]) => (
      <optgroup key={cat} label={translateEmotionCategory(cat)}>
        {(list || []).map((em, ei) => (
          <option key={ei} value={em}>
            {translateEmotion(em)}
          </option>
        ))}
      </optgroup>
    ));
  }
  const fallback =
    Array.isArray(emotions) && emotions.length > 0 ? emotions : QUICK_EMOTIONS;
  return fallback.map((em, i) => {
    const val = typeof em === "string" ? em : em.name;
    return (
      <option key={i} value={val}>
        {translateEmotion(val)}
      </option>
    );
  });
}

export default function JournalView({
  entriesCount = 0,
  emotions,
  pendingActions = [],
  onToggleAction,
  onOpenActions,
  onUnpackThought,
  onQuickCheckinSaved,
  onOpenHistory,
}) {
  const { t, lang, translateEmotion, translateEmotionCategory, formatApiError } = useI18n();

  const [composerText, setComposerText] = useState("");
  const [composerEmotion, setComposerEmotion] = useState("Calm");
  const [composerMood, setComposerMood] = useState(6);
  const [composerError, setComposerError] = useState("");
  const [saving, setSaving] = useState(false);

  const todayFormatted = useMemo(() => {
    try {
      return new Intl.DateTimeFormat(lang === "ru" ? "ru-RU" : "en-US", {
        weekday: "long",
        month: "long",
        day: "numeric",
      }).format(new Date());
    } catch {
      return "";
    }
  }, [lang]);

  const handleQuickSave = async () => {
    if (!composerText.trim()) {
      setComposerError(t("journal.contextRequired"));
      return;
    }
    setComposerError("");
    setSaving(true);
    try {
      const derivedIntensity = Math.max(10, Math.min(100, (11 - composerMood) * 10));
      await createEntry({
        entry_type: "quick",
        initial_mood: composerMood,
        primary_emotion: composerEmotion,
        emotion_intensity_initial: derivedIntensity,
        situation: composerText.trim(),
        tags: [],
      });
      setComposerText("");
      onQuickCheckinSaved?.();
    } catch (err) {
      setComposerError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleUnpack = () => {
    const distressEstimate = Math.max(1, Math.min(10, 11 - composerMood));
    onUnpackThought?.({
      situation: composerText.trim(),
      primary_emotion: composerEmotion,
      distress: distressEstimate,
    });
  };

  const isCustomEmotion = !QUICK_EMOTIONS.includes(composerEmotion);

  return (
    <div className="max-w-xl mx-auto py-2 sm:py-8 space-y-6 min-w-0 animate-fade-in">
      <div className="space-y-1.5">
        {todayFormatted && (
          <div className="text-xs leahe-subtle capitalize">{todayFormatted}</div>
        )}
        <h2 className="leahe-serif text-2xl sm:text-3xl font-semibold leahe-text leading-tight">
          {t("journal.promptTitle")}
        </h2>
      </div>

      {composerError && (
        <div
          role="alert"
          data-testid="quick-checkin-error"
          className="p-3 rounded-xl leahe-pill-warm text-xs font-medium flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{composerError}</span>
        </div>
      )}

      <textarea
        rows={5}
        data-testid="home-composer-input"
        value={composerText}
        onChange={(e) => {
          setComposerText(e.target.value);
          if (composerError) setComposerError("");
        }}
        placeholder={t("journal.composerPlaceholder")}
        className={`w-full p-4 text-[15px] leading-relaxed leahe-input resize-y ${
          composerError ? "leahe-input-error" : ""
        }`}
      />

      {/* Quick Emotion Chips + Optional Full Select */}
      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
        {QUICK_EMOTIONS.map((em) => {
          const active = composerEmotion === em;
          return (
            <button
              key={em}
              type="button"
              onClick={() => setComposerEmotion(em)}
              className={`min-h-[38px] md:min-h-[32px] px-3 py-1 rounded-full text-xs transition ${
                active
                  ? "leahe-pill-sage font-semibold"
                  : "leahe-btn-secondary leahe-muted"
              }`}
            >
              {translateEmotion(em)}
            </button>
          );
        })}

        <select
          aria-label={t("quickCheckin.primaryEmotion")}
          value={isCustomEmotion ? composerEmotion : ""}
          onChange={(e) => {
            if (e.target.value) setComposerEmotion(e.target.value);
          }}
          className={`min-h-[38px] md:min-h-[32px] px-2.5 py-1 text-xs rounded-full leahe-input max-w-[160px] ${
            isCustomEmotion ? "leahe-pill-sage font-semibold" : "leahe-muted"
          }`}
        >
          <option value="">{t("journal.moreEmotions")}</option>
          {renderEmotionSelectOptions(emotions, translateEmotion, translateEmotionCategory)}
        </select>
      </div>

      {/* Single Clean Feeling Scale */}
      <div className="space-y-2 pt-1">
        <div className="flex items-baseline justify-between gap-2">
          <label
            htmlFor="home-feeling-range"
            className="text-xs leahe-muted"
          >
            {t("journal.feelingScale")}
          </label>
          <span className="text-sm font-semibold leahe-sage-text font-mono">
            {composerMood}/10
          </span>
        </div>
        <input
          id="home-feeling-range"
          type="range"
          min="1"
          max="10"
          value={composerMood}
          onChange={(e) => setComposerMood(Number(e.target.value))}
          className="w-full h-7 leahe-range-sage"
        />
      </div>

      {/* Two Clear Actions */}
      <div className="flex flex-wrap items-center gap-2.5 pt-1">
        <button
          type="button"
          data-testid="home-quick-save"
          onClick={handleQuickSave}
          disabled={saving}
          className="min-h-[44px] md:min-h-[38px] px-5 py-2 text-xs font-semibold rounded-xl leahe-btn-primary disabled:opacity-50"
        >
          {saving ? t("common.saving") : t("journal.saveNote")}
        </button>
        <button
          type="button"
          data-testid="home-unpack-btn"
          onClick={handleUnpack}
          className="min-h-[44px] md:min-h-[38px] px-4 py-2 text-xs font-medium rounded-xl leahe-btn-secondary flex items-center gap-1.5"
        >
          <Feather className="w-3.5 h-3.5 leahe-sage-text shrink-0" />
          <span>{t("journal.unpackThought")}</span>
          <ArrowRight className="w-3.5 h-3.5 shrink-0" />
        </button>
      </div>

      {/* Quiet link to Past Entries in Journal (never cluttering Home) */}
      {entriesCount > 0 && (
        <div className="pt-6 border-t leahe-border">
          <button
            type="button"
            data-testid="open-journal-history"
            onClick={onOpenHistory}
            className="min-h-[40px] inline-flex items-center gap-2 text-xs leahe-muted hover:leahe-text transition group"
          >
            <BookOpen className="w-3.5 h-3.5 leahe-subtle shrink-0" />
            <span>{t("journal.viewPastInJournal", { count: entriesCount })}</span>
            <ArrowRight className="w-3.5 h-3.5 leahe-subtle transition-transform group-hover:translate-x-0.5" />
          </button>
        </div>
      )}

      {/* Calm Pending Action Commitments (up to 3 items) */}
      {pendingActions.length > 0 && (
        <section className="pt-5 border-t leahe-border space-y-2.5 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider leahe-subtle">
              {t("journal.pendingActionsTitle")}
            </h3>
            {onOpenActions && (
              <button
                type="button"
                onClick={onOpenActions}
                className="min-h-[36px] md:min-h-[28px] px-2 text-xs leahe-sage-text hover:opacity-80 transition shrink-0"
              >
                {t("journal.pendingActionsViewAll")}
              </button>
            )}
          </div>
          <div className="space-y-1.5">
            {pendingActions.slice(0, 3).map((act) => (
              <button
                key={act.id}
                type="button"
                onClick={() => onToggleAction?.(act)}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl leahe-card-recessed flex items-center gap-2.5 text-left hover:opacity-95 transition min-w-0"
              >
                {act.is_done ? (
                  <CheckCircle2 className="w-4 h-4 leahe-sage-text shrink-0" />
                ) : (
                  <Circle className="w-4 h-4 leahe-subtle shrink-0" />
                )}
                <span className="text-xs leahe-text break-words min-w-0 flex-1">
                  {act.action_text}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
