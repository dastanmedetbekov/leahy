import React, { useState, useEffect } from "react";
import {
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  ArrowDown,
  Eye,
  Compass,
  HelpCircle,
  Plus,
  X,
} from "lucide-react";
import { createEntry, fetchMethods } from "../api";
import { useI18n } from "../i18n";

const REFLECT_EMOTIONS = [
  "Anxious",
  "Self-critical",
  "Sad",
  "Frustrated",
  "Ashamed",
  "Overwhelmed",
  "Guilty",
];

function renderEmotionOptions(emotions, translateEmotion, translateEmotionCategory) {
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
    Array.isArray(emotions) && emotions.length > 0
      ? emotions
      : [
          "Anxious",
          "Worried",
          "Panicked",
          "Sad",
          "Depressed",
          "Hopeless",
          "Angry",
          "Frustrated",
          "Guilty",
          "Ashamed",
          "Calm",
          "Grounded",
          "Confident",
        ];
  return fallback.map((em, i) => {
    const val = typeof em === "string" ? em : em.name;
    return (
      <option key={i} value={val}>
        {translateEmotion(val)}
      </option>
    );
  });
}

export default function CognitiveStudiosView({
  subTab,
  setSubTab,
  distortions,
  emotions,
  methods: propMethods,
  initialDraft,
  onClearDraft,
  showNotification,
  onRecordSaved,
}) {
  const { t } = useI18n();
  const [methods, setMethods] = useState(propMethods || []);

  useEffect(() => {
    if (propMethods && propMethods.length > 0) {
      setMethods(propMethods);
    } else {
      fetchMethods()
        .then((res) => {
          if (Array.isArray(res)) setMethods(res);
        })
        .catch(() => {});
    }
  }, [propMethods]);

  const tabs = [
    { id: "5col", label: t("studios.tabs.fiveStep") },
    { id: "3col", label: t("studios.tabs.threeCol") },
    { id: "decat", label: t("studios.tabs.decat") },
    { id: "wins", label: t("studios.tabs.wins") },
  ];

  return (
    <div className="max-w-2xl mx-auto space-y-6 min-w-0">
      {/* Subtle Editorial Underline Tabs */}
      <div className="flex flex-wrap border-b leahe-border gap-5">
        {tabs.map((tabItem) => {
          const active = subTab === tabItem.id;
          return (
            <button
              key={tabItem.id}
              type="button"
              onClick={() => setSubTab(tabItem.id)}
              style={
                active
                  ? {
                      borderBottom: "2px solid var(--leahe-accent)",
                      color: "var(--leahe-text)",
                    }
                  : undefined
              }
              className={`min-h-[42px] md:min-h-[36px] pb-2.5 px-1 text-[13px] transition ${
                active ? "font-semibold" : "leahe-muted hover:leahe-text"
              }`}
            >
              {tabItem.label}
            </button>
          );
        })}
      </div>

      {subTab === "5col" && (
        <FiveStepStudio
          distortions={distortions}
          emotions={emotions}
          methods={methods}
          initialDraft={initialDraft}
          onClearDraft={onClearDraft}
          showNotification={showNotification}
          onSaved={onRecordSaved}
        />
      )}
      {subTab === "3col" && (
        <ThreeColumnStudio
          distortions={distortions}
          emotions={emotions}
          showNotification={showNotification}
          onSaved={onRecordSaved}
        />
      )}
      {subTab === "decat" && (
        <DecatastrophizingStudio
          showNotification={showNotification}
          onSaved={onRecordSaved}
        />
      )}
      {subTab === "wins" && (
        <WinsStudio
          showNotification={showNotification}
          onSaved={onRecordSaved}
        />
      )}
    </div>
  );
}

const FIVE_STEP_DRAFT_KEY = "leahe_5step_draft_v1";

