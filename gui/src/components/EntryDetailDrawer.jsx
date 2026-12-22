import React, { useState, useEffect } from "react";
import { X, Trash2, Edit3, Check, ArrowRight, ArrowDown, Sparkles, AlertCircle } from "lucide-react";
import { updateEntry } from "../api";
import { useI18n } from "../i18n";

function renderDrawerEmotionOptions(emotions, translateEmotion, translateEmotionCategory) {
  if (emotions && !Array.isArray(emotions) && typeof emotions === "object") {
    if (Array.isArray(emotions.categories)) {
      return emotions.categories.map((cat, ci) => (
        <optgroup key={ci} label={translateEmotionCategory(cat.category)}>
          {(cat.emotions || []).map((em) => (
            <option key={em} value={em}>
              {translateEmotion(em)}
            </option>
          ))}
        </optgroup>
      ));
    }
    return Object.entries(emotions).map(([cat, list]) => (
      <optgroup key={cat} label={translateEmotionCategory(cat)}>
        {(list || []).map((em) => (
          <option key={em} value={em}>
            {translateEmotion(em)}
          </option>
        ))}
      </optgroup>
    ));
  }
  const fallback = [
    "Calm",
    "Anxious",
    "Sad",
    "Frustrated",
    "Angry",
    "Guilty",
    "Ashamed",
    "Overwhelmed",
    "Hopeful",
    "Accomplished",
    "Neutral",
  ];
  const list = Array.isArray(emotions) && emotions.length > 0 ? emotions : fallback;
  return list.map((em) => {
    const val = typeof em === "string" ? em : em.name;
    return (
      <option key={val} value={val}>
        {translateEmotion(val)}
      </option>
    );
  });
}

