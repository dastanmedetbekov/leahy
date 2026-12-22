import React, { useState, useEffect } from "react";
import {
  Plus,
  Trash2,
  Scale,
  ArrowRight,
  ChevronRight,
  CheckCircle2,
  Circle,
  ArrowUp,
  ArrowDown,
  Check,
  Layers,
  AlertCircle,
} from "lucide-react";
import {
  createExperiment,
  completeExperiment,
  deleteExperiment,
  createTask,
  completeTask,
  deleteTask,
  createLadder,
  buildLadder,
  addLadderStep,
  practiceLadderStep,
  deleteLadder,
  deleteExposureStep,
  createAction,
  toggleAction,
  deleteAction,
} from "../api";
import { useI18n } from "../i18n";

export default function BehavioralLabView({
  subTab,
  setSubTab,
  experiments,
  tasks,
  ladders,
  actions,
  onRefresh,
  showNotification,
  onConfirm,
}) {
  const { t } = useI18n();

  const tabs = [
    { id: "experiments", label: t("behavioral.tabs.experiments", { count: experiments.length }) },
    { id: "procrastination", label: t("behavioral.tabs.procrastination", { count: tasks.length }) },
    { id: "ladders", label: t("behavioral.tabs.ladders", { count: ladders.length }) },
    { id: "actions", label: t("behavioral.tabs.actions", { count: actions.length }) },
  ];

  return (
    <div className="max-w-5xl mx-auto space-y-5 min-w-0">
      <div className="flex flex-wrap border-b leahe-border pb-3 gap-2">
        {tabs.map((tabItem) => (
          <button
            key={tabItem.id}
            type="button"
            onClick={() => setSubTab(tabItem.id)}
            className={`min-h-[44px] md:min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold transition ${
              subTab === tabItem.id ? "leahe-btn-primary" : "leahe-btn-secondary"
            }`}
          >
            {tabItem.label}
          </button>
        ))}
      </div>

      {subTab === "experiments" && (
        <ExperimentsManager
          experiments={experiments}
          onRefresh={onRefresh}
          showNotification={showNotification}
          onConfirm={onConfirm}
        />
      )}
      {subTab === "procrastination" && (
        <ProcrastinationManager
          tasks={tasks}
          onRefresh={onRefresh}
          showNotification={showNotification}
          onConfirm={onConfirm}
        />
      )}
      {subTab === "ladders" && (
        <LaddersManager
          ladders={ladders}
          onRefresh={onRefresh}
          showNotification={showNotification}
          onConfirm={onConfirm}
        />
      )}
      {subTab === "actions" && (
        <ActionsManager
          actions={actions}
          onRefresh={onRefresh}
          showNotification={showNotification}
          onConfirm={onConfirm}
        />
      )}
    </div>
  );
}

