import React, { useState } from "react";
import { BookOpen, Search } from "lucide-react";
import { useI18n } from "../i18n";

export default function ReferenceGuidesView({
  subTab,
  setSubTab,
  distortions = [],
  methods = [],
}) {
  const { t, translateDistortion, translateMethod } = useI18n();
  const [query, setQuery] = useState("");
  const currentTab = subTab === "methods" ? "methods" : "distortions";

  const localizedDistortions = distortions.map((d) => translateDistortion(d));
  const localizedMethods = methods.map((m) => translateMethod(m));

  const filteredDistortions = localizedDistortions.filter((d) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      d.name?.toLowerCase().includes(q) ||
      d.canonicalName?.toLowerCase().includes(q) ||
      d.summary?.toLowerCase().includes(q) ||
      d.description?.toLowerCase().includes(q)
    );
  });

  const filteredMethods = localizedMethods.filter((m) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      m.name?.toLowerCase().includes(q) ||
      m.category?.toLowerCase().includes(q) ||
      m.summary?.toLowerCase().includes(q) ||
      m.description?.toLowerCase().includes(q)
    );
  });

  return (
    <div className="max-w-5xl mx-auto space-y-5 min-w-0">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b leahe-border pb-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSubTab("distortions")}
            className={`min-h-[44px] md:min-h-[36px] px-4 py-2 rounded-xl text-xs font-semibold transition ${
              currentTab === "distortions" ? "leahe-btn-primary" : "leahe-btn-secondary"
            }`}
          >
            {t("guides.distortionsTab", { count: distortions.length })}
          </button>
          <button
            type="button"
            onClick={() => setSubTab("methods")}
            className={`min-h-[44px] md:min-h-[36px] px-4 py-2 rounded-xl text-xs font-semibold transition ${
              currentTab === "methods" ? "leahe-btn-primary" : "leahe-btn-secondary"
            }`}
          >
            {t("guides.methodsTab", { count: methods.length })}
          </button>
        </div>

        <div className="flex items-center gap-2 leahe-input px-3 min-h-[44px] md:min-h-[36px] sm:w-64">
          <Search className="w-3.5 h-3.5 leahe-muted shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("guides.filterPlaceholder")}
            className="w-full min-w-0 bg-transparent text-xs leahe-text focus:outline-none"
          />
        </div>
      </div>

      {currentTab === "distortions" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredDistortions.map((d) => (
            <div key={d.code} className="leahe-card p-5 space-y-2.5 text-xs min-w-0">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 leahe-warm-text shrink-0" />
                <h3 className="font-bold leahe-text">{d.name}</h3>
              </div>
              <p className="leahe-muted leading-relaxed">{d.description || d.summary}</p>
              {d.example && (
                <div className="p-3 leahe-card-recessed text-[11px] leahe-text italic">
                  {d.example}
                </div>
              )}
              {d.challenge_questions?.length > 0 && (
                <div className="pt-1 space-y-1">
                  <div className="text-[11px] font-semibold leahe-sage-text">
                    {t("guides.socraticLabel")}
                  </div>
                  <ul className="space-y-1 text-[11px] leahe-muted">
                    {d.challenge_questions.map((q, qi) => (
                      <li key={qi}>- {q}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredMethods.map((m) => (
            <div key={m.code} className="leahe-card p-5 space-y-2.5 text-xs min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold leahe-sage-text">{m.name}</span>
                <span className="text-[10px] px-2.5 py-0.5 rounded-full leahe-card-recessed leahe-muted font-mono">
                  {m.category}
                </span>
              </div>
              <p className="leahe-text text-[11px] leading-relaxed">{m.summary || m.description}</p>
              {m.when_to_use && (
                <div className="text-[11px] leahe-warm-text">
                  <span className="font-semibold leahe-muted">{t("guides.whenToUseLabel")} </span>
                  {m.when_to_use}
                </div>
              )}
              {m.example && (
                <div className="p-3 leahe-card-recessed text-[11px] leahe-muted italic whitespace-pre-line">
                  {m.example}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