export default function EntryDetailDrawer({
  entry,
  distortionsCatalog = [],
  emotions = [],
  showNotification,
  onClose,
  onUpdated,
  onRequestDelete,
}) {
  const {
    t,
    translateEntryType,
    translateEmotion,
    translateEmotionCategory,
    translateDistortionName,
    translateMethod,
    distortionMatches,
    formatApiError,
  } = useI18n();

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [form, setForm] = useState({});

  const isCbtLike = Boolean(
    entry &&
      (entry.entry_type === "cbt_record" ||
        (entry.final_mood !== null && entry.final_mood !== undefined))
  );

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (entry) {
      setEditing(false);
      setSaveError("");
      setForm({
        primary_emotion: entry.primary_emotion || "Neutral",
        situation: entry.situation || "",
        automatic_thought: entry.automatic_thought || "",
        distortions: Array.isArray(entry.distortions) ? [...entry.distortions] : [],
        evidence_for: entry.evidence_for || "",
        evidence_against: entry.evidence_against || "",
        alternative_thought: entry.alternative_thought || "",
        initial_mood: entry.initial_mood ?? 5,
        final_mood: entry.final_mood ?? null,
        belief_initial: entry.belief_initial ?? null,
        belief_final: entry.belief_final ?? null,
        action_plan: entry.action_plan || "",
        tags_text: Array.isArray(entry.tags) ? entry.tags.join(", ") : "",
        notes: entry.notes || "",
      });
    }
  }, [entry]);

  if (!entry) return null;

  const toggleDistortion = (name) => {
    setForm((prev) => {
      const current = Array.isArray(prev.distortions) ? prev.distortions : [];
      const exists = current.some((d) => distortionMatches(d, name));
      return {
        ...prev,
        distortions: exists
          ? current.filter((d) => !distortionMatches(d, name))
          : [...current, name],
      };
    });
  };

  const handleSaveEdit = async () => {
    setSaving(true);
    setSaveError("");
    try {
      const tags = String(form.tags_text || "")
        .split(",")
        .map((s) => s.trim().replace(/^#/, ""))
        .filter(Boolean);
      const payload = {
        ...entry,
        primary_emotion: form.primary_emotion || entry.primary_emotion,
        situation: form.situation,
        automatic_thought: form.automatic_thought,
        distortions: form.distortions,
        evidence_for: form.evidence_for,
        evidence_against: form.evidence_against,
        alternative_thought: form.alternative_thought,
        initial_mood: form.initial_mood,
        action_plan: form.action_plan,
        tags,
        notes: form.notes,
        final_mood: isCbtLike ? form.final_mood ?? entry.final_mood : entry.final_mood ?? null,
        belief_final: isCbtLike ? form.belief_final ?? entry.belief_final : entry.belief_final ?? null,
        belief_initial: isCbtLike ? form.belief_initial ?? entry.belief_initial : entry.belief_initial ?? null,
      };
      await updateEntry(entry.id, payload);
      setEditing(false);
      onUpdated?.();
    } catch (err) {
      const msg = formatApiError(err);
      setSaveError(msg);
      showNotification?.(`${t("drawer.saveFailed")}: ${msg}`, "error");
    } finally {
      setSaving(false);
    }
  };

  let parsedTechDetails = null;
  if (entry.technique_details) {
    try {
      parsedTechDetails =
        typeof entry.technique_details === "string"
          ? JSON.parse(entry.technique_details)
          : entry.technique_details;
    } catch {
      parsedTechDetails = null;
    }
  }

  return (
    <div
      className="fixed inset-0 z-40 backdrop-blur-xs flex justify-end items-end md:items-stretch"
      style={{ backgroundColor: "var(--leahe-scrim)" }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("drawer.ariaLabel")}
        onClick={(e) => e.stopPropagation()}
        style={{ boxShadow: "var(--leahe-shadow-elevated)" }}
        className="w-full md:w-[520px] h-[92vh] md:h-full rounded-t-3xl md:rounded-none md:border-l leahe-surface leahe-border p-5 sm:p-6 overflow-y-auto animate-slide-up md:animate-slide-left flex flex-col justify-between gap-6 leahe-safe-sheet-bottom"
      >
        <div className="space-y-4 min-w-0">
          {/* Header */}
          <div className="flex items-start justify-between gap-3 pb-3 border-b leahe-border">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-semibold uppercase px-2.5 py-0.5 rounded-full leahe-pill-sage">
                  {translateEntryType(entry.entry_type)}
                </span>
                {entry.primary_emotion && (
                  <span className="text-[10px] px-2.5 py-0.5 rounded-full leahe-card-recessed leahe-muted">
                    {translateEmotion(entry.primary_emotion)}
                    {entry.emotion_intensity_initial !== null &&
                      entry.emotion_intensity_initial !== undefined &&
                      ` (${entry.emotion_intensity_initial}%)`}
                  </span>
                )}
                {entry.technique_used && (
                  <span className="text-[10px] px-2.5 py-0.5 rounded-full leahe-pill-warm">
                    {translateMethod(entry.technique_used)}
                  </span>
                )}
              </div>
              <div className="text-xs leahe-muted mt-1.5 font-mono">
                {entry.timestamp?.slice(0, 16).replace("T", " ")}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setEditing(!editing)}
                className={`min-h-[44px] md:min-h-[34px] px-3 py-1 rounded-xl text-xs font-medium transition flex items-center gap-1.5 ${
                  editing ? "leahe-pill-sage" : "leahe-btn-secondary"
                }`}
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>{editing ? t("drawer.viewing") : t("drawer.edit")}</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label={t("drawer.closeAria")}
                className="min-h-[44px] min-w-[44px] md:min-h-[34px] md:min-w-[34px] rounded-xl leahe-muted hover:opacity-80 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {!editing ? (
            <div className="space-y-4">
              {entry.situation && (
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider leahe-subtle mb-1">
                    {t("drawer.situation")}
                  </div>
                  <p className="text-sm leahe-text leading-relaxed break-words">
                    {entry.situation}
                  </p>
                </div>
              )}

              {entry.automatic_thought && (
                <div className="pt-2 border-t leahe-border">
                  <div className="text-[11px] font-semibold uppercase tracking-wider leahe-warm-text mb-1">
                    {t("drawer.automaticThought")}
                  </div>
                  <p className="leahe-serif text-[17px] leahe-text leading-snug break-words border-l-2 leahe-border pl-3.5 py-0.5">
                    &ldquo;{entry.automatic_thought}&rdquo;
                  </p>
                </div>
              )}

              {entry.distortions?.length > 0 && (
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider leahe-warm-text mb-1.5">
                    {t("drawer.distortions")}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {entry.distortions.map((d, i) => (
                      <span
                        key={i}
                        className="text-xs px-2.5 py-1 rounded-xl leahe-pill-warm font-medium"
                      >
                        {translateDistortionName(d)}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {(entry.evidence_for || entry.evidence_against) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {entry.evidence_for && (
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider leahe-muted mb-1">
                        {t("drawer.evidenceFor")}
                      </div>
                      <p className="text-xs leahe-text leahe-card-recessed p-3.5 leading-relaxed break-words">
                        {entry.evidence_for}
                      </p>
                    </div>
                  )}
                  {entry.evidence_against && (
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider leahe-sage-text mb-1">
                        {t("drawer.evidenceAgainst")}
                      </div>
                      <p className="text-xs leahe-text leahe-card-recessed p-3.5 leading-relaxed break-words">
                        {entry.evidence_against}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {parsedTechDetails?.steps?.length > 0 && (
                <div className="leahe-card-recessed p-3.5 space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider leahe-sage-text flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    {parsedTechDetails.method_code
                      ? translateMethod(parsedTechDetails.method_code)
                      : parsedTechDetails.method_name || t("drawer.structuredTechnique")}
                  </div>
                  <div className="space-y-1.5">
                    {parsedTechDetails.steps.map((st, idx) => (
                      <div key={idx} className="text-xs">
                        <span className="leahe-muted font-medium">{st.prompt}: </span>
                        <span className="leahe-text">{st.response}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {parsedTechDetails?.downward_arrow && (
                <div className="leahe-card-recessed p-3.5 space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider leahe-warm-text">
                    {t("studios.fiveStep.downwardArrowTitle")}
                  </div>
                  {Array.isArray(parsedTechDetails.downward_arrow.steps) &&
                  parsedTechDetails.downward_arrow.steps.length > 0 ? (
                    <div className="space-y-2">
                      {parsedTechDetails.downward_arrow.steps.map((st, idx) => (
                        <div key={idx} className="space-y-0.5 text-[13px]">
                          <div className="flex items-center gap-1.5 text-[11px] leahe-subtle">
                            <ArrowDown className="w-3 h-3 leahe-warm-text shrink-0" />
                            <span>{st.prompt}</span>
                          </div>
                          <div className="pl-4 leahe-text font-medium break-words">
                            {st.response}
                            {st.is_core && (
                              <span className="ml-2 text-[10px] px-2 py-0.5 rounded-full leahe-pill-warm">
                                {t("studios.fiveStep.coreMarkedBadge")}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="space-y-1.5 text-[13px]">
                      {parsedTechDetails.downward_arrow.layer_1 && (
                        <div className="flex items-start gap-1.5">
                          <ArrowDown className="w-3.5 h-3.5 leahe-warm-text shrink-0 mt-0.5" />
                          <span className="leahe-text">{parsedTechDetails.downward_arrow.layer_1}</span>
                        </div>
                      )}
                      {parsedTechDetails.downward_arrow.layer_2 && (
                        <div className="flex items-start gap-1.5">
                          <ArrowDown className="w-3.5 h-3.5 leahe-warm-text shrink-0 mt-0.5" />
                          <span className="leahe-text">{parsedTechDetails.downward_arrow.layer_2}</span>
                        </div>
                      )}
                      {parsedTechDetails.downward_arrow.core_schema && (
                        <div className="flex items-start gap-1.5 font-semibold leahe-warm-text">
                          <ArrowDown className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{parsedTechDetails.downward_arrow.core_schema}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {entry.alternative_thought && (
                <div className="pt-2 border-t leahe-border">
                  <div className="text-[11px] font-semibold uppercase tracking-wider leahe-sage-text mb-1">
                    {t("drawer.reframe")}
                  </div>
                  <p
                    className="text-sm leahe-text p-3.5 rounded-xl leading-relaxed break-words"
                    style={{
                      backgroundColor: "var(--leahe-accent-soft)",
                      border: "1px solid var(--leahe-accent-border)",
                    }}
                  >
                    {entry.alternative_thought}
                  </p>
                </div>
              )}

              {entry.action_plan && (
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider leahe-sage-text mb-1">
                    {t("drawer.actionPlan")}
                  </div>
                  <p className="text-xs leahe-text leahe-card-recessed p-3.5">
                    {entry.action_plan}
                  </p>
                </div>
              )}

              {entry.notes && (
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider leahe-muted mb-1">
                    {t("drawer.notesSchema")}
                  </div>
                  <p className="text-xs leahe-text leahe-card-recessed p-3.5 whitespace-pre-wrap">
                    {entry.notes}
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div className="p-3.5 leahe-card-recessed text-xs">
                  <span className="leahe-muted">{t("drawer.initialMood")}</span>
                  <div className="text-base font-bold leahe-text mt-0.5">
                    {entry.initial_mood}/10
                  </div>
                </div>
                <div className="p-3.5 leahe-card-recessed text-xs">
                  <span className="leahe-muted">{t("drawer.finalMood")}</span>
                  <div className="text-base font-bold leahe-sage-text mt-0.5 flex items-center gap-1.5">
                    {entry.final_mood !== null && entry.final_mood !== undefined ? (
                      <>
                        <span>{entry.final_mood}/10</span>
                        {entry.final_mood !== entry.initial_mood && (
                          <span
                            className={`text-xs font-mono flex items-center ${
                              entry.final_mood > entry.initial_mood
                                ? "leahe-sage-text"
                                : "leahe-warm-text"
                            }`}
                          >
                            <ArrowRight className="w-3 h-3 mr-0.5" />
                            {entry.final_mood > entry.initial_mood ? "+" : ""}
                            {entry.final_mood - entry.initial_mood}
                          </span>
                        )}
                      </>
                    ) : (
                      t("common.na")
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3.5 text-xs">
              {saveError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl leahe-pill-warm text-xs font-medium flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{saveError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block leahe-muted mb-1 font-medium">
                    {t("drawer.primaryEmotion")}
                  </label>
                  <select
                    value={form.primary_emotion || "Neutral"}
                    onChange={(e) => setForm({ ...form, primary_emotion: e.target.value })}
                    className="w-full min-h-[44px] md:min-h-[38px] px-3 py-2 leahe-input"
                  >
                    {form.primary_emotion && (
                      <option value={form.primary_emotion}>
                        {translateEmotion(form.primary_emotion)}
                      </option>
                    )}
                    {renderDrawerEmotionOptions(emotions, translateEmotion, translateEmotionCategory)}
                  </select>
                </div>
                <div>
                  <label className="block leahe-muted mb-1">
                    {t("drawer.initialMood")}:{" "}
                    <b className="leahe-text">{form.initial_mood ?? 5}/10</b>
                  </label>
                  <input
                    type="range"
                    min="1"
                    max="10"
                    value={form.initial_mood ?? 5}
                    onChange={(e) => setForm({ ...form, initial_mood: Number(e.target.value) })}
                    className="w-full leahe-range-warm"
                  />
                </div>
              </div>

              <div>
                <label className="block leahe-muted mb-1 font-medium">
                  {t("drawer.situation")}
                </label>
                <textarea
                  rows={2}
                  value={form.situation}
                  onChange={(e) => setForm({ ...form, situation: e.target.value })}
                  className="w-full p-2.5 leahe-input"
                />
              </div>

              <div>
                <label className="block leahe-muted mb-1 font-medium">
                  {t("drawer.automaticThought")}
                </label>
                <textarea
                  rows={2}
                  value={form.automatic_thought}
                  onChange={(e) => setForm({ ...form, automatic_thought: e.target.value })}
                  className="w-full p-2.5 leahe-input"
                />
              </div>

              {distortionsCatalog.length > 0 && (
                <div>
                  <label className="block leahe-muted mb-1 font-medium">
                    {t("drawer.distortions")}
                  </label>
                  <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto p-2.5 leahe-card-recessed">
                    {distortionsCatalog.map((d) => {
                      const active = (form.distortions || []).some((item) =>
                        distortionMatches(item, d.name)
                      );
                      return (
                        <button
                          key={d.code}
                          type="button"
                          onClick={() => toggleDistortion(d.name)}
                          className={`px-2.5 py-1 rounded-xl text-[11px] transition ${
                            active
                              ? "leahe-pill-warm font-semibold"
                              : "leahe-surface leahe-muted"
                          }`}
                        >
                          {translateDistortionName(d.name)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label className="block leahe-muted mb-1 font-medium">
                  {t("drawer.evidenceFor")}
                </label>
                <textarea
                  rows={2}
                  value={form.evidence_for}
                  onChange={(e) => setForm({ ...form, evidence_for: e.target.value })}
                  className="w-full p-2.5 leahe-input"
                />
              </div>

              <div>
                <label className="block leahe-muted mb-1 font-medium">
                  {t("drawer.evidenceAgainst")}
                </label>
                <textarea
                  rows={2}
                  value={form.evidence_against}
                  onChange={(e) => setForm({ ...form, evidence_against: e.target.value })}
                  className="w-full p-2.5 leahe-input"
                />
              </div>

              <div>
                <label className="block leahe-sage-text mb-1 font-medium">
                  {t("drawer.reframe")}
                </label>
                <textarea
                  rows={3}
                  value={form.alternative_thought}
                  onChange={(e) => setForm({ ...form, alternative_thought: e.target.value })}
                  className="w-full p-2.5 leahe-input"
                />
              </div>

              {isCbtLike && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block leahe-muted mb-1">
                      {t("drawer.finalMood")}:{" "}
                      <b className="leahe-sage-text">{form.final_mood ?? entry.initial_mood ?? 5}/10</b>
                    </label>
                    <input
                      type="range"
                      min="1"
                      max="10"
                      value={form.final_mood ?? entry.initial_mood ?? 5}
                      onChange={(e) => setForm({ ...form, final_mood: Number(e.target.value) })}
                      className="w-full leahe-range-sage"
                    />
                  </div>
                  <div>
                    <label className="block leahe-muted mb-1">
                      {t("drawer.reframeBelief")}{" "}
                      <b className="leahe-sage-text">{form.belief_final ?? 80}%</b>
                    </label>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      step="5"
                      value={form.belief_final ?? 80}
                      onChange={(e) => setForm({ ...form, belief_final: Number(e.target.value) })}
                      className="w-full leahe-range-sage"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block leahe-muted mb-1 font-medium">
                  {t("drawer.tags")}
                </label>
                <input
                  type="text"
                  value={form.tags_text || ""}
                  onChange={(e) => setForm({ ...form, tags_text: e.target.value })}
                  placeholder={t("drawer.tagsPlaceholder")}
                  className="w-full min-h-[44px] md:min-h-[38px] px-3 py-2 leahe-input mb-2"
                />
                <label className="block leahe-muted mb-1 font-medium">
                  {t("drawer.actionPlanNotes")}
                </label>
                <input
                  type="text"
                  value={form.action_plan}
                  onChange={(e) => setForm({ ...form, action_plan: e.target.value })}
                  placeholder={t("drawer.nextStepPlaceholder")}
                  className="w-full min-h-[44px] md:min-h-[38px] px-3 py-2 leahe-input mb-2"
                />
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder={t("drawer.notesPlaceholder")}
                  className="w-full p-2.5 leahe-input"
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="pt-4 border-t leahe-border flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onRequestDelete(entry)}
            className="min-h-[44px] md:min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold leahe-pill-warm transition flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" /> {t("common.delete")}
          </button>

          <div className="flex items-center gap-2">
            {editing && (
              <button
                type="button"
                onClick={handleSaveEdit}
                disabled={saving}
                className="min-h-[44px] md:min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold leahe-btn-primary transition flex items-center gap-1.5 disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                {saving ? t("common.saving") : t("drawer.saveChanges")}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] md:min-h-[38px] px-4 py-2 rounded-xl text-xs font-medium leahe-btn-secondary"
            >
              {t("common.close")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