function ExperimentsManager({ experiments, onRefresh, showNotification, onConfirm }) {
  const { t, formatApiError } = useI18n();
  const [filter, setFilter] = useState("all");
  const [creating, setCreating] = useState(false);
  const [completingId, setCompletingId] = useState(null);

  const [title, setTitle] = useState("");
  const [fearPrediction, setFearPrediction] = useState("");
  const [predictedBelief, setPredictedBelief] = useState(80);
  const [experimentPlan, setExperimentPlan] = useState("");
  const [createError, setCreateError] = useState("");

  const [actualOutcome, setActualOutcome] = useState("");
  const [actualSeverity, setActualSeverity] = useState(15);
  const [fearRealized, setFearRealized] = useState(false);
  const [conclusion, setConclusion] = useState("");
  const [completeError, setCompleteError] = useState("");

  const handleCreate = async () => {
    if (!title.trim() || !fearPrediction.trim()) {
      setCreateError(t("behavioral.experiments.validationCreate"));
      return;
    }
    setCreateError("");
    try {
      await createExperiment({
        title: title.trim(),
        fear_prediction: fearPrediction.trim(),
        predicted_belief: predictedBelief,
        experiment_plan: experimentPlan.trim(),
      });
      setCreating(false);
      setTitle("");
      setFearPrediction("");
      setExperimentPlan("");
      showNotification(t("behavioral.experiments.createdToast"));
      onRefresh();
    } catch (err) {
      showNotification(formatApiError(err), "error");
    }
  };

  const handleComplete = async (id) => {
    if (!actualOutcome.trim()) {
      setCompleteError(t("behavioral.experiments.validationComplete"));
      return;
    }
    setCompleteError("");
    try {
      await completeExperiment(id, {
        actual_outcome: actualOutcome.trim(),
        actual_severity: actualSeverity,
        fear_realized: fearRealized,
        conclusion: conclusion.trim(),
      });
      setCompletingId(null);
      setActualOutcome("");
      setConclusion("");
      showNotification(t("behavioral.experiments.completedToast"));
      onRefresh();
    } catch (err) {
      showNotification(formatApiError(err), "error");
    }
  };

  const filteredExperiments = (experiments || []).filter((exp) => {
    if (filter === "pending") return !exp.is_completed;
    if (filter === "completed") return exp.is_completed;
    return true;
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: "all", label: `${t("common.all")} (${experiments.length})` },
            {
              id: "pending",
              label: `${t("common.pending")} (${experiments.filter((e) => !e.is_completed).length})`,
            },
            {
              id: "completed",
              label: `${t("common.completed")} (${experiments.filter((e) => e.is_completed).length})`,
            },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`min-h-[44px] md:min-h-[34px] px-3.5 py-1 rounded-xl text-xs font-semibold ${
                filter === f.id ? "leahe-btn-primary" : "leahe-btn-secondary"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            setCreating(!creating);
            setCreateError("");
          }}
          className="min-h-[44px] md:min-h-[36px] px-4 py-1.5 text-xs font-semibold rounded-xl leahe-btn-primary transition flex items-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" />
          {t("behavioral.experiments.newBtn")}
        </button>
      </div>

      {creating && (
        <div className="leahe-card p-5 space-y-4 animate-fade-in">
          <div className="text-xs font-bold leahe-sage-text">
            {t("behavioral.experiments.createTitle")}
          </div>

          {createError && (
            <div
              role="alert"
              className="p-3 rounded-xl leahe-pill-warm text-xs font-medium flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{createError}</span>
            </div>
          )}

          <input
            type="text"
            placeholder={t("behavioral.experiments.titlePlaceholder")}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (createError) setCreateError("");
            }}
            className={`w-full min-h-[44px] md:min-h-[38px] px-3 py-2 text-xs leahe-input ${
              createError && !title.trim() ? "leahe-input-error" : ""
            }`}
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs leahe-muted mb-1">
                {t("behavioral.experiments.fearLabel")}
              </label>
              <textarea
                rows={2}
                placeholder={t("behavioral.experiments.fearPlaceholder")}
                value={fearPrediction}
                onChange={(e) => {
                  setFearPrediction(e.target.value);
                  if (createError) setCreateError("");
                }}
                className={`w-full p-2.5 text-xs leahe-input ${
                  createError && !fearPrediction.trim() ? "leahe-input-error" : ""
                }`}
              />
            </div>
            <div>
              <label className="block text-xs leahe-muted mb-1">
                {t("behavioral.experiments.beliefLabel")}{" "}
                <span className="leahe-warm-text font-bold">{predictedBelief}%</span>
              </label>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={predictedBelief}
                onChange={(e) => setPredictedBelief(Number(e.target.value))}
                className="w-full h-8 leahe-range-warm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs leahe-muted mb-1">
              {t("behavioral.experiments.planLabel")}
            </label>
            <input
              type="text"
              placeholder={t("behavioral.experiments.planPlaceholder")}
              value={experimentPlan}
              onChange={(e) => setExperimentPlan(e.target.value)}
              className="w-full min-h-[44px] md:min-h-[38px] px-3 py-2 text-xs leahe-input"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="min-h-[44px] md:min-h-[36px] px-4 py-1.5 text-xs rounded-xl leahe-btn-secondary"
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              onClick={handleCreate}
              className="min-h-[44px] md:min-h-[36px] px-4 py-1.5 text-xs font-semibold rounded-xl leahe-btn-primary"
            >
              {t("behavioral.experiments.saveBtn")}
            </button>
          </div>
        </div>
      )}

      {filteredExperiments.length === 0 ? (
        <div className="leahe-card p-8 text-center leahe-muted text-xs">
          <p>{t("behavioral.experiments.empty")}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredExperiments.map((exp) => (
            <div key={exp.id} className="leahe-card p-5 flex flex-col gap-3 min-w-0">
              <div className="flex items-center justify-between gap-2 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{
                      backgroundColor: exp.is_completed
                        ? "var(--leahe-accent)"
                        : "var(--leahe-warm)",
                    }}
                  />
                  <span className="text-xs font-bold leahe-text truncate">{exp.title}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`text-[10px] px-2.5 py-0.5 rounded-full font-semibold uppercase ${
                      exp.is_completed ? "leahe-pill-sage" : "leahe-pill-warm"
                    }`}
                  >
                    {exp.is_completed
                      ? t("behavioral.experiments.statusCompleted")
                      : t("behavioral.experiments.statusPending")}
                  </span>
                  <button
                    type="button"
                    aria-label={t("common.delete")}
                    onClick={() =>
                      onConfirm({
                        title: t("behavioral.experiments.deleteTitle"),
                        message: t("behavioral.experiments.deleteMessage", { title: exp.title }),
                        confirmLabel: t("common.delete"),
                        onConfirm: async () => {
                          try {
                            await deleteExperiment(exp.id);
                            showNotification(t("behavioral.experiments.deletedToast"));
                            onRefresh();
                          } catch (err) {
                            showNotification(formatApiError(err), "error");
                          }
                        },
                      })
                    }
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl leahe-muted hover:opacity-80"
                  >
                    <Trash2 className="w-3.5 h-3.5 leahe-warm-text" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs leahe-card-recessed p-3.5">
                <div className="min-w-0">
                  <span className="leahe-muted">
                    {t("behavioral.experiments.predictionLabel", {
                      belief: exp.predicted_belief,
                    })}
                  </span>
                  <p className="leahe-text font-medium mt-0.5 break-words">{exp.fear_prediction}</p>
                </div>
                <div className="min-w-0">
                  <span className="leahe-muted">{t("behavioral.experiments.planPrefix")}</span>
                  <p className="leahe-text font-medium mt-0.5 break-words">{exp.experiment_plan}</p>
                </div>
              </div>

              {exp.is_completed ? (
                <div
                  className="p-3.5 rounded-2xl text-xs space-y-1"
                  style={{
                    backgroundColor: "var(--leahe-accent-soft)",
                    border: "1px solid var(--leahe-accent-border)",
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="leahe-sage-text font-semibold">
                      {t("behavioral.experiments.actualOutcome")}
                    </span>
                    {exp.fear_prediction_error !== null && exp.fear_prediction_error !== undefined && (
                      <span className="text-[11px] font-mono leahe-sage-text">
                        {t("behavioral.experiments.predictionError", {
                          val:
                            exp.fear_prediction_error > 0
                              ? `+${exp.fear_prediction_error}`
                              : exp.fear_prediction_error,
                        })}
                      </span>
                    )}
                  </div>
                  <p className="leahe-text break-words">{exp.actual_outcome}</p>
                  {exp.conclusion && (
                    <p className="leahe-muted text-[11px] pt-1">
                      <span className="font-medium leahe-text">
                        {t("behavioral.experiments.conclusionPrefix")}
                      </span>{" "}
                      {exp.conclusion}
                    </p>
                  )}
                </div>
              ) : completingId === exp.id ? (
                <div className="leahe-card-recessed p-4 space-y-3">
                  <div className="text-xs font-semibold leahe-sage-text">
                    {t("behavioral.experiments.recordOutcomeTitle")}
                  </div>
                  {completeError && (
                    <div
                      role="alert"
                      className="p-2.5 rounded-xl leahe-pill-warm text-xs font-medium flex items-center gap-2"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{completeError}</span>
                    </div>
                  )}
                  <textarea
                    rows={2}
                    placeholder={t("behavioral.experiments.actualOutcomePlaceholder")}
                    value={actualOutcome}
                    onChange={(e) => {
                      setActualOutcome(e.target.value);
                      if (completeError) setCompleteError("");
                    }}
                    className={`w-full p-2.5 text-xs leahe-input ${
                      completeError && !actualOutcome.trim() ? "leahe-input-error" : ""
                    }`}
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center text-xs">
                    <label className="flex items-center gap-2 cursor-pointer leahe-text min-h-[36px]">
                      <input
                        type="checkbox"
                        checked={fearRealized}
                        onChange={(e) => setFearRealized(e.target.checked)}
                        className="w-4 h-4 leahe-checkbox-warm"
                      />
                      {t("behavioral.experiments.fearRealized")}
                    </label>
                    <div>
                      <span className="text-[11px] leahe-muted">
                        {t("behavioral.experiments.actualSeverity")}{" "}
                        <b className="leahe-text">{actualSeverity}%</b>
                      </span>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        step="5"
                        value={actualSeverity}
                        onChange={(e) => setActualSeverity(Number(e.target.value))}
                        className="w-full leahe-range-sage"
                      />
                    </div>
                  </div>
                  <input
                    type="text"
                    placeholder={t("behavioral.experiments.conclusionPlaceholder")}
                    value={conclusion}
                    onChange={(e) => setConclusion(e.target.value)}
                    className="w-full min-h-[44px] md:min-h-[36px] px-3 text-xs leahe-input"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCompletingId(null);
                        setCompleteError("");
                      }}
                      className="min-h-[44px] md:min-h-[34px] px-3 py-1 text-xs rounded-xl leahe-btn-secondary"
                    >
                      {t("common.cancel")}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleComplete(exp.id)}
                      className="min-h-[44px] md:min-h-[34px] px-3.5 py-1 text-xs font-semibold rounded-xl leahe-btn-primary"
                    >
                      {t("behavioral.experiments.finishBtn")}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setCompletingId(exp.id);
                    setCompleteError("");
                  }}
                  className="self-start min-h-[44px] md:min-h-[34px] px-3.5 py-1.5 text-xs rounded-xl leahe-btn-secondary font-medium transition"
                >
                  {t("behavioral.experiments.logResultBtn")}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ProcrastinationManager({ tasks, onRefresh, showNotification, onConfirm }) {
  const { t, formatApiError } = useI18n();
  const [filter, setFilter] = useState("all");
  const [taskName, setTaskName] = useState("");
  const [predDiff, setPredDiff] = useState(70);
  const [predPlea, setPredPlea] = useState(30);

  const [completingId, setCompletingId] = useState(null);
  const [actDiff, setActDiff] = useState(40);
  const [actPlea, setActPlea] = useState(70);

  const handleCreate = async () => {
    if (!taskName.trim()) return;
    try {
      await createTask({
        task_name: taskName.trim(),
        predicted_difficulty: predDiff,
        predicted_pleasure: predPlea,
      });
      setTaskName("");
      showNotification(t("behavioral.pleasure.createdToast"));
      onRefresh();
    } catch (err) {
      showNotification(formatApiError(err), "error");
    }
  };

  const handleComplete = async (id) => {
    try {
      await completeTask(id, {
        actual_difficulty: actDiff,
        actual_pleasure: actPlea,
      });
      setCompletingId(null);
      showNotification(t("behavioral.pleasure.completedToast"));
      onRefresh();
    } catch (err) {
      showNotification(formatApiError(err), "error");
    }
  };

  const filteredTasks = (tasks || []).filter((item) => {
    if (filter === "pending") return item.status !== "completed";
    if (filter === "completed") return item.status === "completed";
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="leahe-card p-5 space-y-4">
        <div className="text-xs font-bold leahe-text">{t("behavioral.pleasure.title")}</div>
        <p className="text-[11px] leahe-muted">{t("behavioral.pleasure.subtitle")}</p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
          <input
            type="text"
            placeholder={t("behavioral.pleasure.taskPlaceholder")}
            value={taskName}
            onChange={(e) => setTaskName(e.target.value)}
            className="w-full min-h-[44px] md:min-h-[38px] px-3 py-2 text-xs leahe-input"
          />
          <div>
            <label className="text-[11px] leahe-muted block">
              {t("behavioral.pleasure.predDiff")}{" "}
              <b className="leahe-warm-text">{predDiff}%</b>
            </label>
            <input
              type="range"
              min="0"
              max="100"
              step="5"
              value={predDiff}
              onChange={(e) => setPredDiff(Number(e.target.value))}
              className="w-full h-8 leahe-range-warm"
            />
          </div>
          <div>
            <label className="text-[11px] leahe-muted block">
              {t("behavioral.pleasure.predPlea")}{" "}
              <b className="leahe-sage-text">{predPlea}%</b>
            </label>
            <input
              type="range"
              min="0"
              max="100"
              step="5"
              value={predPlea}
              onChange={(e) => setPredPlea(Number(e.target.value))}
              className="w-full h-8 leahe-range-sage"
            />
          </div>
        </div>
        <button
          type="button"
          onClick={handleCreate}
          disabled={!taskName.trim()}
          className="min-h-[44px] md:min-h-[36px] px-4 py-1.5 text-xs font-semibold rounded-xl leahe-btn-primary transition disabled:opacity-50"
        >
          {t("behavioral.pleasure.addBtn")}
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          { id: "all", label: `${t("common.all")} (${tasks.length})` },
          {
            id: "pending",
            label: `${t("common.pending")} (${tasks.filter((x) => x.status !== "completed").length})`,
          },
          {
            id: "completed",
            label: `${t("common.completed")} (${tasks.filter((x) => x.status === "completed").length})`,
          },
        ].map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            className={`min-h-[44px] md:min-h-[34px] px-3.5 py-1 rounded-xl text-xs font-semibold ${
              filter === f.id ? "leahe-btn-primary" : "leahe-btn-secondary"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {filteredTasks.length === 0 ? (
        <div className="leahe-card p-8 text-center leahe-muted text-xs">
          <p>{t("behavioral.pleasure.empty")}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredTasks.map((item) => (
            <div
              key={item.id}
              className="leahe-card p-4 sm:p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 min-w-0"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{
                      backgroundColor:
                        item.status === "completed" ? "var(--leahe-accent)" : "var(--leahe-warm)",
                    }}
                  />
                  <span className="text-xs font-bold leahe-text break-words">{item.task_name}</span>
                </div>
                <div className="text-[11px] leahe-muted flex flex-wrap gap-x-4 gap-y-1">
                  <span>
                    {t("behavioral.pleasure.predDiffShort")}{" "}
                    <b className="leahe-text">{item.predicted_difficulty}%</b>
                  </span>
                  <span>
                    {t("behavioral.pleasure.predPleaShort")}{" "}
                    <b className="leahe-text">{item.predicted_pleasure}%</b>
                  </span>
                  {item.status === "completed" && (
                    <>
                      <span>
                        {t("behavioral.pleasure.actDiffShort")}{" "}
                        <b className="leahe-sage-text">{item.actual_difficulty}%</b>
                      </span>
                      <span>
                        {t("behavioral.pleasure.actPleaShort")}{" "}
                        <b className="leahe-sage-text">{item.actual_pleasure}%</b>
                      </span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 self-stretch md:self-auto justify-end">
                {item.status === "completed" ? (
                  <span className="text-[11px] font-semibold leahe-pill-sage px-2.5 py-1 rounded-xl">
                    {t("common.completed")}
                  </span>
                ) : completingId === item.id ? (
                  <div className="flex flex-wrap items-center gap-3 leahe-card-recessed p-2.5">
                    <div className="text-[10px] leahe-muted">
                      <span>
                        {t("behavioral.pleasure.actDiffInput")} {actDiff}%
                      </span>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        value={actDiff}
                        onChange={(e) => setActDiff(Number(e.target.value))}
                        className="w-20 leahe-range-warm block"
                      />
                    </div>
                    <div className="text-[10px] leahe-muted">
                      <span>
                        {t("behavioral.pleasure.actPleaInput")} {actPlea}%
                      </span>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        value={actPlea}
                        onChange={(e) => setActPlea(Number(e.target.value))}
                        className="w-20 leahe-range-sage block"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleComplete(item.id)}
                      className="min-h-[36px] px-3 py-1 text-[11px] leahe-btn-primary rounded-xl font-semibold"
                    >
                      {t("common.save")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCompletingId(null)}
                      className="min-h-[36px] px-3 py-1 text-[11px] leahe-btn-secondary rounded-xl"
                    >
                      {t("common.cancel")}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setCompletingId(item.id)}
                    className="min-h-[44px] md:min-h-[34px] px-3.5 py-1 text-xs rounded-xl leahe-btn-secondary font-medium"
                  >
                    {t("behavioral.pleasure.logCompletion")}
                  </button>
                )}

                <button
                  type="button"
                  aria-label={t("common.delete")}
                  onClick={() =>
                    onConfirm({
                      title: t("behavioral.pleasure.deleteTitle"),
                      message: t("behavioral.pleasure.deleteMessage", { name: item.task_name }),
                      confirmLabel: t("common.delete"),
                      onConfirm: async () => {
                        try {
                          await deleteTask(item.id);
                          showNotification(t("behavioral.pleasure.deletedToast"));
                          onRefresh();
                        } catch (err) {
                          showNotification(formatApiError(err), "error");
                        }
                      },
                    })
                  }
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl leahe-muted hover:opacity-80"
                >
                  <Trash2 className="w-3.5 h-3.5 leahe-warm-text" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function FearComparatorBuilder({ onCreated, onCancel, showNotification }) {
  const { t, lang, formatApiError } = useI18n();
  const [phase, setPhase] = useState("brainstorm");
  const [theme, setTheme] = useState("");
  const [rawItemsText, setRawItemsText] = useState("");
  const [validationError, setValidationError] = useState("");

  const [unrankedItems, setUnrankedItems] = useState([]);
  const [sortedList, setSortedList] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(1);
  const [low, setLow] = useState(0);
  const [high, setHigh] = useState(0);
  const [comparisonCount, setComparisonCount] = useState(0);
  const [rankedSteps, setRankedSteps] = useState([]);

  const applyPreset = (presetTheme, items) => {
    setTheme(presetTheme);
    setRawItemsText(items.join("\n"));
    setValidationError("");
  };

  const presets =
    lang === "ru"
      ? {
          social: {
            theme: "Уверенность в общении и знакомство",
            items: [
              "Поговорить с другом или знакомым",
              "Спросить бариста о рекомендации напитка",
              "Установить зрительный контакт, улыбнуться и поздороваться",
              "Спросить дорогу и добавить короткий комментарий",
              "Сделать искренний комплимент",
              "Начать двухминутный разговор в книжном магазине",
            ],
          },
          speaking: {
            theme: "Публичные выступления и презентации",
            items: [
              "Задать 1 вопрос на созвоне команды из 5 человек",
              "Рассказать о статусе проекта за 2 минуты",
              "Провести неформальную 15-минутную ретроспективу",
              "Провести презентацию со слайдами перед руководством",
            ],
          },
          assertive: {
            theme: "Личные границы и умение говорить «Нет»",
            items: [
              "Вежливо отклонить навязчивый рекламный звонок",
              "Попросить официанта заменить перепутанный заказ",
              "Отказать другу без лишних извинений",
              "Обсудить и скорректировать нереалистичный дедлайн",
            ],
          },
        }
      : {
          social: {
            theme: "Social confidence & approaching others",
            items: [
              "Chat with a friend or acquaintance",
              "Ask a barista for a coffee recommendation",
              "Make eye contact, smile, and say hello",
              "Ask someone for directions and add a brief comment",
              "Give a sincere compliment and move on",
              "Start a 2-minute conversation in a bookstore",
            ],
          },
          speaking: {
            theme: "Public speaking & group presentation",
            items: [
              "Ask 1 question in a 5-person team sync",
              "Speak for 2 minutes sharing a project update",
              "Lead an informal 15-minute retrospective",
              "Deliver a formal slide presentation to stakeholders",
            ],
          },
          assertive: {
            theme: "Social boundaries & saying No",
            items: [
              "Politely decline an unsolicited sales call",
              "Ask a waiter to correct an incorrect order",
              "Tell a friend I cannot attend without over-apologizing",
              "Push back on an unrealistic work deadline",
            ],
          },
        };

  const startComparison = () => {
    const lines = rawItemsText
      .split("\n")
      .map((s) => s.trim().replace(/^[-*\d.]+\s*/, ""))
      .filter((s) => s.length > 0);

    if (lines.length < 2) {
      setValidationError(t("behavioral.ladders.builder.minItemsError"));
      return;
    }

    setValidationError("");
    setUnrankedItems(lines);
    setSortedList([lines[0]]);
    setCurrentIndex(1);
    setLow(0);
    setHigh(1);
    setComparisonCount(1);
    setPhase("compare");
  };

  const finishSorting = (finalSorted) => {
    const count = finalSorted.length;
    const minSuds = 15;
    const maxSuds = 95;
    const stepSize = count > 1 ? (maxSuds - minSuds) / (count - 1) : 0;

    const steps = finalSorted.map((desc, i) => ({
      description: desc,
      target_suds: count === 1 ? 50 : Math.round(minSuds + i * stepSize),
    }));

    setRankedSteps(steps);
    setPhase("preview");
  };

  const handleComparisonChoice = (choice) => {
    const mid = Math.floor((low + high) / 2);
    let nextLow = low;
    let nextHigh = high;
    let insertIdx = null;

    if (choice === 0) {
      insertIdx = mid;
    } else if (choice === 1) {
      nextLow = mid + 1;
    } else {
      nextHigh = mid;
    }

    if (insertIdx !== null || nextLow >= nextHigh) {
      const newSorted = [...sortedList];
      newSorted.splice(insertIdx !== null ? insertIdx : nextLow, 0, unrankedItems[currentIndex]);

      const nextItemIndex = currentIndex + 1;
      if (nextItemIndex < unrankedItems.length) {
        setSortedList(newSorted);
        setCurrentIndex(nextItemIndex);
        setLow(0);
        setHigh(newSorted.length);
        setComparisonCount((c) => c + 1);
      } else {
        finishSorting(newSorted);
      }
    } else {
      setLow(nextLow);
      setHigh(nextHigh);
      setComparisonCount((c) => c + 1);
    }
  };

  const moveStep = (index, direction) => {
    const target = index + direction;
    if (target < 0 || target >= rankedSteps.length) return;
    const copy = [...rankedSteps];
    const temp = copy[index];
    copy[index] = copy[target];
    copy[target] = temp;

    const count = copy.length;
    const minSuds = 15;
    const maxSuds = 95;
    const stepSize = count > 1 ? (maxSuds - minSuds) / (count - 1) : 0;
    const recalibrated = copy.map((st, i) => ({
      ...st,
      target_suds: count === 1 ? 50 : Math.round(minSuds + i * stepSize),
    }));
    setRankedSteps(recalibrated);
  };

  const handleSaveLadder = async () => {
    try {
      await buildLadder({
        fear_theme: theme.trim() || t("behavioral.ladders.title"),
        notes: null,
        steps: rankedSteps,
      });
      showNotification(t("behavioral.ladders.builder.savedToast"));
      onCreated();
    } catch (err) {
      showNotification(formatApiError(err), "error");
    }
  };

  useEffect(() => {
    if (phase !== "compare") return;
    const handleKeyDown = (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "1") handleComparisonChoice(1);
      if (e.key === "2") handleComparisonChoice(2);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  const mid = Math.floor((low + high) / 2);
  const itemA = unrankedItems[currentIndex];
  const itemB = sortedList[mid];

  return (
    <div className="leahe-card-elevated p-5 sm:p-6 space-y-5 animate-fade-in">
      <div className="flex items-start justify-between gap-3 pb-3 border-b leahe-border">
        <div className="min-w-0">
          <h3 className="text-sm font-bold leahe-text flex items-center gap-2">
            <Scale className="w-4 h-4 leahe-sage-text shrink-0" />
            {t("behavioral.ladders.builder.title")}
          </h3>
          <p className="text-xs leahe-muted mt-0.5">{t("behavioral.ladders.builder.subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="min-h-[44px] md:min-h-[34px] px-3 py-1 text-xs rounded-xl leahe-btn-secondary shrink-0"
        >
          {t("common.cancel")}
        </button>
      </div>

      {phase === "brainstorm" && (
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium leahe-text mb-1">
              {t("behavioral.ladders.builder.themeLabel")}
            </label>
            <input
              type="text"
              value={theme}
              onChange={(e) => setTheme(e.target.value)}
              placeholder={t("behavioral.ladders.builder.themePlaceholder")}
              className="w-full min-h-[44px] md:min-h-[38px] px-3 py-2 text-xs leahe-input"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium leahe-text">
                {t("behavioral.ladders.builder.itemsLabel")}
              </label>
              <span className="text-[11px] leahe-muted font-mono">
                {t("behavioral.ladders.builder.situationsCount", {
                  count: rawItemsText.split("\n").filter((s) => s.trim()).length,
                })}
              </span>
            </div>
            <textarea
              rows={6}
              value={rawItemsText}
              onChange={(e) => {
                setRawItemsText(e.target.value);
                if (validationError) setValidationError("");
              }}
              placeholder={t("behavioral.ladders.builder.itemsPlaceholder")}
              className={`w-full p-3 text-xs leahe-input font-mono leading-relaxed ${
                validationError ? "leahe-input-error" : ""
              }`}
            />
            {validationError && (
              <p role="alert" className="text-xs leahe-warm-text mt-1">
                {validationError}
              </p>
            )}
          </div>

          <div className="leahe-card-recessed p-3.5 space-y-2">
            <span className="text-[11px] font-semibold leahe-muted">
              {t("behavioral.ladders.builder.templatesLabel")}
            </span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => applyPreset(presets.social.theme, presets.social.items)}
                className="min-h-[38px] px-3 py-1 text-[11px] font-medium rounded-xl leahe-pill-sage"
              >
                {t("behavioral.ladders.builder.presetSocial")}
              </button>
              <button
                type="button"
                onClick={() => applyPreset(presets.speaking.theme, presets.speaking.items)}
                className="min-h-[38px] px-3 py-1 text-[11px] font-medium rounded-xl leahe-pill-sage"
              >
                {t("behavioral.ladders.builder.presetSpeaking")}
              </button>
              <button
                type="button"
                onClick={() => applyPreset(presets.assertive.theme, presets.assertive.items)}
                className="min-h-[38px] px-3 py-1 text-[11px] font-medium rounded-xl leahe-pill-warm"
              >
                {t("behavioral.ladders.builder.presetAssertive")}
              </button>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={startComparison}
              className="min-h-[44px] md:min-h-[38px] px-5 py-2 rounded-xl text-xs font-semibold leahe-btn-primary transition flex items-center gap-2"
            >
              {t("behavioral.ladders.builder.startRanking")} <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {phase === "compare" && itemA && itemB && (
        <div className="space-y-5">
          <div className="flex items-center justify-between text-xs leahe-muted">
            <span className="font-semibold leahe-text">
              {t("behavioral.ladders.builder.comparisonNum", { num: comparisonCount })}
            </span>
            <span className="text-[11px]">
              {t("behavioral.ladders.builder.itemProgress", {
                current: currentIndex + 1,
                total: unrankedItems.length,
              })}
            </span>
          </div>

          <div className="text-center space-y-1">
            <h4 className="text-sm font-bold leahe-text">
              {t("behavioral.ladders.builder.comparePromptPrefix")}{" "}
              <span className="leahe-warm-text uppercase">
                {t("behavioral.ladders.builder.comparePromptHighlight")}
              </span>
              ?
            </h4>
            <p className="text-xs leahe-muted">{t("behavioral.ladders.builder.compareHint")}</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => handleComparisonChoice(1)}
              style={{ border: "1px solid var(--leahe-accent-border)" }}
              className="group p-5 rounded-2xl leahe-card-recessed text-left transition flex flex-col justify-between gap-4 hover:opacity-95"
            >
              <div className="space-y-2">
                <span className="inline-block text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full leahe-pill-sage">
                  {t("behavioral.ladders.builder.option1")}
                </span>
                <div className="text-sm font-bold leahe-text">{itemA}</div>
              </div>
              <div className="pt-2 border-t leahe-border text-[11px] leahe-sage-text font-medium flex items-center gap-1">
                <span>{t("behavioral.ladders.builder.feelsHarder")}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => handleComparisonChoice(2)}
              style={{ border: "1px solid var(--leahe-warm-border)" }}
              className="group p-5 rounded-2xl leahe-card-recessed text-left transition flex flex-col justify-between gap-4 hover:opacity-95"
            >
              <div className="space-y-2">
                <span className="inline-block text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full leahe-pill-warm">
                  {t("behavioral.ladders.builder.option2")}
                </span>
                <div className="text-sm font-bold leahe-text">{itemB}</div>
              </div>
              <div className="pt-2 border-t leahe-border text-[11px] leahe-warm-text font-medium flex items-center gap-1">
                <span>{t("behavioral.ladders.builder.feelsHarder")}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </div>
            </button>
          </div>

          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => handleComparisonChoice(0)}
              className="min-h-[44px] md:min-h-[34px] px-4 py-1.5 text-xs rounded-xl leahe-btn-secondary"
            >
              {t("behavioral.ladders.builder.equallyScary")}
            </button>
          </div>
        </div>
      )}

      {phase === "preview" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold leahe-text flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 leahe-sage-text" />
                {t("behavioral.ladders.builder.calibratedTitle", { theme: theme || "..." })}
              </h4>
              <p className="text-xs leahe-muted">
                {t("behavioral.ladders.builder.calibratedSubtitle")}
              </p>
            </div>
            <span className="text-xs px-2.5 py-1 rounded-full leahe-pill-sage font-semibold">
              {t("behavioral.ladders.builder.stepsCount", { count: rankedSteps.length })}
            </span>
          </div>

          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {rankedSteps.map((step, idx) => (
              <div
                key={idx}
                className="p-3 leahe-card-recessed flex items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-2.5 flex-1 min-w-0">
                  <span className="font-mono leahe-muted text-[11px] shrink-0">#{idx + 1}</span>
                  <span className="px-2 py-0.5 rounded-lg text-[11px] font-bold font-mono leahe-pill-warm shrink-0">
                    SUDS {step.target_suds}
                  </span>
                  <span className="leahe-text font-medium truncate">{step.description}</span>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveStep(idx, -1)}
                    aria-label={lang === "ru" ? "Вверх" : "Move up"}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl leahe-btn-secondary disabled:opacity-30"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === rankedSteps.length - 1}
                    onClick={() => moveStep(idx, 1)}
                    aria-label={lang === "ru" ? "Вниз" : "Move down"}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl leahe-btn-secondary disabled:opacity-30"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap justify-between items-center gap-2 pt-3 border-t leahe-border">
            <button
              type="button"
              onClick={() => setPhase("brainstorm")}
              className="min-h-[44px] md:min-h-[36px] px-4 py-2 text-xs rounded-xl leahe-btn-secondary"
            >
              {t("behavioral.ladders.builder.backToSubFears")}
            </button>
            <button
              type="button"
              onClick={handleSaveLadder}
              className="min-h-[44px] md:min-h-[36px] px-5 py-2 text-xs font-semibold rounded-xl leahe-btn-primary transition flex items-center gap-1.5"
            >
              <Check className="w-4 h-4" /> {t("behavioral.ladders.builder.saveLadder")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function LaddersManager({ ladders, onRefresh, showNotification, onConfirm }) {
  const { t, formatApiError } = useI18n();
  const [createMode, setCreateMode] = useState(null);
  const [fearTheme, setFearTheme] = useState("");
  const [addingStepLadderId, setAddingStepLadderId] = useState(null);
  const [stepDesc, setStepDesc] = useState("");
  const [stepSuds, setStepSuds] = useState(50);

  const [practicingStepId, setPracticingStepId] = useState(null);
  const [preSuds, setPreSuds] = useState(70);
  const [postSuds, setPostSuds] = useState(25);

  const handleCreateLadder = async () => {
    if (!fearTheme.trim()) return;
    try {
      await createLadder({ fear_theme: fearTheme.trim() });
      setFearTheme("");
      setCreateMode(null);
      showNotification(t("behavioral.ladders.createdToast"));
      onRefresh();
    } catch (err) {
      showNotification(formatApiError(err), "error");
    }
  };

  const handleAddStep = async (ladder) => {
    if (!stepDesc.trim()) {
      showNotification(t("behavioral.ladders.stepRequired"), "error");
      return;
    }
    try {
      await addLadderStep(ladder.id, {
        description: stepDesc.trim(),
        target_suds: stepSuds,
        step_order: (ladder.steps?.length || 0) + 1,
      });
      setAddingStepLadderId(null);
      setStepDesc("");
      showNotification(t("behavioral.ladders.stepAddedToast"));
      onRefresh();
    } catch (err) {
      showNotification(formatApiError(err), "error");
    }
  };

  const handlePractice = async (stepId) => {
    try {
      await practiceLadderStep(stepId, {
        pre_suds: preSuds,
        post_suds: postSuds,
      });
      setPracticingStepId(null);
      showNotification(t("behavioral.ladders.practiceToast"));
      onRefresh();
    } catch (err) {
      showNotification(formatApiError(err), "error");
    }
  };

  return (
    <div className="space-y-5">
      <div className="leahe-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-xs font-bold leahe-text">{t("behavioral.ladders.title")}</h3>
          <p className="text-[11px] leahe-muted mt-0.5">{t("behavioral.ladders.subtitle")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setCreateMode(createMode === "comparator" ? null : "comparator")}
            className={`min-h-[44px] md:min-h-[36px] px-3.5 py-1.5 text-xs font-semibold rounded-xl transition flex items-center gap-1.5 ${
              createMode === "comparator" ? "leahe-pill-sage" : "leahe-btn-primary"
            }`}
          >
            <Scale className="w-3.5 h-3.5" />
            {t("behavioral.ladders.pairwiseBuilder")}
          </button>
          <button
            type="button"
            onClick={() => setCreateMode(createMode === "quick" ? null : "quick")}
            className="min-h-[44px] md:min-h-[36px] px-3.5 py-1.5 text-xs font-medium rounded-xl leahe-btn-secondary"
          >
            {t("behavioral.ladders.simpleLadder")}
          </button>
        </div>
      </div>

      {createMode === "comparator" && (
        <FearComparatorBuilder
          onCreated={() => {
            setCreateMode(null);
            onRefresh();
          }}
          onCancel={() => setCreateMode(null)}
          showNotification={showNotification}
        />
      )}

      {createMode === "quick" && (
        <div className="leahe-card p-4 flex flex-col sm:flex-row gap-2 animate-fade-in">
          <input
            type="text"
            placeholder={t("behavioral.ladders.fearThemePlaceholder")}
            value={fearTheme}
            onChange={(e) => setFearTheme(e.target.value)}
            className="flex-1 min-h-[44px] md:min-h-[38px] px-3 py-2 text-xs leahe-input"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleCreateLadder}
              disabled={!fearTheme.trim()}
              className="min-h-[44px] md:min-h-[38px] px-4 py-2 text-xs font-semibold rounded-xl leahe-btn-primary disabled:opacity-50"
            >
              {t("behavioral.ladders.createBtn")}
            </button>
            <button
              type="button"
              onClick={() => setCreateMode(null)}
              className="min-h-[44px] md:min-h-[38px] px-3 py-2 text-xs rounded-xl leahe-btn-secondary"
            >
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}

      {ladders.length === 0 && !createMode ? (
        <div className="leahe-card p-8 text-center leahe-muted text-xs">
          <p>{t("behavioral.ladders.empty")}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {ladders.map((ladder) => {
            const totalSteps = ladder.steps?.length || 0;
            const masteredCount = (ladder.steps || []).filter((s) => s.is_mastered).length;
            return (
              <div key={ladder.id} className="leahe-card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold leahe-text flex items-center gap-2">
                      <Layers className="w-4 h-4 leahe-sage-text shrink-0" />
                      <span className="truncate">{ladder.fear_theme}</span>
                    </h4>
                    <span className="text-[11px] leahe-muted">
                      {t("behavioral.ladders.stepsMastered", {
                        done: masteredCount,
                        total: totalSteps,
                      })}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setAddingStepLadderId(ladder.id)}
                      className="min-h-[44px] md:min-h-[34px] px-3 py-1 text-xs rounded-xl leahe-pill-sage font-medium"
                    >
                      {t("behavioral.ladders.addStepBtn")}
                    </button>
                    <button
                      type="button"
                      aria-label={t("common.delete")}
                      onClick={() =>
                        onConfirm({
                          title: t("behavioral.ladders.deleteTitle"),
                          message: t("behavioral.ladders.deleteMessage", {
                            theme: ladder.fear_theme,
                          }),
                          confirmLabel: t("common.delete"),
                          onConfirm: async () => {
                            try {
                              await deleteLadder(ladder.id);
                              showNotification(t("behavioral.ladders.deletedToast"));
                              onRefresh();
                            } catch (err) {
                              showNotification(formatApiError(err), "error");
                            }
                          },
                        })
                      }
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl leahe-muted hover:opacity-80"
                    >
                      <Trash2 className="w-3.5 h-3.5 leahe-warm-text" />
                    </button>
                  </div>
                </div>

                {addingStepLadderId === ladder.id && (
                  <div className="leahe-card-recessed p-4 space-y-3">
                    <div className="text-xs font-semibold leahe-sage-text">
                      {t("behavioral.ladders.addStepTitle")}
                    </div>
                    <input
                      type="text"
                      placeholder={t("behavioral.ladders.stepDescPlaceholder")}
                      value={stepDesc}
                      onChange={(e) => setStepDesc(e.target.value)}
                      className="w-full min-h-[44px] md:min-h-[36px] px-3 text-xs leahe-input"
                    />
                    <div>
                      <label className="text-[11px] leahe-muted block mb-1">
                        {t("behavioral.ladders.targetSuds")}{" "}
                        <span className="leahe-warm-text font-bold">{stepSuds}</span>/100
                      </label>
                      <input
                        type="range"
                        min="10"
                        max="100"
                        step="5"
                        value={stepSuds}
                        onChange={(e) => setStepSuds(Number(e.target.value))}
                        className="w-full leahe-range-warm"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setAddingStepLadderId(null)}
                        className="min-h-[38px] px-3 py-1 text-xs rounded-xl leahe-btn-secondary"
                      >
                        {t("common.cancel")}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAddStep(ladder)}
                        className="min-h-[38px] px-3.5 py-1 text-xs font-semibold rounded-xl leahe-btn-primary"
                      >
                        {t("behavioral.ladders.saveStep")}
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  {totalSteps === 0 ? (
                    <p className="text-xs leahe-muted italic">{t("behavioral.ladders.noSteps")}</p>
                  ) : (
                    ladder.steps.map((step) => (
                      <div
                        key={step.id}
                        className="p-3.5 leahe-card-recessed flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs min-w-0"
                      >
                        <div className="flex items-start sm:items-center gap-3 min-w-0">
                          <span className="font-mono text-[11px] px-2 py-0.5 rounded-lg leahe-pill-warm shrink-0">
                            SUDS {step.target_suds}
                          </span>
                          <div className="min-w-0">
                            <div
                              className={`font-medium break-words ${
                                step.is_mastered ? "line-through leahe-muted" : "leahe-text"
                              }`}
                            >
                              {step.description}
                            </div>
                            <div className="text-[10px] leahe-muted mt-0.5">
                              {t("behavioral.ladders.reps", {
                                count: step.repetitions_done || 0,
                              })}
                              {step.last_post_suds !== null &&
                                step.last_post_suds !== undefined &&
                                t("behavioral.ladders.lastPostSuds", {
                                  val: step.last_post_suds,
                                })}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0 justify-end">
                          {step.is_mastered ? (
                            <span className="text-[10px] px-2.5 py-1 rounded-xl leahe-pill-sage font-semibold">
                              {t("behavioral.ladders.mastered")}
                            </span>
                          ) : practicingStepId === step.id ? (
                            <div className="flex flex-wrap items-center gap-2 leahe-surface p-2 rounded-xl">
                              <label className="text-[10px] leahe-muted">
                                {t("behavioral.ladders.preLabel", { val: preSuds })}
                                <input
                                  type="range"
                                  min="0"
                                  max="100"
                                  value={preSuds}
                                  onChange={(e) => setPreSuds(Number(e.target.value))}
                                  className="w-16 leahe-range-warm block"
                                />
                              </label>
                              <label className="text-[10px] leahe-muted">
                                {t("behavioral.ladders.postLabel", { val: postSuds })}
                                <input
                                  type="range"
                                  min="0"
                                  max="100"
                                  value={postSuds}
                                  onChange={(e) => setPostSuds(Number(e.target.value))}
                                  className="w-16 leahe-range-sage block"
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => handlePractice(step.id)}
                                className="min-h-[34px] px-2.5 py-1 text-[10px] rounded-lg leahe-btn-primary font-semibold"
                              >
                                {t("behavioral.ladders.logTrial")}
                              </button>
                              <button
                                type="button"
                                onClick={() => setPracticingStepId(null)}
                                className="min-h-[34px] px-2.5 py-1 text-[10px] rounded-lg leahe-btn-secondary"
                              >
                                {t("common.cancel")}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setPracticingStepId(step.id);
                                setPreSuds(step.target_suds);
                              }}
                              className="min-h-[44px] md:min-h-[32px] px-3 py-1 text-[11px] rounded-xl leahe-btn-secondary font-medium"
                            >
                              {t("behavioral.ladders.practiceTrial")}
                            </button>
                          )}

                          <button
                            type="button"
                            aria-label={t("common.delete")}
                            onClick={() =>
                              onConfirm({
                                title: t("behavioral.ladders.deleteStepTitle"),
                                message: t("behavioral.ladders.deleteStepMessage", {
                                  desc: step.description,
                                }),
                                confirmLabel: t("common.delete"),
                                onConfirm: async () => {
                                  try {
                                    await deleteExposureStep(step.id);
                                    showNotification(t("behavioral.ladders.stepDeletedToast"));
                                    onRefresh();
                                  } catch (err) {
                                    showNotification(formatApiError(err), "error");
                                  }
                                },
                              })
                            }
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl leahe-muted hover:opacity-80"
                          >
                            <Trash2 className="w-3.5 h-3.5 leahe-warm-text" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ActionsManager({ actions, onRefresh, showNotification, onConfirm }) {
  const { t, formatApiError } = useI18n();
  const [filter, setFilter] = useState("all");
  const [actionText, setActionText] = useState("");

  const handleCreate = async () => {
    if (!actionText.trim()) return;
    try {
      await createAction({ action_text: actionText.trim() });
      setActionText("");
      showNotification(t("behavioral.actions.addedToast"));
      onRefresh();
    } catch (err) {
      showNotification(formatApiError(err), "error");
    }
  };

  const handleToggle = async (id, currentDone) => {
    try {
      await toggleAction(id, !currentDone);
      onRefresh();
    } catch (err) {
      showNotification(formatApiError(err), "error");
    }
  };

  const filteredActions = (actions || []).filter((a) => {
    if (filter === "pending") return !a.is_done;
    if (filter === "done") return a.is_done;
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="leahe-card p-5 space-y-3">
        <div className="text-xs font-bold leahe-text">{t("behavioral.actions.title")}</div>
        <p className="text-[11px] leahe-muted">{t("behavioral.actions.subtitle")}</p>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            placeholder={t("behavioral.actions.placeholder")}
            value={actionText}
            onChange={(e) => setActionText(e.target.value)}
            className="flex-1 min-h-[44px] md:min-h-[38px] px-3 py-2 text-xs leahe-input"
          />
          <button
            type="button"
            onClick={handleCreate}
            disabled={!actionText.trim()}
            className="min-h-[44px] md:min-h-[38px] px-4 py-2 text-xs font-semibold rounded-xl leahe-btn-primary transition disabled:opacity-50"
          >
            {t("behavioral.actions.addBtn")}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          { id: "all", label: `${t("common.all")} (${actions.length})` },
          {
            id: "pending",
            label: `${t("common.pending")} (${actions.filter((a) => !a.is_done).length})`,
          },
          {
            id: "done",
            label: `${t("common.done")} (${actions.filter((a) => a.is_done).length})`,
          },
        ].map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            className={`min-h-[44px] md:min-h-[34px] px-3.5 py-1 rounded-xl text-xs font-semibold ${
              filter === f.id ? "leahe-btn-primary" : "leahe-btn-secondary"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {filteredActions.length === 0 ? (
        <div className="leahe-card p-8 text-center leahe-muted text-xs">
          <p>{t("behavioral.actions.empty")}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredActions.map((act) => (
            <div
              key={act.id}
              className={`p-3.5 rounded-2xl flex items-center justify-between gap-3 text-xs transition min-w-0 ${
                act.is_done ? "leahe-card-recessed opacity-75" : "leahe-card leahe-text"
              }`}
            >
              <button
                type="button"
                onClick={() => handleToggle(act.id, act.is_done)}
                className="min-h-[44px] md:min-h-[32px] flex items-center gap-3 text-left flex-1 min-w-0"
              >
                {act.is_done ? (
                  <CheckCircle2 className="w-4 h-4 leahe-sage-text shrink-0" />
                ) : (
                  <Circle className="w-4 h-4 leahe-muted shrink-0" />
                )}
                <span
                  className={`break-words ${
                    act.is_done ? "line-through leahe-muted" : "font-medium"
                  }`}
                >
                  {act.action_text}
                </span>
              </button>

              <button
                type="button"
                aria-label={t("common.delete")}
                onClick={() => {
                  const runDelete = async () => {
                    try {
                      await deleteAction(act.id);
                      showNotification(t("behavioral.actions.removedToast"));
                      onRefresh();
                    } catch (err) {
                      showNotification(formatApiError(err), "error");
                    }
                  };
                  if (onConfirm) {
                    onConfirm({
                      title: t("behavioral.actions.deleteTitle"),
                      message: t("behavioral.actions.deleteMessage"),
                      confirmLabel: t("common.delete"),
                      onConfirm: runDelete,
                    });
                  } else {
                    runDelete();
                  }
                }}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl leahe-muted hover:opacity-80 shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5 leahe-warm-text" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
