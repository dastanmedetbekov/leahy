import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from "react";
import { EN_TRANSLATIONS } from "./en";
import { RU_TRANSLATIONS } from "./ru";
import { saveLocalSettings } from "../api";

const DICTIONARIES = {
  en: EN_TRANSLATIONS,
  ru: RU_TRANSLATIONS,
};

const DISTORTION_NAME_TO_CODE = {
  "All-or-Nothing Thinking": "all_or_nothing",
  Overgeneralization: "overgeneralization",
  "Mental Filter": "mental_filter",
  "Disqualifying the Positive": "disqualifying_positive",
  "Mind Reading (Jumping to Conclusions)": "jumping_mind_reading",
  "Fortune Telling (Jumping to Conclusions)": "jumping_fortune_telling",
  "Catastrophizing (Magnification/Minimization)": "catastrophizing",
  "Emotional Reasoning": "emotional_reasoning",
  "'Should' & 'Must' Statements": "should_statements",
  "Labeling and Mislabeling": "labeling",
  "Personalization (Self-Blame)": "personalization",
  "Personalization and Blame": "personalization",
  "Minimization (The Shrinking Binoculars)": "minimization",
  "Other-Blame (Externalizing)": "other_blame",
};

const CODE_TO_EN_DISTORTION_NAME = Object.fromEntries(
  Object.entries(DISTORTION_NAME_TO_CODE)
    .filter(([name]) => name !== "Personalization and Blame")
    .map(([name, code]) => [code, name])
);

const DISTORTION_LOOKUP_LOWER = {};
Object.entries(DISTORTION_NAME_TO_CODE).forEach(([name, code]) => {
  DISTORTION_LOOKUP_LOWER[name.toLowerCase()] = code;
  DISTORTION_LOOKUP_LOWER[code.toLowerCase()] = code;
});

function normalizeDistortionCode(val) {
  const cleaned = String(val || "").trim();
  if (!cleaned) return "";
  return DISTORTION_LOOKUP_LOWER[cleaned.toLowerCase()] || cleaned;
}

function distortionMatches(a, b) {
  const na = normalizeDistortionCode(a);
  const nb = normalizeDistortionCode(b);
  return Boolean(na && nb && na === nb);
}

const EN_METHOD_NAMES = {
  double_standard: "The Double-Standard Technique",
  cost_benefit: "Cost-Benefit Analysis",
  downward_arrow: "The Downward / Vertical Arrow Technique",
  shades_of_grey: "Thinking in Shades of Grey",
  semantic_method: "The Semantic Method",
  define_terms: "Define Terms",
  reattribution: "Reattribution / Responsibility Pie",
  experimental_technique: "The Experimental Technique",
  what_if_decatastrophize: "The 'What-If' Technique (Decatastrophizing)",
  positive_reframing: "Positive Reframing (TEAM-CBT)",
  classic_evidence: "Classic Evidence Examination",
  triple_column: "Triple-Column Technique",
};

function getByPath(obj, path) {
  if (!obj || !path) return undefined;
  const parts = String(path).split(".");
  let cur = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = cur[part];
  }
  return cur;
}

function interpolate(template, vars) {
  if (typeof template !== "string") return template;
  if (!vars || typeof vars !== "object") return template;
  return template.replace(/\{(\w+)\}/g, (_, k) =>
    vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : `{${k}}`
  );
}

const I18nContext = createContext(null);

