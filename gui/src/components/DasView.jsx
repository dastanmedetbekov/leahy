import React, { useState, useEffect } from "react";
import { ClipboardCheck, AlertCircle } from "lucide-react";
import { fetchDasQuestions, fetchDasHistory, submitDas } from "../api";
import { useI18n } from "../i18n";

export default function DasView({ showNotification }) {
  const { t, translateDasQuestion, translateDasVulnerability, formatApiError } = useI18n();
  const [questions, setQuestions] = useState([]);
  const [history, setHistory] = useState([]);
  const [answers, setAnswers] = useState({});
  const [takingTest, setTakingTest] = useState(false);
  const [validationError, setValidationError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadDas = () => {
    fetchDasQuestions()
      .then((q) => Array.isArray(q) && setQuestions(q))
      .catch(() => {});
    fetchDasHistory()
      .then((h) => Array.isArray(h) && setHistory(h))
      .catch(() => {});
  };

  useEffect(() => {
    loadDas();
  }, []);

  const handleScore = (qId, score) => {
    setAnswers((prev) => ({ ...prev, [qId]: score }));
    setValidationError("");
  };

  const handleSubmit = async () => {
    if (Object.keys(answers).length < questions.length) {
      setValidationError(
        t("das.validationIncomplete", {
          total: questions.length,
          answered: Object.keys(answers).length,
        })
      );
      return;
    }

    setSubmitting(true);
    try {
      const domainTotals = {};
      const domainCounts = {};
      questions.forEach((q) => {
        const val = answers[q.id] || 4;
        domainTotals[q.domain] = (domainTotals[q.domain] || 0) + val;
        domainCounts[q.domain] = (domainCounts[q.domain] || 0) + 1;
      });

      const domainAverages = Object.keys(domainTotals)
        .map((dom) => ({ dom, avg: domainTotals[dom] / domainCounts[dom] }))
        .sort((a, b) => b.avg - a.avg);

      const topVulns = domainAverages
        .filter((d) => d.avg >= 4.5)
        .slice(0, 3)
        .map((d) => `${d.dom} (${d.avg.toFixed(1)}/7)`);

      if (topVulns.length === 0 && domainAverages.length > 0) {
        topVulns.push(`${domainAverages[0].dom} (${domainAverages[0].avg.toFixed(1)}/7)`);
      }

      const total = Object.values(answers).reduce((a, b) => a + b, 0);

      await submitDas({
        scores: answers,
        total_score: total,
        top_vulnerabilities: topVulns.join(", "),
      });
      setTakingTest(false);
      setAnswers({});
      setValidationError("");
      showNotification(t("das.savedToast"));
      loadDas();
    } catch (err) {
      showNotification(`${t("das.saveFailed")}: ${formatApiError(err)}`, "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5 min-w-0">
      <div className="leahe-card p-5 flex flex-wrap justify-between items-center gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-bold leahe-text flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 leahe-warm-text shrink-0" />
            {t("das.title")}
          </h2>
          <p className="text-xs leahe-muted mt-0.5">{t("das.subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setTakingTest(!takingTest);
            setValidationError("");
          }}
          className="min-h-[44px] md:min-h-[36px] px-4 py-1.5 text-xs font-semibold rounded-xl leahe-btn-primary transition shrink-0"
        >
          {takingTest ? t("das.cancelAssessment") : t("das.takeAssessment")}
        </button>
      </div>

      {takingTest ? (
        <div className="leahe-card p-5 sm:p-6 space-y-5">
          <div className="text-xs font-semibold leahe-text">{t("das.scaleHint")}</div>

          <div className="space-y-4">
            {questions.map((rawQ, idx) => {
              const q = translateDasQuestion(rawQ);
              return (
                <div key={q.id} className="p-4 leahe-card-recessed space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs leahe-text font-medium leading-relaxed">
                      <span className="leahe-muted font-mono mr-2">{idx + 1}.</span>
                      {q.text}
                    </div>
                    <span className="text-[10px] px-2.5 py-0.5 rounded-full leahe-surface leahe-muted shrink-0">
                      {q.localizedDomain || q.domain}
                    </span>
                  </div>
                  <div className="grid grid-cols-7 gap-1.5">
                    {[1, 2, 3, 4, 5, 6, 7].map((val) => {
                      const active = answers[q.id] === val;
                      return (
                        <button
                          key={val}
                          type="button"
                          onClick={() => handleScore(q.id, val)}
                          className={`min-h-[44px] md:min-h-[36px] py-1 rounded-xl text-xs font-semibold transition ${
                            active ? "leahe-btn-primary" : "leahe-surface leahe-muted hover:opacity-90"
                          }`}
                        >
                          {val}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {validationError && (
            <div
              role="alert"
              className="flex items-center gap-2 text-xs leahe-pill-warm rounded-xl p-3 font-medium"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{validationError}</span>
            </div>
          )}

          <button
            type="button"
            disabled={submitting}
            onClick={handleSubmit}
            className="w-full min-h-[44px] py-2.5 rounded-xl leahe-btn-primary text-xs font-semibold transition disabled:opacity-50"
          >
            {submitting ? t("das.submittingBtn") : t("das.submitBtn")}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {history.length === 0 ? (
            <div className="leahe-card p-8 text-center leahe-muted text-xs">
              {t("das.emptyHistory")}
            </div>
          ) : (
            history.map((item) => (
              <div
                key={item.id}
                className="leahe-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold leahe-text">
                    {t("das.totalScore", { score: item.total_score })}
                  </div>
                  <div className="text-[11px] leahe-muted mt-0.5 font-mono">
                    {item.timestamp?.slice(0, 16).replace("T", " ")}
                  </div>
                  {item.top_vulnerabilities && (
                    <div className="text-[11px] leahe-warm-text mt-1 break-words">
                      {translateDasVulnerability(item.top_vulnerabilities)}
                    </div>
                  )}
                </div>
                <span
                  className={`self-start sm:self-auto px-3 py-1 rounded-full font-medium shrink-0 ${
                    item.total_score > 45 ? "leahe-pill-warm" : "leahe-pill-sage"
                  }`}
                >
                  {item.total_score > 45 ? t("das.elevatedBadge") : t("das.resilientBadge")}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