function loadFiveStepDraft() {
  try {
    const raw = localStorage.getItem(FIVE_STEP_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function defaultFiveStepForm(initialDraft) {
  return {
    situation: initialDraft?.situation || "",
    primary_emotion: initialDraft?.primary_emotion || "Anxious",
    distress_before: initialDraft?.distress ?? 7,
    automatic_thought: "",
    distortions: [],
    evidence_for: "",
    evidence_against: "",
    alternative_thought: "",
    distress_after: initialDraft?.distress ?? 7,
    action_plan: "",
    tags_text: "",
  };
}

// 1. Calm Paper-Minimalist 5-Step Thought Reflection
function FiveStepStudio({
  distortions,
  emotions,
  methods,
  initialDraft,
  onClearDraft,
  showNotification,
  onSaved,
}) {
  const {
    t,
    translateEmotion,
    translateEmotionCategory,
    translateDistortion,
    translateMethod,
    formatApiError,
  } = useI18n();

  const savedDraft = !initialDraft ? loadFiveStepDraft() : null;

  const [step, setStep] = useState(() => {
    const s = Number(savedDraft?.step);
    return s >= 1 && s <= 5 ? s : 1;
  });
  const [form, setForm] = useState(() =>
    savedDraft?.form ? { ...defaultFiveStepForm(null), ...savedDraft.form } : defaultFiveStepForm(initialDraft)
  );
  const [afterTouched, setAfterTouched] = useState(Boolean(savedDraft?.afterTouched));

  // Sync draft when passed from Home composer
  useEffect(() => {
    if (!initialDraft) return;
    setStep(1);
    setForm((prev) => ({
      ...prev,
      situation: initialDraft.situation || prev.situation,
      primary_emotion: initialDraft.primary_emotion || prev.primary_emotion,
      distress_before: initialDraft.distress ?? prev.distress_before,
      distress_after: initialDraft.distress ?? prev.distress_after,
    }));
    setAfterTouched(false);
    onClearDraft?.();
  }, [initialDraft, onClearDraft]);

  // Strict step validation state
  const [stepError, setStepError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});

  // Dynamic step-by-step Downward Arrow (starts with 1 input only)
  const [showDownwardArrow, setShowDownwardArrow] = useState(Boolean(savedDraft?.showDownwardArrow));
  const [arrowSteps, setArrowSteps] = useState(() =>
    Array.isArray(savedDraft?.arrowSteps) && savedDraft.arrowSteps.length > 0 ? savedDraft.arrowSteps : [""]
  );
  const [coreStepIndex, setCoreStepIndex] = useState(
    typeof savedDraft?.coreStepIndex === "number" ? savedDraft.coreStepIndex : null
  );

  const hasDraftText = Boolean(
    form.situation.trim() ||
      form.automatic_thought.trim() ||
      form.evidence_for.trim() ||
      form.evidence_against.trim() ||
      form.alternative_thought.trim() ||
      form.action_plan.trim() ||
      form.tags_text.trim() ||
      arrowSteps.some((s) => s.trim())
  );

  useEffect(() => {
    try {
      if (hasDraftText) {
        localStorage.setItem(
          FIVE_STEP_DRAFT_KEY,
          JSON.stringify({ step, form, afterTouched, showDownwardArrow, arrowSteps, coreStepIndex })
        );
      } else {
        localStorage.removeItem(FIVE_STEP_DRAFT_KEY);
      }
    } catch {}
  }, [hasDraftText, step, form, afterTouched, showDownwardArrow, arrowSteps, coreStepIndex]);

  const handleClearDraft = () => {
    try {
      localStorage.removeItem(FIVE_STEP_DRAFT_KEY);
    } catch {}
    setStep(1);
    setForm(defaultFiveStepForm(null));
    setAfterTouched(false);
    setShowDownwardArrow(false);
    setArrowSteps([""]);
    setCoreStepIndex(null);
    setStepError("");
    setFieldErrors({});
  };

  // Collapsed optional helpers in Step 4 & Step 5
  const [showEvidenceFor, setShowEvidenceFor] = useState(false);
  const [showSocratic, setShowSocratic] = useState(false);
  const [showBurnsHelper, setShowBurnsHelper] = useState(false);
  const [selectedMethodCode, setSelectedMethodCode] = useState("double_standard");
  const [methodResponses, setMethodResponses] = useState({});

  // Honest self-check (no fake 0-100 score)
  const [selfCheck, setSelfCheck] = useState({
    believable: false,
    factual: false,
    direct: false,
  });
  const [showExtras, setShowExtras] = useState(false);
  const [defusionAck, setDefusionAck] = useState(false);
  const [saving, setSaving] = useState(false);

  const selectedMethodRaw = methods.find((m) => m.code === selectedMethodCode) || null;
  const selectedMethod = selectedMethodRaw ? translateMethod(selectedMethodRaw) : null;

  const arrowPromptsRaw = t("studios.fiveStep.arrowPrompts");
  const arrowPrompts = Array.isArray(arrowPromptsRaw)
    ? arrowPromptsRaw
    : [
        "Suppose that thought were true. What would that mean about you?",
        "And if that were true, why would that matter so much?",
        "What would happen next?",
        "What unspoken standard or belief sits at the bottom of this?",
      ];

  const clearFieldError = (field) => {
    setStepError("");
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const copy = { ...prev };
      delete copy[field];
      return copy;
    });
  };

  const updateFormField = (field, value) => {
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      if (field === "distress_before" && !afterTouched) {
        next.distress_after = value;
      }
      return next;
    });
    if (field === "distress_after") setAfterTouched(true);
    clearFieldError(field);
  };

  const validateStep = (stepNum, currentForm) => {
    if (stepNum === 1) {
      if (!currentForm.situation || !currentForm.situation.trim()) {
        return {
          valid: false,
          field: "situation",
          message: t("studios.fiveStep.validation.step1Situation"),
        };
      }
      if (!currentForm.primary_emotion) {
        return {
          valid: false,
          field: "primary_emotion",
          message: t("studios.fiveStep.validation.step1Emotion"),
        };
      }
      return { valid: true };
    }
    if (stepNum === 2) {
      if (!currentForm.automatic_thought || !currentForm.automatic_thought.trim()) {
        return {
          valid: false,
          field: "automatic_thought",
          message: t("studios.fiveStep.validation.step2Thought"),
        };
      }
      return { valid: true };
    }
    if (stepNum === 3) {
      if (!Array.isArray(currentForm.distortions) || currentForm.distortions.length < 1) {
        return {
          valid: false,
          field: "distortions",
          message: t("studios.fiveStep.validation.step3Distortions"),
        };
      }
      return { valid: true };
    }
    if (stepNum === 4) {
      if (!currentForm.evidence_against || !currentForm.evidence_against.trim()) {
        return {
          valid: false,
          field: "evidence_against",
          message: t("studios.fiveStep.validation.step4EvidenceAgainst"),
        };
      }
      return { valid: true };
    }
    if (stepNum === 5) {
      if (!currentForm.alternative_thought || !currentForm.alternative_thought.trim()) {
        return {
          valid: false,
          field: "alternative_thought",
          message: t("studios.fiveStep.validation.step5Alternative"),
        };
      }
      return { valid: true };
    }
    return { valid: true };
  };

  const handleGoToStep = (targetStep) => {
    if (targetStep <= step) {
      setStep(targetStep);
      setStepError("");
      setFieldErrors({});
      return;
    }

    for (let s = step; s < targetStep; s += 1) {
      const check = validateStep(s, form);
      if (!check.valid) {
        setStep(s);
        setFieldErrors({ [check.field]: true });
        setStepError(check.message);
        return;
      }
    }

    setStepError("");
    setFieldErrors({});
    setStep(targetStep);
  };

  const toggleDistortion = (canonicalName) => {
    setForm((prev) => ({
      ...prev,
      distortions: prev.distortions.includes(canonicalName)
        ? prev.distortions.filter((d) => d !== canonicalName)
        : [...prev.distortions, canonicalName],
    }));
    clearFieldError("distortions");
  };

  const handleArrowStepChange = (idx, value) => {
    setArrowSteps((prev) => prev.map((item, i) => (i === idx ? value : item)));
  };

  const handleArrowDigDeeper = () => {
    if (arrowSteps.length >= 6) return;
    const lastVal = (arrowSteps[arrowSteps.length - 1] || "").trim();
    if (!lastVal) return;
    setArrowSteps((prev) => [...prev, ""]);
  };

  const handleRemoveArrowStep = (idx) => {
    if (arrowSteps.length <= 1) {
      setArrowSteps([""]);
      setCoreStepIndex(null);
      return;
    }
    setArrowSteps((prev) => prev.filter((_, i) => i !== idx));
    if (coreStepIndex === idx) setCoreStepIndex(null);
    else if (coreStepIndex !== null && coreStepIndex > idx) {
      setCoreStepIndex(coreStepIndex - 1);
    }
  };

  const applyBurnsResponsesToEvidence = () => {
    if (!selectedMethod) return;
    const prompts = selectedMethod.guided_prompts || [];
    const filled = prompts
      .map((p, idx) => {
        const ans = (methodResponses[idx] || "").trim();
        return ans ? `${p}: ${ans}` : null;
      })
      .filter(Boolean);
    if (filled.length > 0) {
      const combined = filled.join(" | ");
      setForm((prev) => ({
        ...prev,
        evidence_against: prev.evidence_against.trim()
          ? `${prev.evidence_against.trim()}\n${combined}`
          : combined,
      }));
      clearFieldError("evidence_against");
    }
  };

  const handleSubmit = async () => {
    const check = validateStep(5, form);
    if (!check.valid) {
      setFieldErrors({ [check.field]: true });
      setStepError(check.message);
      return;
    }

    setSaving(true);
    try {
      const tags = form.tags_text
        .split(",")
        .map((tag) => tag.trim().replace(/^#/, ""))
        .filter(Boolean);

      const usedBurnsMethod =
        showBurnsHelper && Object.values(methodResponses).some((v) => String(v || "").trim());
      const techniqueUsed = usedBurnsMethod ? selectedMethodCode : "classic_evidence";
      let techniqueDetailsObj = null;

      if (usedBurnsMethod && selectedMethodRaw) {
        const steps = (selectedMethodRaw.guided_prompts || []).map((p, idx) => ({
          prompt: p,
          response: methodResponses[idx] || "",
        }));
        techniqueDetailsObj = {
          method_code: selectedMethodRaw.code,
          method_name: selectedMethodRaw.name,
          steps,
        };
      }

      const filledArrowEntries = arrowSteps
        .map((val, idx) => ({
          idx,
          prompt: arrowPrompts[Math.min(idx, arrowPrompts.length - 1)],
          response: val.trim(),
          is_core: coreStepIndex === idx,
        }))
        .filter((item) => item.response.length > 0);

      const coreSchemaText =
        coreStepIndex !== null && (arrowSteps[coreStepIndex] || "").trim()
          ? arrowSteps[coreStepIndex].trim()
          : filledArrowEntries.length > 1
          ? filledArrowEntries[filledArrowEntries.length - 1].response
          : "";

      if (showDownwardArrow && filledArrowEntries.length > 0) {
        techniqueDetailsObj = {
          ...(techniqueDetailsObj || {}),
          downward_arrow: {
            steps: filledArrowEntries.map((item) => ({
              prompt: item.prompt,
              response: item.response,
              is_core: item.is_core,
            })),
            layer_1: filledArrowEntries[0]?.response || "",
            layer_2: filledArrowEntries[1]?.response || "",
            core_schema: coreSchemaText,
          },
        };
      }

      const notesParts = [];
      if (showDownwardArrow && coreSchemaText) {
        notesParts.push(`Core Schema (Downward Arrow): ${coreSchemaText}`);
      }
      if (defusionAck) notesParts.push("ACT Cognitive Defusion practiced.");

      // Map single intuitive 0-10 impact scale cleanly onto backend schema
      const before = Math.max(0, Math.min(10, Number(form.distress_before)));
      const after = Math.max(0, Math.min(10, Number(form.distress_after)));
      const initialMood = Math.max(1, Math.min(10, 11 - before));
      const finalMood = Math.max(1, Math.min(10, 11 - after));
      const initialIntensity = before * 10;
      const finalIntensity = after * 10;
      const initialBelief = Math.min(100, Math.max(20, before * 10));
      const finalBelief = selfCheck.believable ? 85 : 70;

      await createEntry({
        entry_type: "cbt_record",
        situation: form.situation.trim(),
        initial_mood: initialMood,
        primary_emotion: form.primary_emotion,
        emotion_intensity_initial: initialIntensity,
        energy_level: 5,
        automatic_thought: form.automatic_thought.trim(),
        belief_initial: initialBelief,
        distortions: form.distortions,
        evidence_for: form.evidence_for.trim() || null,
        evidence_against: form.evidence_against.trim(),
        alternative_thought: form.alternative_thought.trim(),
        belief_final: finalBelief,
        final_mood: finalMood,
        emotion_intensity_final: finalIntensity,
        action_plan: form.action_plan.trim() || null,
        technique_used: techniqueUsed,
        technique_details: techniqueDetailsObj ? JSON.stringify(techniqueDetailsObj) : null,
        tags,
        notes: notesParts.length > 0 ? notesParts.join("\n") : null,
      });

      try {
        localStorage.removeItem(FIVE_STEP_DRAFT_KEY);
      } catch {}
      onSaved(t("studios.fiveStep.savedToast"));
    } catch (err) {
      const msg = formatApiError(err);
      setStepError(msg);
      showNotification?.(`${t("studios.saveFailed")}: ${msg}`, "error");
    } finally {
      setSaving(false);
    }
  };

  const stepLabels = [1, 2, 3, 4, 5].map((num) => ({
    num,
    short: t(`studios.fiveStep.steps.${num}.short`),
    full: t(`studios.fiveStep.steps.${num}.full`),
  }));

  const selectedDistortionObjs = (distortions || [])
    .filter((d) => form.distortions.includes(d.name))
    .map((d) => translateDistortion(d));

  const isCustomEmotion = !REFLECT_EMOTIONS.includes(form.primary_emotion);

  return (
    <div className="space-y-7 min-w-0 animate-fade-in">
      {/* Hairline Progress Bar + Quiet Step Breadcrumbs */}
      <div className="space-y-3">
        <div className="h-[2px] w-full rounded-full bg-[var(--leahe-border)] overflow-hidden">
          <div
            className="h-full transition-all duration-300"
            style={{
              width: `${(step / 5) * 100}%`,
              backgroundColor: "var(--leahe-accent)",
            }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {stepLabels.map((s) => {
            const isCurrent = step === s.num;
            const isDone = step > s.num;
            return (
              <button
                key={s.num}
                type="button"
                data-testid={`checkin-step-${s.num}`}
                onClick={() => handleGoToStep(s.num)}
                style={
                  isCurrent
                    ? {
                        backgroundColor: "var(--leahe-accent-soft)",
                        color: "var(--leahe-accent)",
                        border: "1px solid var(--leahe-accent-border)",
                      }
                    : undefined
                }
                className={`min-h-[38px] md:min-h-[30px] px-2.5 py-1 rounded-lg text-xs transition whitespace-nowrap ${
                  isCurrent
                    ? "font-semibold"
                    : isDone
                    ? "leahe-text hover:bg-[var(--leahe-recessed)]"
                    : "leahe-subtle hover:leahe-muted"
                }`}
              >
                <span className="hidden sm:inline">{s.full}</span>
                <span className="sm:hidden">
                  {s.num}. {s.short}
                </span>
              </button>
            );
          })}
          {hasDraftText && (
            <button
              type="button"
              onClick={handleClearDraft}
              className="ml-auto min-h-[34px] md:min-h-[28px] px-2.5 py-1 rounded-lg text-[11px] leahe-subtle hover:leahe-text transition whitespace-nowrap"
            >
              {t("studios.fiveStep.clearDraft")}
            </button>
          )}
        </div>
      </div>

      {/* Inline Step Validation Alert */}
      {stepError && (
        <div
          role="alert"
          data-testid="checkin-step-error"
          className="p-3.5 rounded-xl leahe-pill-warm text-xs font-medium flex items-center gap-2.5 animate-fade-in"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{stepError}</span>
        </div>
      )}

      {/* Step 1: Situation & Single Impact Scale */}
      {step === 1 && (
        <div className="space-y-6 animate-fade-in">
          <div className="space-y-2">
            <h2 className="leahe-serif text-2xl font-semibold leahe-text">
              {t("studios.fiveStep.step1Heading")}
            </h2>
            <label
              htmlFor="checkin-situation"
              className="block text-[13px] leahe-muted"
            >
              {t("studios.fiveStep.situationLabel")}
            </label>
            <textarea
              id="checkin-situation"
              rows={3}
              value={form.situation}
              onChange={(e) => updateFormField("situation", e.target.value)}
              placeholder={t("studios.fiveStep.situationPlaceholder")}
              className={`w-full p-4 text-[15px] leahe-input leading-relaxed ${
                fieldErrors.situation ? "leahe-input-error" : ""
              }`}
            />
          </div>

          <div className="space-y-2.5">
            <label
              htmlFor="checkin-emotion"
              className="block text-[13px] leahe-muted"
            >
              {t("studios.fiveStep.primaryEmotion")}
            </label>
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {REFLECT_EMOTIONS.map((em) => {
                const active = form.primary_emotion === em;
                return (
                  <button
                    key={em}
                    type="button"
                    onClick={() => updateFormField("primary_emotion", em)}
                    className={`min-h-[38px] md:min-h-[32px] px-3 py-1 rounded-full text-xs transition ${
                      active
                        ? "leahe-pill-warm font-semibold"
                        : "leahe-btn-secondary leahe-muted"
                    }`}
                  >
                    {translateEmotion(em)}
                  </button>
                );
              })}

              <select
                id="checkin-emotion"
                value={isCustomEmotion ? form.primary_emotion : ""}
                onChange={(e) => {
                  if (e.target.value) updateFormField("primary_emotion", e.target.value);
                }}
                className={`min-h-[38px] md:min-h-[32px] px-3 py-1 text-xs rounded-full leahe-input max-w-[160px] ${
                  isCustomEmotion ? "leahe-pill-warm font-semibold" : "leahe-muted"
                } ${fieldErrors.primary_emotion ? "leahe-input-error" : ""}`}
              >
                <option value="">{t("journal.moreEmotions")}</option>
                {renderEmotionOptions(emotions, translateEmotion, translateEmotionCategory)}
              </select>
            </div>
          </div>

          {/* ONE single scale: How hard did this hit you? */}
          <div className="space-y-2 pt-1">
            <div className="flex items-baseline justify-between gap-2">
              <label
                htmlFor="distress-before-slider"
                className="text-[13px] font-medium leahe-text"
              >
                {t("studios.fiveStep.distressBeforeLabel")}
              </label>
              <span className="text-sm font-semibold font-mono leahe-warm-text">
                {form.distress_before}/10
              </span>
            </div>
            <input
              id="distress-before-slider"
              data-testid="distress-before-slider"
              type="range"
              min="0"
              max="10"
              value={form.distress_before}
              onChange={(e) => updateFormField("distress_before", Number(e.target.value))}
              className="w-full h-7 leahe-range-warm"
            />
            <div className="flex justify-between text-[11px] leahe-subtle">
              <span>{t("studios.fiveStep.scaleCalm")}</span>
              <span>{t("studios.fiveStep.scaleOverwhelming")}</span>
            </div>
          </div>
        </div>
      )}

      {/* Step 2: Automatic Thought + Dynamic Step-by-Step Downward Arrow */}
      {step === 2 && (
        <div className="space-y-6 animate-fade-in">
          <div className="space-y-2">
            <h2 className="leahe-serif text-2xl font-semibold leahe-text">
              {t("studios.fiveStep.step2Heading")}
            </h2>
            {form.situation.trim() && (
              <p className="text-xs leahe-muted border-l-2 leahe-border pl-3 py-0.5 line-clamp-2">
                {form.situation}
              </p>
            )}
            <label
              htmlFor="checkin-thought"
              className="block text-[13px] leahe-muted pt-1"
            >
              {t("studios.fiveStep.thoughtLabel")}
            </label>
            <textarea
              id="checkin-thought"
              rows={3}
              value={form.automatic_thought}
              onChange={(e) => updateFormField("automatic_thought", e.target.value)}
              placeholder={t("studios.fiveStep.thoughtPlaceholder")}
              className={`w-full p-4 text-[15px] leahe-input leading-relaxed ${
                fieldErrors.automatic_thought ? "leahe-input-error" : ""
              }`}
            />
          </div>

          {/* Interactive Step-by-Step Downward Arrow */}
          <div className="pt-2 border-t leahe-border space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <button
                  type="button"
                  data-testid="toggle-downward-arrow"
                  onClick={() => setShowDownwardArrow(!showDownwardArrow)}
                  className={`min-h-[40px] md:min-h-[34px] px-3.5 py-1.5 rounded-xl text-xs font-medium flex items-center gap-2 transition ${
                    showDownwardArrow ? "leahe-pill-warm" : "leahe-btn-secondary leahe-muted"
                  }`}
                >
                  <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {showDownwardArrow
                      ? t("studios.fiveStep.hideDrill")
                      : t("studios.fiveStep.uncoverRule")}
                  </span>
                </button>
              </div>
            </div>

            {showDownwardArrow && (
              <div className="space-y-3 pl-2 sm:pl-3 border-l-2 leahe-border animate-fade-in">
                <p className="text-xs leahe-muted">
                  {t("studios.fiveStep.downwardArrowDesc")}
                </p>

                {form.automatic_thought.trim() && (
                  <div className="p-3 rounded-xl leahe-card-recessed text-[13px] leahe-serif leahe-text">
                    &ldquo;{form.automatic_thought.trim()}&rdquo;
                  </div>
                )}

                {arrowSteps.map((stepVal, idx) => {
                  const promptText = arrowPrompts[Math.min(idx, arrowPrompts.length - 1)];
                  const isLast = idx === arrowSteps.length - 1;
                  const isCore = coreStepIndex === idx;
                  const hasText = stepVal.trim().length > 0;

                  return (
                    <div key={idx} className="space-y-2">
                      <div className="flex items-center gap-2 pl-2 leahe-warm-text">
                        <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                        <span className="text-xs font-medium leahe-muted">{promptText}</span>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            data-testid={`downward-arrow-input-${idx}`}
                            value={stepVal}
                            onChange={(e) => handleArrowStepChange(idx, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && isLast && hasText && arrowSteps.length < 6) {
                                e.preventDefault();
                                handleArrowDigDeeper();
                              }
                            }}
                            placeholder={t("studios.fiveStep.layer1Placeholder")}
                            className="w-full min-h-[42px] md:min-h-[38px] px-3.5 py-2 text-[13px] leahe-input"
                          />
                          {arrowSteps.length > 1 && (
                            <button
                              type="button"
                              aria-label={t("studios.fiveStep.removeStepBtn")}
                              onClick={() => handleRemoveArrowStep(idx)}
                              className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center leahe-subtle hover:leahe-text shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        {hasText && (
                          <div className="flex flex-wrap items-center gap-2">
                            {isLast && arrowSteps.length < 6 && (
                              <button
                                type="button"
                                data-testid="downward-arrow-next"
                                onClick={handleArrowDigDeeper}
                                className="min-h-[34px] md:min-h-[28px] px-3 py-1 rounded-lg text-xs font-medium leahe-btn-secondary flex items-center gap-1.5"
                              >
                                <Plus className="w-3 h-3" />
                                <span>{t("studios.fiveStep.digDeeperBtn")}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              data-testid={`downward-arrow-core-${idx}`}
                              onClick={() => setCoreStepIndex(isCore ? null : idx)}
                              className={`min-h-[34px] md:min-h-[28px] px-2.5 py-1 rounded-lg text-[11px] font-medium transition ${
                                isCore ? "leahe-pill-warm" : "leahe-subtle hover:leahe-text"
                              }`}
                            >
                              {isCore
                                ? t("studios.fiveStep.coreMarkedBadge")
                                : t("studios.fiveStep.markCoreBtn")}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Step 3: Cognitive Distortions */}
      {step === 3 && (
        <div className="space-y-4 animate-fade-in">
          <div className="space-y-1">
            <h2 className="leahe-serif text-2xl font-semibold leahe-text">
              {t("studios.fiveStep.step3Heading")}
            </h2>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[13px] leahe-muted">
                {t("studios.fiveStep.distortionsLabel")}
              </label>
              <span className="text-xs px-2.5 py-0.5 rounded-full leahe-pill-sage font-medium">
                {t("studios.fiveStep.distortionsSelectedCount", {
                  count: form.distortions.length,
                })}
              </span>
            </div>
          </div>

          {form.automatic_thought.trim() && (
            <p className="leahe-serif text-[15px] leahe-muted border-l-2 leahe-border pl-3 py-0.5">
              &ldquo;{form.automatic_thought.trim()}&rdquo;
            </p>
          )}

          <div
            className={`grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[380px] overflow-y-auto p-1 rounded-xl ${
              fieldErrors.distortions ? "leahe-input-error" : ""
            }`}
          >
            {distortions.map((d) => {
              const loc = translateDistortion(d);
              const active = form.distortions.includes(d.name);
              return (
                <button
                  key={d.code}
                  type="button"
                  data-testid={`distortion-option-${d.code}`}
                  onClick={() => toggleDistortion(d.name)}
                  style={
                    active
                      ? {
                          backgroundColor: "var(--leahe-warm-soft)",
                          border: "1px solid var(--leahe-warm-border)",
                        }
                      : undefined
                  }
                  className={`min-h-[56px] p-3.5 rounded-xl text-left transition ${
                    active ? "font-medium" : "leahe-card hover:bg-[var(--leahe-recessed)]"
                  }`}
                >
                  <div
                    className={`font-semibold text-[13px] ${
                      active ? "leahe-warm-text" : "leahe-text"
                    }`}
                  >
                    {loc.name}
                  </div>
                  <div className="text-xs leahe-muted line-clamp-2 mt-0.5 leading-snug">
                    {loc.summary || loc.description}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Step 4: Reality Check (Primary Evidence Against + Collapsed Helpers) */}
      {step === 4 && (
        <div className="space-y-5 animate-fade-in">
          <div className="space-y-1.5">
            <h2 className="leahe-serif text-2xl font-semibold leahe-text">
              {t("studios.fiveStep.step4Heading")}
            </h2>
            {form.automatic_thought.trim() && (
              <p className="leahe-serif text-[15px] leahe-muted border-l-2 leahe-border pl-3 py-0.5">
                &ldquo;{form.automatic_thought.trim()}&rdquo;
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="checkin-evidence-against"
              className="block text-[13px] font-medium leahe-sage-text"
            >
              {t("studios.fiveStep.evidenceAgainstLabel")}
            </label>
            <textarea
              id="checkin-evidence-against"
              rows={4}
              value={form.evidence_against}
              onChange={(e) => updateFormField("evidence_against", e.target.value)}
              placeholder={t("studios.fiveStep.evidenceAgainstPlaceholder")}
              className={`w-full p-4 text-[15px] leahe-input leading-relaxed ${
                fieldErrors.evidence_against ? "leahe-input-error" : ""
              }`}
            />
          </div>

          {/* Quiet Inline Helper Toggles */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowEvidenceFor(!showEvidenceFor)}
              className={`min-h-[38px] md:min-h-[32px] px-3 py-1 rounded-lg text-xs font-medium transition ${
                showEvidenceFor ? "leahe-pill-warm" : "leahe-btn-secondary leahe-muted"
              }`}
            >
              {showEvidenceFor
                ? t("studios.fiveStep.addEvidenceForClose")
                : t("studios.fiveStep.addEvidenceForOpen")}
            </button>

            {selectedDistortionObjs.length > 0 && (
              <button
                type="button"
                onClick={() => setShowSocratic(!showSocratic)}
                className={`min-h-[38px] md:min-h-[32px] px-3 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition ${
                  showSocratic ? "leahe-pill-warm" : "leahe-btn-secondary leahe-muted"
                }`}
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span>
                  {showSocratic
                    ? t("studios.fiveStep.socraticToggleClose")
                    : t("studios.fiveStep.socraticToggleOpen")}
                </span>
              </button>
            )}

            {methods.length > 0 && (
              <button
                type="button"
                onClick={() => setShowBurnsHelper(!showBurnsHelper)}
                className={`min-h-[38px] md:min-h-[32px] px-3 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition ${
                  showBurnsHelper ? "leahe-pill-sage" : "leahe-btn-secondary leahe-muted"
                }`}
              >
                <Compass className="w-3.5 h-3.5" />
                <span>
                  {showBurnsHelper
                    ? t("studios.fiveStep.burnsToggleClose")
                    : t("studios.fiveStep.burnsToggleOpen")}
                </span>
              </button>
            )}
          </div>

          {showEvidenceFor && (
            <div className="space-y-1.5 animate-fade-in">
              <label
                htmlFor="checkin-evidence-for"
                className="block text-xs font-medium leahe-muted"
              >
                {t("studios.fiveStep.evidenceForLabel")}
              </label>
              <textarea
                id="checkin-evidence-for"
                rows={3}
                value={form.evidence_for}
                onChange={(e) => updateFormField("evidence_for", e.target.value)}
                placeholder={t("studios.fiveStep.evidenceForPlaceholder")}
                className="w-full p-3.5 text-[13px] leahe-input leading-relaxed"
              />
            </div>
          )}

          {showSocratic && selectedDistortionObjs.length > 0 && (
            <div className="leahe-card-recessed p-4 space-y-2 animate-fade-in">
              <div className="text-xs font-semibold leahe-warm-text">
                {t("studios.fiveStep.socraticTitle")}
              </div>
              {selectedDistortionObjs.slice(0, 3).map((d) => (
                <div key={d.code} className="text-[13px] leahe-muted leading-relaxed">
                  <span className="font-medium leahe-text">{d.name}:</span>{" "}
                  {(d.challenge_questions || [])[0]}
                </div>
              ))}
            </div>
          )}

          {showBurnsHelper && methods.length > 0 && (
            <div className="leahe-card-recessed p-4 space-y-3 animate-fade-in">
              <div>
                <label className="block text-xs font-semibold leahe-sage-text mb-1.5">
                  {t("studios.fiveStep.selectBurnsMethod")}
                </label>
                <select
                  value={selectedMethodCode}
                  onChange={(e) => {
                    setSelectedMethodCode(e.target.value);
                    setMethodResponses({});
                  }}
                  className="w-full min-h-[42px] md:min-h-[36px] px-3 py-1.5 text-xs leahe-input"
                >
                  {methods.map((m) => {
                    const locM = translateMethod(m);
                    return (
                      <option key={m.code} value={m.code}>
                        {locM.name} ({locM.category})
                      </option>
                    );
                  })}
                </select>
              </div>

              {selectedMethod && (
                <div className="space-y-3">
                  <p className="text-xs leahe-muted leading-relaxed">
                    <span className="font-semibold leahe-text">
                      {t("studios.fiveStep.whenToUse")}
                    </span>{" "}
                    {selectedMethod.when_to_use}
                  </p>
                  <div className="space-y-2.5">
                    {(selectedMethod.guided_prompts || []).map((promptText, idx) => (
                      <div key={idx}>
                        <label className="block text-xs font-medium leahe-text mb-1">
                          {idx + 1}. {promptText}
                        </label>
                        <input
                          type="text"
                          value={methodResponses[idx] || ""}
                          onChange={(e) =>
                            setMethodResponses((prev) => ({ ...prev, [idx]: e.target.value }))
                          }
                          placeholder={t("studios.fiveStep.yourResponsePlaceholder")}
                          className="w-full min-h-[40px] md:min-h-[34px] px-3 py-1.5 text-xs leahe-input"
                        />
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={applyBurnsResponsesToEvidence}
                    className="min-h-[38px] md:min-h-[32px] px-3.5 py-1 rounded-lg text-xs font-semibold leahe-pill-sage transition"
                  >
                    {t("studios.fiveStep.copyToEvidence")}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Step 5: Balanced Alternative View, Honest Self-Check & Single After Scale */}
      {step === 5 && (
        <div className="space-y-6 animate-fade-in">
          <div className="space-y-1.5">
            <h2 className="leahe-serif text-2xl font-semibold leahe-text">
              {t("studios.fiveStep.step5Heading")}
            </h2>
            {form.automatic_thought.trim() && (
              <p className="leahe-serif text-[14px] leahe-muted border-l-2 leahe-border pl-3 py-0.5 line-clamp-2">
                &ldquo;{form.automatic_thought.trim()}&rdquo;
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="checkin-reframe"
              className="block text-[13px] font-medium leahe-text"
            >
              {t("studios.fiveStep.reframeLabel")}
            </label>
            <textarea
              id="checkin-reframe"
              rows={3}
              value={form.alternative_thought}
              onChange={(e) => updateFormField("alternative_thought", e.target.value)}
              placeholder={t("studios.fiveStep.reframePlaceholder")}
              className={`w-full p-4 text-[15px] leahe-input leading-relaxed ${
                fieldErrors.alternative_thought ? "leahe-input-error" : ""
              }`}
            />
          </div>

          {/* Honest 3-point Burns Self-Check (Zero Fake 0-100 Score) */}
          <div
            data-testid="burns-self-check"
            className="leahe-card-recessed p-4 space-y-2.5"
          >
            <div className="text-xs font-semibold leahe-muted">
              {t("studios.fiveStep.selfCheckTitle")}
            </div>
            {[
              { key: "believable", label: t("studios.fiveStep.selfCheckBelievable") },
              { key: "factual", label: t("studios.fiveStep.selfCheckFactual") },
              { key: "direct", label: t("studios.fiveStep.selfCheckDirect") },
            ].map((item) => (
              <label
                key={item.key}
                className="flex items-start gap-2.5 text-[13px] leahe-text cursor-pointer select-none"
              >
                <input
                  type="checkbox"
                  checked={selfCheck[item.key]}
                  onChange={(e) =>
                    setSelfCheck((prev) => ({ ...prev, [item.key]: e.target.checked }))
                  }
                  className="mt-1 w-4 h-4 leahe-checkbox-sage shrink-0"
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>

          {/* ONE single "After" scale */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <label
                htmlFor="distress-after-slider"
                className="text-[13px] font-medium leahe-text"
              >
                {t("studios.fiveStep.distressAfterLabel")}
              </label>
              <div className="flex items-center gap-2 text-xs font-mono">
                <span className="leahe-subtle">
                  {t("studios.fiveStep.shiftCompare", {
                    before: form.distress_before,
                    after: form.distress_after,
                  })}
                </span>
                <span className="text-sm font-semibold leahe-sage-text">
                  {form.distress_after}/10
                </span>
              </div>
            </div>
            <input
              id="distress-after-slider"
              data-testid="distress-after-slider"
              type="range"
              min="0"
              max="10"
              value={form.distress_after}
              onChange={(e) => updateFormField("distress_after", Number(e.target.value))}
              className="w-full h-7 leahe-range-sage"
            />
            <div className="flex justify-between text-[11px] leahe-subtle">
              <span>{t("studios.fiveStep.scaleCalm")}</span>
              <span>{t("studios.fiveStep.scaleOverwhelming")}</span>
            </div>
          </div>

          {/* Optional Action Plan, Tags & ACT Distancing */}
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setShowExtras(!showExtras)}
              className="text-xs font-medium leahe-muted hover:leahe-text transition"
            >
              {showExtras
                ? t("studios.fiveStep.extrasToggleClose")
                : t("studios.fiveStep.extrasToggleOpen")}
            </button>

            {showExtras && (
              <div className="space-y-4 pt-2 border-t leahe-border animate-fade-in">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium leahe-muted mb-1">
                      {t("studios.fiveStep.actionPlanLabel")}
                    </label>
                    <input
                      type="text"
                      value={form.action_plan}
                      onChange={(e) => updateFormField("action_plan", e.target.value)}
                      placeholder={t("studios.fiveStep.actionPlanPlaceholder")}
                      className="w-full min-h-[40px] md:min-h-[36px] px-3 py-1.5 text-xs leahe-input"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium leahe-muted mb-1">
                      {t("studios.fiveStep.tagsLabel")}
                    </label>
                    <input
                      type="text"
                      value={form.tags_text}
                      onChange={(e) => updateFormField("tags_text", e.target.value)}
                      placeholder={t("studios.fiveStep.tagsPlaceholder")}
                      className="w-full min-h-[40px] md:min-h-[36px] px-3 py-1.5 text-xs leahe-input"
                    />
                  </div>
                </div>

                {form.automatic_thought.trim() && (
                  <div className="leahe-card-recessed p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold leahe-sage-text flex items-center gap-1.5">
                        <Eye className="w-3.5 h-3.5" />
                        {t("studios.fiveStep.actTitle")}
                      </span>
                      <label className="flex items-center gap-2 text-xs leahe-text cursor-pointer">
                        <input
                          type="checkbox"
                          checked={defusionAck}
                          onChange={(e) => setDefusionAck(e.target.checked)}
                          className="w-4 h-4 leahe-checkbox-sage"
                        />
                        {t("studios.fiveStep.actPracticed")}
                      </label>
                    </div>
                    <p className="text-xs leahe-muted leading-relaxed">
                      {t("studios.fiveStep.actTemplate", {
                        thought: form.automatic_thought.trim(),
                      })}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Navigation Footer */}
      <div className="flex items-center justify-between pt-5 border-t leahe-border gap-3">
        {step > 1 ? (
          <button
            type="button"
            onClick={() => handleGoToStep(step - 1)}
            className="min-h-[44px] md:min-h-[36px] px-4 py-2 rounded-xl text-xs font-medium leahe-btn-secondary"
          >
            {t("common.previous")}
          </button>
        ) : (
          <div />
        )}

        {step < 5 ? (
          <button
            type="button"
            data-testid="checkin-next-btn"
            onClick={() => handleGoToStep(step + 1)}
            className="min-h-[44px] md:min-h-[36px] px-5 py-2 rounded-xl text-xs font-semibold leahe-btn-primary flex items-center gap-1.5"
          >
            {t("common.nextStep")} <ChevronRight className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            data-testid="checkin-save-btn"
            disabled={saving}
            onClick={handleSubmit}
            className="min-h-[44px] md:min-h-[36px] px-6 py-2 rounded-xl text-xs font-semibold leahe-btn-primary flex items-center gap-1.5 disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4" />{" "}
            {saving ? t("common.saving") : t("studios.fiveStep.saveRecord")}
          </button>
        )}
      </div>
    </div>
  );
}

// 2. Calm Step-by-Step 3-Column Reframe (One focused screen per step, zero duplicate history)
function ThreeColumnStudio({ distortions, emotions, showNotification, onSaved }) {
  const {
    t,
    translateEmotion,
    translateEmotionCategory,
    translateDistortion,
    translateDistortionName,
    formatApiError,
  } = useI18n();

  const [step, setStep] = useState(1);
  const [automaticThought, setAutomaticThought] = useState("");
  const [selectedDistortions, setSelectedDistortions] = useState([]);
  const [rationalResponse, setRationalResponse] = useState("");
  const [emotion, setEmotion] = useState("Anxious");
  const [distressBefore, setDistressBefore] = useState(7);
  const [distressAfter, setDistressAfter] = useState(7);
  const [afterTouched, setAfterTouched] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [saving, setSaving] = useState(false);

  const toggleDist = (name) => {
    setSelectedDistortions((prev) =>
      prev.includes(name) ? prev.filter((d) => d !== name) : [...prev, name]
    );
  };

  const handleGoToStep = (targetStep) => {
    if (targetStep <= step) {
      setStep(targetStep);
      setErrorMsg("");
      return;
    }
    if (step === 1 && !automaticThought.trim()) {
      setErrorMsg(t("studios.threeCol.validationThought"));
      return;
    }
    setErrorMsg("");
    setStep(targetStep);
  };

  const handleSave = async () => {
    if (!automaticThought.trim()) {
      setStep(1);
      setErrorMsg(t("studios.threeCol.validationThought"));
      return;
    }
    if (!rationalResponse.trim()) {
      setErrorMsg(t("studios.threeCol.validationResponse"));
      return;
    }
    setErrorMsg("");
    setSaving(true);
    try {
      const before = Math.max(0, Math.min(10, Number(distressBefore)));
      const after = Math.max(0, Math.min(10, Number(distressAfter)));
      await createEntry({
        entry_type: "cbt_record",
        primary_emotion: emotion,
        automatic_thought: automaticThought.trim(),
        distortions: selectedDistortions,
        alternative_thought: rationalResponse.trim(),
        initial_mood: Math.max(1, Math.min(10, 11 - before)),
        final_mood: Math.max(1, Math.min(10, 11 - after)),
        emotion_intensity_initial: before * 10,
        emotion_intensity_final: after * 10,
        belief_initial: Math.min(100, Math.max(20, before * 10)),
        belief_final: 85,
        technique_used: "triple_column",
      });
      setAutomaticThought("");
      setSelectedDistortions([]);
      setRationalResponse("");
      setStep(1);
      onSaved(t("studios.threeCol.savedToast"));
    } catch (err) {
      const msg = formatApiError(err);
      setErrorMsg(msg);
      showNotification?.(`${t("studios.saveFailed")}: ${msg}`, "error");
    } finally {
      setSaving(false);
    }
  };

  const isCustomEmotion = !REFLECT_EMOTIONS.includes(emotion);
  const stepTabs = [
    { num: 1, label: t("studios.threeCol.steps.1") },
    { num: 2, label: t("studios.threeCol.steps.2") },
    { num: 3, label: t("studios.threeCol.steps.3") },
  ];

  return (
    <div className="space-y-7 min-w-0 animate-fade-in">
      {/* Hairline Progress Bar + Quiet Step Breadcrumbs */}
      <div className="space-y-3">
        <div className="h-[2px] w-full rounded-full bg-[var(--leahe-border)] overflow-hidden">
          <div
            className="h-full transition-all duration-300"
            style={{
              width: `${(step / 3) * 100}%`,
              backgroundColor: "var(--leahe-accent)",
            }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {stepTabs.map((s) => {
            const isCurrent = step === s.num;
            const isDone = step > s.num;
            return (
              <button
                key={s.num}
                type="button"
                data-testid={`threecol-step-${s.num}`}
                onClick={() => handleGoToStep(s.num)}
                style={
                  isCurrent
                    ? {
                        backgroundColor: "var(--leahe-accent-soft)",
                        color: "var(--leahe-accent)",
                        border: "1px solid var(--leahe-accent-border)",
                      }
                    : undefined
                }
                className={`min-h-[38px] md:min-h-[30px] px-2.5 py-1 rounded-lg text-xs transition whitespace-nowrap ${
                  isCurrent
                    ? "font-semibold"
                    : isDone
                    ? "leahe-text hover:bg-[var(--leahe-recessed)]"
                    : "leahe-subtle hover:leahe-muted"
                }`}
              >
                {s.label}
              </button>
            );
          })}
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3.5 rounded-xl leahe-pill-warm text-xs font-medium flex items-center gap-2.5 animate-fade-in"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Step 1: Automatic Thought + Emotion + Single Before Scale */}
      {step === 1 && (
        <div className="space-y-6 animate-fade-in">
          <div className="space-y-2">
            <h2 className="leahe-serif text-2xl font-semibold leahe-text">
              {t("studios.threeCol.step1Heading")}
            </h2>
            <p className="text-[13px] leahe-muted">{t("studios.threeCol.col1Hint")}</p>
            <textarea
              rows={4}
              data-testid="threecol-thought-input"
              value={automaticThought}
              onChange={(e) => {
                setAutomaticThought(e.target.value);
                if (errorMsg) setErrorMsg("");
              }}
              placeholder={t("studios.threeCol.col1Placeholder")}
              className={`w-full p-4 text-[15px] leahe-input leading-relaxed ${
                errorMsg && !automaticThought.trim() ? "leahe-input-error" : ""
              }`}
            />
          </div>

          <div className="space-y-2.5">
            <label className="block text-[13px] leahe-muted">
              {t("studios.threeCol.emotion")}
            </label>
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {REFLECT_EMOTIONS.map((em) => {
                const active = emotion === em;
                return (
                  <button
                    key={em}
                    type="button"
                    onClick={() => setEmotion(em)}
                    className={`min-h-[38px] md:min-h-[32px] px-3 py-1 rounded-full text-xs transition ${
                      active
                        ? "leahe-pill-warm font-semibold"
                        : "leahe-btn-secondary leahe-muted"
                    }`}
                  >
                    {translateEmotion(em)}
                  </button>
                );
              })}

              <select
                aria-label={t("studios.threeCol.emotion")}
                value={isCustomEmotion ? emotion : ""}
                onChange={(e) => {
                  if (e.target.value) setEmotion(e.target.value);
                }}
                className={`min-h-[38px] md:min-h-[32px] px-3 py-1 text-xs rounded-full leahe-input max-w-[160px] ${
                  isCustomEmotion ? "leahe-pill-warm font-semibold" : "leahe-muted"
                }`}
              >
                <option value="">{t("journal.moreEmotions")}</option>
                {renderEmotionOptions(emotions, translateEmotion, translateEmotionCategory)}
              </select>
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <div className="flex items-baseline justify-between gap-2">
              <label
                htmlFor="threecol-before-slider"
                className="text-[13px] font-medium leahe-text"
              >
                {t("studios.fiveStep.distressBeforeLabel")}
              </label>
              <span className="text-sm font-semibold font-mono leahe-warm-text">
                {distressBefore}/10
              </span>
            </div>
            <input
              id="threecol-before-slider"
              type="range"
              min="0"
              max="10"
              value={distressBefore}
              onChange={(e) => {
                const val = Number(e.target.value);
                setDistressBefore(val);
                if (!afterTouched) setDistressAfter(val);
              }}
              className="w-full h-7 leahe-range-warm"
            />
            <div className="flex justify-between text-[11px] leahe-subtle">
              <span>{t("studios.fiveStep.scaleCalm")}</span>
              <span>{t("studios.fiveStep.scaleOverwhelming")}</span>
            </div>
          </div>
        </div>
      )}

      {/* Step 2: Thinking Traps */}
      {step === 2 && (
        <div className="space-y-4 animate-fade-in">
          <div className="space-y-1">
            <h2 className="leahe-serif text-2xl font-semibold leahe-text">
              {t("studios.threeCol.step2Heading")}
            </h2>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] leahe-muted">
                {t("studios.threeCol.col2Hint")}
              </span>
              <span className="text-xs px-2.5 py-0.5 rounded-full leahe-pill-sage font-medium">
                {t("studios.fiveStep.distortionsSelectedCount", {
                  count: selectedDistortions.length,
                })}
              </span>
            </div>
          </div>

          {automaticThought.trim() && (
            <p className="leahe-serif text-[15px] leahe-muted border-l-2 leahe-border pl-3 py-0.5">
              &ldquo;{automaticThought.trim()}&rdquo;
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[380px] overflow-y-auto p-1 rounded-xl">
            {distortions.map((d) => {
              const loc = translateDistortion(d);
              const active = selectedDistortions.includes(d.name);
              return (
                <button
                  key={d.code}
                  type="button"
                  onClick={() => toggleDist(d.name)}
                  style={
                    active
                      ? {
                          backgroundColor: "var(--leahe-warm-soft)",
                          border: "1px solid var(--leahe-warm-border)",
                        }
                      : undefined
                  }
                  className={`min-h-[56px] p-3.5 rounded-xl text-left transition ${
                    active ? "font-medium" : "leahe-card hover:bg-[var(--leahe-recessed)]"
                  }`}
                >
                  <div
                    className={`font-semibold text-[13px] ${
                      active ? "leahe-warm-text" : "leahe-text"
                    }`}
                  >
                    {loc.name}
                  </div>
                  <div className="text-xs leahe-muted line-clamp-2 mt-0.5 leading-snug">
                    {loc.summary || loc.description}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Step 3: Grounded Response + Single After Scale */}
      {step === 3 && (
        <div className="space-y-6 animate-fade-in">
          <div className="space-y-2">
            <h2 className="leahe-serif text-2xl font-semibold leahe-text">
              {t("studios.threeCol.step3Heading")}
            </h2>
            {automaticThought.trim() && (
              <p className="leahe-serif text-[15px] leahe-muted border-l-2 leahe-border pl-3 py-0.5">
                &ldquo;{automaticThought.trim()}&rdquo;
              </p>
            )}
            {selectedDistortions.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {selectedDistortions.map((d, idx) => (
                  <span
                    key={idx}
                    className="text-[11px] px-2.5 py-0.5 rounded-full leahe-pill-warm"
                  >
                    {translateDistortionName(d)}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="threecol-response-input"
              className="block text-[13px] font-medium leahe-sage-text"
            >
              {t("studios.threeCol.col3Hint")}
            </label>
            <textarea
              id="threecol-response-input"
              data-testid="threecol-response-input"
              rows={4}
              value={rationalResponse}
              onChange={(e) => {
                setRationalResponse(e.target.value);
                if (errorMsg) setErrorMsg("");
              }}
              placeholder={t("studios.threeCol.col3Placeholder")}
              className={`w-full p-4 text-[15px] leahe-input leading-relaxed ${
                errorMsg && !rationalResponse.trim() ? "leahe-input-error" : ""
              }`}
            />
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <label
                htmlFor="threecol-after-slider"
                className="text-[13px] font-medium leahe-text"
              >
                {t("studios.fiveStep.distressAfterLabel")}
              </label>
              <div className="flex items-center gap-2 text-xs font-mono">
                <span className="leahe-subtle">
                  {t("studios.fiveStep.shiftCompare", {
                    before: distressBefore,
                    after: distressAfter,
                  })}
                </span>
                <span className="text-sm font-semibold leahe-sage-text">
                  {distressAfter}/10
                </span>
              </div>
            </div>
            <input
              id="threecol-after-slider"
              type="range"
              min="0"
              max="10"
              value={distressAfter}
              onChange={(e) => {
                setAfterTouched(true);
                setDistressAfter(Number(e.target.value));
              }}
              className="w-full h-7 leahe-range-sage"
            />
            <div className="flex justify-between text-[11px] leahe-subtle">
              <span>{t("studios.fiveStep.scaleCalm")}</span>
              <span>{t("studios.fiveStep.scaleOverwhelming")}</span>
            </div>
          </div>
        </div>
      )}

      {/* Navigation Footer */}
      <div className="flex items-center justify-between pt-5 border-t leahe-border gap-3">
        {step > 1 ? (
          <button
            type="button"
            onClick={() => handleGoToStep(step - 1)}
            className="min-h-[44px] md:min-h-[36px] px-4 py-2 rounded-xl text-xs font-medium leahe-btn-secondary"
          >
            {t("common.previous")}
          </button>
        ) : (
          <div />
        )}

        {step < 3 ? (
          <button
            type="button"
            data-testid="threecol-next-btn"
            onClick={() => handleGoToStep(step + 1)}
            className="min-h-[44px] md:min-h-[36px] px-5 py-2 rounded-xl text-xs font-semibold leahe-btn-primary flex items-center gap-1.5"
          >
            {t("common.nextStep")} <ChevronRight className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            data-testid="threecol-save-btn"
            onClick={handleSave}
            disabled={saving}
            className="min-h-[44px] md:min-h-[36px] px-6 py-2 rounded-xl text-xs font-semibold leahe-btn-primary flex items-center gap-1.5 disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4" />{" "}
            {saving ? t("common.saving") : t("studios.threeCol.saveBtn")}
          </button>
        )}
      </div>
    </div>
  );
}

// 3. Calm Step-by-Step Decatastrophizing ("What If?") — Zero Duplicate History
function DecatastrophizingStudio({ showNotification, onSaved }) {
  const { t, formatApiError } = useI18n();
  const [step, setStep] = useState(1);
  const [fear, setFear] = useState("");
  const [distressBefore, setDistressBefore] = useState(7);
  const [distressAfter, setDistressAfter] = useState(7);
  const [afterTouched, setAfterTouched] = useState(false);
  const [worstCase, setWorstCase] = useState("");
  const [bestCase, setBestCase] = useState("");
  const [likelyOutcome, setLikelyOutcome] = useState("");
  const [copingPlan, setCopingPlan] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [saving, setSaving] = useState(false);

  const handleGoToStep = (targetStep) => {
    if (targetStep <= step) {
      setStep(targetStep);
      setErrorMsg("");
      return;
    }
    if (step === 1 && !fear.trim()) {
      setErrorMsg(t("studios.decat.validationFear"));
      return;
    }
    setErrorMsg("");
    setStep(targetStep);
  };

  const handleSave = async () => {
    if (!fear.trim()) {
      setStep(1);
      setErrorMsg(t("studios.decat.validationFear"));
      return;
    }
    if (!copingPlan.trim()) {
      setErrorMsg(t("studios.decat.validationPlan"));
      return;
    }
    setErrorMsg("");
    setSaving(true);
    try {
      const before = Math.max(0, Math.min(10, Number(distressBefore)));
      const after = Math.max(0, Math.min(10, Number(distressAfter)));
      const reframe = `Worst Case: ${worstCase} | Best Case: ${bestCase} | Most Likely: ${likelyOutcome} | Coping Plan: ${copingPlan}`;
      await createEntry({
        entry_type: "cbt_record",
        situation: "Decatastrophizing Drill: " + fear.trim(),
        automatic_thought: "Catastrophic fear: " + fear.trim(),
        distortions: [
          "Catastrophizing (Magnification/Minimization)",
          "Fortune Telling (Jumping to Conclusions)",
        ],
        alternative_thought: reframe,
        initial_mood: Math.max(1, Math.min(10, 11 - before)),
        final_mood: Math.max(1, Math.min(10, 11 - after)),
        emotion_intensity_initial: before * 10,
        emotion_intensity_final: after * 10,
        belief_initial: Math.min(100, Math.max(20, before * 10)),
        belief_final: 85,
        technique_used: "what_if_decatastrophize",
      });
      setFear("");
      setWorstCase("");
      setBestCase("");
      setLikelyOutcome("");
      setCopingPlan("");
      setDistressBefore(7);
      setDistressAfter(7);
      setAfterTouched(false);
      setStep(1);
      onSaved(t("studios.decat.savedToast"));
    } catch (err) {
      const msg = formatApiError(err);
      setErrorMsg(msg);
      showNotification?.(`${t("studios.saveFailed")}: ${msg}`, "error");
    } finally {
      setSaving(false);
    }
  };

  const stepTabs = [
    { num: 1, label: t("studios.decat.steps.1") },
    { num: 2, label: t("studios.decat.steps.2") },
    { num: 3, label: t("studios.decat.steps.3") },
  ];

  return (
    <div className="space-y-7 min-w-0 animate-fade-in">
      <div className="space-y-3">
        <div className="h-[2px] w-full rounded-full bg-[var(--leahe-border)] overflow-hidden">
          <div
            className="h-full transition-all duration-300"
            style={{
              width: `${(step / 3) * 100}%`,
              backgroundColor: "var(--leahe-accent)",
            }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {stepTabs.map((s) => {
            const isCurrent = step === s.num;
            const isDone = step > s.num;
            return (
              <button
                key={s.num}
                type="button"
                onClick={() => handleGoToStep(s.num)}
                style={
                  isCurrent
                    ? {
                        backgroundColor: "var(--leahe-accent-soft)",
                        color: "var(--leahe-accent)",
                        border: "1px solid var(--leahe-accent-border)",
                      }
                    : undefined
                }
                className={`min-h-[38px] md:min-h-[30px] px-2.5 py-1 rounded-lg text-xs transition whitespace-nowrap ${
                  isCurrent
                    ? "font-semibold"
                    : isDone
                    ? "leahe-text hover:bg-[var(--leahe-recessed)]"
                    : "leahe-subtle hover:leahe-muted"
                }`}
              >
                {s.label}
              </button>
            );
          })}
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3.5 rounded-xl leahe-pill-warm text-xs font-medium flex items-center gap-2.5 animate-fade-in"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {step === 1 && (
        <div className="space-y-3 animate-fade-in">
          <h2 className="leahe-serif text-2xl font-semibold leahe-text">
            {t("studios.decat.step1Heading")}
          </h2>
          <p className="text-[13px] leahe-muted">{t("studios.decat.subtitle")}</p>
          <textarea
            rows={3}
            value={fear}
            onChange={(e) => {
              setFear(e.target.value);
              if (errorMsg) setErrorMsg("");
            }}
            placeholder={t("studios.decat.q1Placeholder")}
            className={`w-full p-4 text-[15px] leahe-input leading-relaxed ${
              errorMsg && !fear.trim() ? "leahe-input-error" : ""
            }`}
          />
          <div className="space-y-2 pt-2">
            <div className="flex items-baseline justify-between gap-2">
              <label
                htmlFor="decat-before-slider"
                className="text-[13px] font-medium leahe-text"
              >
                {t("studios.fiveStep.distressBeforeLabel")}
              </label>
              <span className="text-sm font-semibold font-mono leahe-warm-text">
                {distressBefore}/10
              </span>
            </div>
            <input
              id="decat-before-slider"
              type="range"
              min="0"
              max="10"
              value={distressBefore}
              onChange={(e) => {
                const val = Number(e.target.value);
                setDistressBefore(val);
                if (!afterTouched) setDistressAfter(val);
              }}
              className="w-full h-7 leahe-range-warm"
            />
            <div className="flex justify-between text-[11px] leahe-subtle">
              <span>{t("studios.fiveStep.scaleCalm")}</span>
              <span>{t("studios.fiveStep.scaleOverwhelming")}</span>
            </div>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-5 animate-fade-in">
          <div className="space-y-1.5">
            <h2 className="leahe-serif text-2xl font-semibold leahe-text">
              {t("studios.decat.step2Heading")}
            </h2>
            {fear.trim() && (
              <p className="leahe-serif text-[15px] leahe-muted border-l-2 leahe-border pl-3 py-0.5">
                &ldquo;{fear.trim()}&rdquo;
              </p>
            )}
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-[13px] font-medium leahe-warm-text mb-1.5">
                {t("studios.decat.q2")}
              </label>
              <textarea
                rows={2}
                value={worstCase}
                onChange={(e) => setWorstCase(e.target.value)}
                placeholder={t("studios.decat.q2Placeholder")}
                className="w-full p-3.5 text-[14px] leahe-input leading-relaxed"
              />
            </div>

            <div>
              <label className="block text-[13px] font-medium leahe-sage-text mb-1.5">
                {t("studios.decat.q3")}
              </label>
              <textarea
                rows={2}
                value={bestCase}
                onChange={(e) => setBestCase(e.target.value)}
                placeholder={t("studios.decat.q3Placeholder")}
                className="w-full p-3.5 text-[14px] leahe-input leading-relaxed"
              />
            </div>

            <div>
              <label className="block text-[13px] font-medium leahe-text mb-1.5">
                {t("studios.decat.q4")}
              </label>
              <textarea
                rows={2}
                value={likelyOutcome}
                onChange={(e) => setLikelyOutcome(e.target.value)}
                placeholder={t("studios.decat.q4Placeholder")}
                className="w-full p-3.5 text-[14px] leahe-input leading-relaxed"
              />
            </div>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-4 animate-fade-in">
          <div className="space-y-1.5">
            <h2 className="leahe-serif text-2xl font-semibold leahe-text">
              {t("studios.decat.step3Heading")}
            </h2>
            {fear.trim() && (
              <p className="leahe-serif text-[15px] leahe-muted border-l-2 leahe-border pl-3 py-0.5">
                &ldquo;{fear.trim()}&rdquo;
              </p>
            )}
          </div>

          <div>
            <label className="block text-[13px] font-medium leahe-sage-text mb-1.5">
              {t("studios.decat.q5")}
            </label>
            <textarea
              rows={4}
              value={copingPlan}
              onChange={(e) => {
                setCopingPlan(e.target.value);
                if (errorMsg) setErrorMsg("");
              }}
              placeholder={t("studios.decat.q5Placeholder")}
              className={`w-full p-4 text-[15px] leahe-input leading-relaxed ${
                errorMsg && !copingPlan.trim() ? "leahe-input-error" : ""
              }`}
            />
          </div>

          <div className="space-y-2 pt-1">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <label
                htmlFor="decat-after-slider"
                className="text-[13px] font-medium leahe-text"
              >
                {t("studios.fiveStep.distressAfterLabel")}
              </label>
              <div className="flex items-center gap-2 text-xs font-mono">
                <span className="leahe-subtle">
                  {t("studios.fiveStep.shiftCompare", {
                    before: distressBefore,
                    after: distressAfter,
                  })}
                </span>
                <span className="text-sm font-semibold leahe-sage-text">
                  {distressAfter}/10
                </span>
              </div>
            </div>
            <input
              id="decat-after-slider"
              type="range"
              min="0"
              max="10"
              value={distressAfter}
              onChange={(e) => {
                setAfterTouched(true);
                setDistressAfter(Number(e.target.value));
              }}
              className="w-full h-7 leahe-range-sage"
            />
            <div className="flex justify-between text-[11px] leahe-subtle">
              <span>{t("studios.fiveStep.scaleCalm")}</span>
              <span>{t("studios.fiveStep.scaleOverwhelming")}</span>
            </div>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between pt-5 border-t leahe-border gap-3">
        {step > 1 ? (
          <button
            type="button"
            onClick={() => handleGoToStep(step - 1)}
            className="min-h-[44px] md:min-h-[36px] px-4 py-2 rounded-xl text-xs font-medium leahe-btn-secondary"
          >
            {t("common.previous")}
          </button>
        ) : (
          <div />
        )}

        {step < 3 ? (
          <button
            type="button"
            onClick={() => handleGoToStep(step + 1)}
            className="min-h-[44px] md:min-h-[36px] px-5 py-2 rounded-xl text-xs font-semibold leahe-btn-primary flex items-center gap-1.5"
          >
            {t("common.nextStep")} <ChevronRight className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="min-h-[44px] md:min-h-[36px] px-6 py-2 rounded-xl text-xs font-semibold leahe-btn-primary flex items-center gap-1.5 disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4" />{" "}
            {saving ? t("common.saving") : t("studios.decat.saveBtn")}
          </button>
        )}
      </div>
    </div>
  );
}

// 4. Positive Wins Writing Sheet — Zero Duplicate History
function WinsStudio({ showNotification, onSaved }) {
  const { t, formatApiError } = useI18n();
  const [winTitle, setWinTitle] = useState("");
  const [beliefSupported, setBeliefSupported] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!winTitle.trim()) {
      setErrorMsg(t("studios.wins.validationMissing"));
      return;
    }
    setErrorMsg("");
    setSaving(true);
    try {
      await createEntry({
        entry_type: "quick",
        primary_emotion: "Accomplished",
        emotion_intensity_initial: 85,
        initial_mood: 8,
        situation: "Positive Data Log: " + winTitle.trim(),
        alternative_thought:
          "Counter-evidence: " +
          (beliefSupported.trim() || "Reinforces confidence and capability."),
      });
      setWinTitle("");
      setBeliefSupported("");
      onSaved(t("studios.wins.savedToast"));
    } catch (err) {
      const msg = formatApiError(err);
      setErrorMsg(msg);
      showNotification?.(`${t("studios.saveFailed")}: ${msg}`, "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 min-w-0 animate-fade-in">
      <div className="space-y-1.5">
        <h2 className="leahe-serif text-2xl font-semibold leahe-text">
          {t("studios.wins.title")}
        </h2>
        <p className="text-[13px] leahe-muted leading-relaxed">{t("studios.wins.subtitle")}</p>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3.5 rounded-xl leahe-pill-warm text-xs font-medium flex items-center gap-2.5"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="space-y-4">
        <div>
          <label className="block text-[13px] font-medium leahe-text mb-1.5">
            {t("studios.wins.winLabel")}
          </label>
          <input
            type="text"
            value={winTitle}
            onChange={(e) => {
              setWinTitle(e.target.value);
              if (errorMsg) setErrorMsg("");
            }}
            placeholder={t("studios.wins.winPlaceholder")}
            className={`w-full min-h-[46px] px-4 py-2.5 text-[15px] leahe-input ${
              errorMsg && !winTitle.trim() ? "leahe-input-error" : ""
            }`}
          />
        </div>

        <div>
          <label className="block text-[13px] font-medium leahe-muted mb-1.5">
            {t("studios.wins.disproveLabel")}
          </label>
          <textarea
            rows={3}
            value={beliefSupported}
            onChange={(e) => setBeliefSupported(e.target.value)}
            placeholder={t("studios.wins.disprovePlaceholder")}
            className="w-full p-4 text-[14px] leahe-input leading-relaxed"
          />
        </div>
      </div>

      <div className="flex justify-end pt-4 border-t leahe-border">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="min-h-[44px] md:min-h-[36px] px-6 py-2 rounded-xl text-xs font-semibold leahe-btn-primary flex items-center gap-1.5 disabled:opacity-50"
        >
          <CheckCircle2 className="w-4 h-4" />{" "}
          {saving ? t("common.saving") : t("studios.wins.saveBtn")}
        </button>
      </div>
    </div>
  );
}