export function LanguageProvider({ children, initialLang }) {
  const [lang, setLangState] = useState(() => {
    if (initialLang === "ru" || initialLang === "en") return initialLang;
    try {
      const stored = localStorage.getItem("leahe_lang");
      if (stored === "ru" || stored === "en") return stored;
    } catch {}
    return "en";
  });

  useEffect(() => {
    try {
      document.documentElement.lang = lang;
    } catch {}
  }, [lang]);

  const setLang = useCallback((nextLang, { persistRemote = true } = {}) => {
    const normalized = nextLang === "ru" ? "ru" : "en";
    setLangState(normalized);
    try {
      localStorage.setItem("leahe_lang", normalized);
      document.documentElement.lang = normalized;
    } catch {}
    if (persistRemote) {
      saveLocalSettings({ ui: { language: normalized } }).catch(() => {});
    }
  }, []);

  const t = useCallback(
    (key, varsOrFallback, maybeVars) => {
      let vars = varsOrFallback;
      let fallback;
      if (typeof varsOrFallback === "string") {
        fallback = varsOrFallback;
        vars = maybeVars;
      }
      const primary = getByPath(DICTIONARIES[lang], key);
      const secondary = primary === undefined ? getByPath(EN_TRANSLATIONS, key) : undefined;
      const val = primary !== undefined ? primary : secondary;
      if (typeof val === "string") {
        return interpolate(val, vars);
      }
      if (val !== undefined) return val;
      return fallback !== undefined ? interpolate(fallback, vars) : key;
    },
    [lang]
  );

  const translateEmotion = useCallback(
    (emotion) => {
      if (!emotion) return "";
      const map = DICTIONARIES[lang]?.emotions || {};
      return map[emotion] || EN_TRANSLATIONS.emotions?.[emotion] || emotion;
    },
    [lang]
  );

  const translateEmotionCategory = useCallback(
    (category) => {
      if (!category) return "";
      const map = DICTIONARIES[lang]?.emotionCategories || {};
      return map[category] || EN_TRANSLATIONS.emotionCategories?.[category] || category;
    },
    [lang]
  );

  const translateDistortion = useCallback(
    (distortionObjOrName) => {
      if (!distortionObjOrName) return null;
      if (typeof distortionObjOrName === "string") {
        const code = DISTORTION_NAME_TO_CODE[distortionObjOrName] || distortionObjOrName;
        if (lang === "ru" && RU_TRANSLATIONS.distortions?.[code]) {
          return RU_TRANSLATIONS.distortions[code].name;
        }
        return CODE_TO_EN_DISTORTION_NAME[code] || distortionObjOrName;
      }
      const code =
        distortionObjOrName.code || DISTORTION_NAME_TO_CODE[distortionObjOrName.name];
      if (lang === "ru" && code && RU_TRANSLATIONS.distortions?.[code]) {
        const tr = RU_TRANSLATIONS.distortions[code];
        return {
          ...distortionObjOrName,
          name: tr.name,
          summary: tr.summary,
          description: tr.description,
          example: tr.example,
          challenge_questions: tr.challenge_questions || distortionObjOrName.challenge_questions,
          canonicalName: distortionObjOrName.name,
        };
      }
      return {
        ...distortionObjOrName,
        canonicalName: distortionObjOrName.name,
      };
    },
    [lang]
  );

  const translateDistortionName = useCallback(
    (name) => {
      if (!name) return "";
      const code = DISTORTION_NAME_TO_CODE[name] || name;
      if (lang === "ru" && RU_TRANSLATIONS.distortions?.[code]) {
        return RU_TRANSLATIONS.distortions[code].name;
      }
      return CODE_TO_EN_DISTORTION_NAME[code] || name;
    },
    [lang]
  );

  const translateMethod = useCallback(
    (methodOrCode) => {
      if (!methodOrCode) return null;
      if (typeof methodOrCode === "string") {
        if (lang === "ru" && RU_TRANSLATIONS.burnsMethods?.[methodOrCode]) {
          return RU_TRANSLATIONS.burnsMethods[methodOrCode].name;
        }
        if (methodOrCode === "classic_evidence") return lang === "ru" ? "Классический разбор" : EN_METHOD_NAMES.classic_evidence;
        if (methodOrCode === "triple_column") return lang === "ru" ? "Техника 3 колонок" : EN_METHOD_NAMES.triple_column;
        return EN_METHOD_NAMES[methodOrCode] || methodOrCode;
      }
      const code = methodOrCode.code;
      if (lang === "ru" && code && RU_TRANSLATIONS.burnsMethods?.[code]) {
        const tr = RU_TRANSLATIONS.burnsMethods[code];
        return {
          ...methodOrCode,
          name: tr.name || methodOrCode.name,
          category: tr.category || methodOrCode.category,
          summary: tr.summary || methodOrCode.summary,
          description: tr.description || methodOrCode.description,
          when_to_use: tr.when_to_use || methodOrCode.when_to_use,
          guided_prompts: tr.guided_prompts || methodOrCode.guided_prompts,
          example: tr.example || methodOrCode.example,
        };
      }
      return methodOrCode;
    },
    [lang]
  );

  const translateQualityRating = useCallback(
    (rating) => {
      if (!rating) return "";
      const map = DICTIONARIES[lang]?.qualityCheck?.ratings || {};
      return map[rating] || rating;
    },
    [lang]
  );

  const translateQualityCriterion = useCallback(
    (criterionName) => {
      if (!criterionName) return "";
      const map = DICTIONARIES[lang]?.qualityCheck?.criteria || {};
      return map[criterionName] || criterionName;
    },
    [lang]
  );

  const translateQualityRecommendation = useCallback(
    (rec) => {
      if (!rec || lang !== "ru") return rec;
      const list = RU_TRANSLATIONS.qualityCheck?.recommendations || [];
      const found = list.find((item) => rec.includes(item.match));
      return found ? found.ru : rec;
    },
    [lang]
  );

  const translateDasDomain = useCallback(
    (domain) => {
      if (!domain) return "";
      const map = DICTIONARIES[lang]?.das?.domains || {};
      return map[domain] || domain;
    },
    [lang]
  );

  const translateDasQuestion = useCallback(
    (q) => {
      if (!q) return q;
      const localizedText = DICTIONARIES[lang]?.das?.questions?.[q.id] || q.text;
      const localizedDomain = translateDasDomain(q.domain);
      return {
        ...q,
        text: localizedText,
        localizedDomain,
      };
    },
    [lang, translateDasDomain]
  );

  const translateDasVulnerability = useCallback(
    (raw) => {
      if (!raw || lang !== "ru") return raw || "";
      let out = String(raw);
      const domains = RU_TRANSLATIONS.das?.domains || {};
      Object.entries(domains).forEach(([enDom, ruDom]) => {
        out = out.split(enDom).join(ruDom);
      });
      out = out.replace(/\(Score:\s*/g, "(Балл: ");
      return out;
    },
    [lang]
  );

  const translateEntryType = useCallback(
    (entryType) => {
      if (!entryType) return "";
      const map = DICTIONARIES[lang]?.entryTypes || {};
      return map[entryType] || entryType;
    },
    [lang]
  );

  const formatApiError = useCallback(
    (err) => {
      const raw = typeof err === "string" ? err : err?.message || "";
      if (!raw) return t("errors.requestFailed");
      if (raw.includes("repo_dir is required")) return t("errors.repoDirRequired");
      if (raw.includes("Failed to fetch") || raw.includes("NetworkError")) {
        return t("errors.networkError");
      }
      if (raw.includes("Note not found")) return t("errors.noteNotFound");
      if (raw.includes("Entry not found")) return t("errors.entryNotFound");
      if (raw.includes("Invalid JSON")) return t("errors.invalidJson");
      if (raw.startsWith("Request failed")) {
        return raw.replace("Request failed", t("errors.requestFailed"));
      }
      return raw;
    },
    [t]
  );

  const value = useMemo(
    () => ({
      lang,
      setLang,
      t,
      translateEmotion,
      translateEmotionCategory,
      translateDistortion,
      translateDistortionName,
      translateMethod,
      translateQualityRating,
      translateQualityCriterion,
      translateQualityRecommendation,
      translateDasDomain,
      translateDasQuestion,
      translateDasVulnerability,
      translateEntryType,
      normalizeDistortionCode,
      distortionMatches,
      formatApiError,
    }),
    [
      lang,
      setLang,
      t,
      translateEmotion,
      translateEmotionCategory,
      translateDistortion,
      translateDistortionName,
      translateMethod,
      translateQualityRating,
      translateQualityCriterion,
      translateQualityRecommendation,
      translateDasDomain,
      translateDasQuestion,
      translateDasVulnerability,
      translateEntryType,
      formatApiError,
    ]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    return {
      lang: "en",
      setLang: () => {},
      t: (k) => getByPath(EN_TRANSLATIONS, k) || k,
      translateEmotion: (v) => v,
      translateEmotionCategory: (v) => v,
      translateDistortion: (v) => v,
      translateDistortionName: (v) => v,
      translateMethod: (v) => v,
      translateQualityRating: (v) => v,
      translateQualityCriterion: (v) => v,
      translateQualityRecommendation: (v) => v,
      translateDasDomain: (v) => v,
      translateDasQuestion: (q) => q,
      translateDasVulnerability: (v) => v,
      translateEntryType: (v) => v,
      normalizeDistortionCode,
      distortionMatches,
      formatApiError: (e) => (typeof e === "string" ? e : e?.message || "Request failed"),
    };
  }
  return ctx;
}
