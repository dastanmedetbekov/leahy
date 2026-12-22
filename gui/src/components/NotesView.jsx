import React, { useState, useEffect, useMemo } from "react";
import {
  NotebookPen,
  Search,
  Plus,
  Save,
  Trash2,
  FileText,
  ArrowLeft,
  Edit3,
  ArrowRight,
  Calendar,
  Tag,
  AlertCircle,
  CheckCircle2,
  X,
} from "lucide-react";
import { fetchNotes, fetchNote, saveNote, createNote, deleteNote } from "../api";
import { useI18n } from "../i18n";
import { parseNoteContent, formatNoteTimestamp } from "../utils/noteParser";

const FALLBACK_EMOTIONS = [
  "Neutral",
  "Calm",
  "Grounded",
  "Reflective",
  "Anxious",
  "Worried",
  "Sad",
  "Frustrated",
  "Hopeful",
  "Relieved",
  "Confident",
  "Accomplished",
];

function renderEmotionSelectOptions(emotions, translateEmotion, translateEmotionCategory) {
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
  const list = Array.isArray(emotions) && emotions.length > 0 ? emotions : FALLBACK_EMOTIONS;
  return list.map((em) => {
    const val = typeof em === "string" ? em : em.name;
    return (
      <option key={val} value={val}>
        {translateEmotion(val)}
      </option>
    );
  });
}

function normalizeFormFromParsed(parsed, fallbackTitle = "") {
  const isPleasure = parsed?.entry_type === "pleasure_prediction";
  const isExp = parsed?.entry_type === "behavioral_experiment";
  const titleVal = isPleasure
    ? parsed?.task_fields?.task_name || parsed?.situation || fallbackTitle
    : isExp
    ? parsed?.experiment_fields?.title || parsed?.situation || fallbackTitle
    : parsed?.situation || fallbackTitle;

  return {
    title: titleVal || "",
    initial_mood: parsed?.initial_mood ?? 5,
    final_mood: parsed?.final_mood ?? "",
    primary_emotion: parsed?.primary_emotion || "Neutral",
    emotion_intensity_initial: parsed?.emotion_intensity_initial ?? 50,
    tags_text: Array.isArray(parsed?.tags) ? parsed.tags.join(", ") : "",
    automatic_thought: parsed?.automatic_thought || "",
    distortions: Array.isArray(parsed?.distortions) ? [...parsed.distortions] : [],
    evidence_for: parsed?.evidence_for || "",
    evidence_against: parsed?.evidence_against || "",
    alternative_thought: parsed?.alternative_thought || "",
    action_plan: parsed?.action_plan || "",
    notes: parsed?.notes ?? (!parsed?.hasFrontmatter ? parsed?.body_markdown || "" : ""),
  };
}

export default function NotesView({
  showNotification,
  onConfirm,
  onRefreshData,
  emotions = [],
  distortions = [],
}) {
  const {
    lang,
    t,
    translateEmotion,
    translateEmotionCategory,
    translateDistortionName,
    translateEntryType,
    translateMethod,
    distortionMatches,
    formatApiError,
  } = useI18n();

  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedFile, setSelectedFile] = useState(null);
  const [selectedDetail, setSelectedDetail] = useState(null);
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState(null);
  const [newMode, setNewMode] = useState(false);
  const [newForm, setNewForm] = useState({
    title: "",
    filename: "",
    mood: 6,
    emotion: "Reflective",
    tags_text: "",
    content: "",
  });
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  const loadNotesList = async () => {
    setLoading(true);
    try {
      const res = await fetchNotes();
      const list = Array.isArray(res) ? res : res?.notes || [];
      setNotes(list);
    } catch {
      setNotes([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadNotesList();
  }, []);

  const parsedSelected = useMemo(() => {
    if (!selectedDetail) return null;
    return parseNoteContent(
      selectedDetail.content || "",
      selectedDetail.filename || selectedFile || "",
      selectedDetail.parsed || null
    );
  }, [selectedDetail, selectedFile]);

  const handleOpenNote = async (item) => {
    const fname = typeof item === "string" ? item : item.filename || item.name;
    if (!fname) return;
    setNewMode(false);
    setEditing(false);
    setFormError("");
    setSelectedFile(fname);
    try {
      const detail = await fetchNote(fname);
      setSelectedDetail(detail);
      const parsed = parseNoteContent(
        detail?.content || "",
        detail?.filename || fname,
        detail?.parsed || null
      );
      setEditForm(normalizeFormFromParsed(parsed, detail?.title || fname));
    } catch (err) {
      showNotification(`${t("notes.loadFailed")}: ${formatApiError(err)}`, "error");
    }
  };

  const handleStartNew = () => {
    setSelectedFile(null);
    setSelectedDetail(null);
    setEditing(false);
    setNewMode(true);
    setFormError("");
    setNewForm({
      title: "",
      filename: "",
      mood: 6,
      emotion: "Reflective",
      tags_text: "",
      content: "",
    });
  };

  const handleStartEdit = () => {
    if (!parsedSelected) return;
    setEditForm(normalizeFormFromParsed(parsedSelected, selectedDetail?.title || selectedFile));
    setFormError("");
    setEditing(true);
  };

  const toggleEditDistortion = (name) => {
    setEditForm((prev) => {
      if (!prev) return prev;
      const exists = prev.distortions.some((d) => distortionMatches(d, name));
      return {
        ...prev,
        distortions: exists
          ? prev.distortions.filter((d) => !distortionMatches(d, name))
          : [...prev.distortions, name],
      };
    });
  };

  const handleSaveNew = async () => {
    if (!newForm.title.trim() && !newForm.content.trim()) {
      setFormError(t("notes.validationTitleOrBody"));
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      const tags = newForm.tags_text
        .split(",")
        .map((s) => s.trim().replace(/^#/, ""))
        .filter(Boolean);
      const res = await createNote({
        filename: newForm.filename.trim() || undefined,
        title: newForm.title.trim() || t("entryTypes.note"),
        mood: Number(newForm.mood) || 5,
        emotion: newForm.emotion || "Neutral",
        tags,
        content: newForm.content.trim(),
      });
      showNotification(t("notes.createdToast"));
      setNewMode(false);
      await loadNotesList();
      onRefreshData?.();
      if (res?.filename) {
        await handleOpenNote(res.filename);
      }
    } catch (err) {
      showNotification(`${t("notes.saveFailed")}: ${formatApiError(err)}`, "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!selectedFile || !editForm) return;
    if (!editForm.title.trim() && !editForm.notes.trim() && !editForm.automatic_thought.trim()) {
      setFormError(t("notes.validationTitleOrBody"));
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      const tags = editForm.tags_text
        .split(",")
        .map((s) => s.trim().replace(/^#/, ""))
        .filter(Boolean);

      const entryType = parsedSelected?.entry_type;
      const isSpecialType =
        entryType === "pleasure_prediction" || entryType === "behavioral_experiment";
      const isCbt =
        entryType === "cbt_record" ||
        Boolean(
          parsedSelected?.automatic_thought ||
            parsedSelected?.alternative_thought ||
            (parsedSelected?.distortions && parsedSelected.distortions.length > 0)
        );

      const payload = isSpecialType
        ? {
            title: editForm.title.trim(),
            situation: editForm.title.trim(),
            notes: editForm.notes,
          }
        : {
            title: editForm.title.trim(),
            situation: editForm.title.trim(),
            initial_mood:
              editForm.initial_mood !== "" && editForm.initial_mood !== null
                ? Number(editForm.initial_mood)
                : undefined,
            final_mood:
              editForm.final_mood !== "" && editForm.final_mood !== null
                ? Number(editForm.final_mood)
                : null,
            primary_emotion: editForm.primary_emotion || undefined,
            emotion_intensity_initial:
              editForm.emotion_intensity_initial !== "" &&
              editForm.emotion_intensity_initial !== null
                ? Number(editForm.emotion_intensity_initial)
                : undefined,
            tags,
            notes: editForm.notes,
            ...(isCbt
              ? {
                  automatic_thought: editForm.automatic_thought,
                  distortions: editForm.distortions,
                  evidence_for: editForm.evidence_for,
                  evidence_against: editForm.evidence_against,
                  alternative_thought: editForm.alternative_thought,
                  action_plan: editForm.action_plan,
                }
              : {}),
          };

      const res = await saveNote(selectedFile, payload);
      showNotification(t("notes.savedToast", { filename: selectedFile }));
      setEditing(false);

      if (res?.parsed || res?.content) {
        setSelectedDetail((prev) => ({
          ...(prev || {}),
          filename: selectedFile,
          title: editForm.title.trim() || prev?.title,
          content: res.content ?? prev?.content,
          parsed: res.parsed ?? prev?.parsed,
        }));
      } else {
        const refreshed = await fetchNote(selectedFile);
        setSelectedDetail(refreshed);
      }

      await loadNotesList();
      onRefreshData?.();
    } catch (err) {
      showNotification(`${t("notes.saveFailed")}: ${formatApiError(err)}`, "error");
    } finally {
      setSaving(false);
    }
  };

  const filteredNotes = notes.filter((n) => {
    const fname = (n.filename || n.name || "").toLowerCase();
    const title = (n.title || n.parsed?.situation || "").toLowerCase();
    const thought = (n.parsed?.automatic_thought || "").toLowerCase();
    const q = search.trim().toLowerCase();
    return !q || fname.includes(q) || title.includes(q) || thought.includes(q);
  });

  const isPaneOpen = newMode || Boolean(selectedFile);
  const isCbtRecord =
    parsedSelected?.entry_type === "cbt_record" ||
    Boolean(
      parsedSelected?.automatic_thought ||
        parsedSelected?.alternative_thought ||
        parsedSelected?.distortions?.length > 0 ||
        parsedSelected?.evidence_for ||
        parsedSelected?.evidence_against
    );

  return (
    <div className="max-w-6xl mx-auto space-y-5 min-w-0">
      {/* Header */}
      <div className="leahe-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-bold leahe-text flex items-center gap-2">
            <NotebookPen className="w-4 h-4 leahe-sage-text shrink-0" />
            {t("notes.title")}
          </h2>
          <p className="text-xs leahe-muted mt-0.5">{t("notes.subtitle")}</p>
        </div>

        <button
          type="button"
          onClick={handleStartNew}
          className="min-h-[44px] md:min-h-[38px] px-4 py-2 rounded-xl text-xs font-semibold leahe-btn-primary flex items-center gap-1.5 shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{t("notes.newNote")}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-w-0">
        {/* Sidebar List */}
        <div
          className={`lg:col-span-4 leahe-card p-4 space-y-3 min-w-0 ${
            isPaneOpen ? "hidden lg:block" : "block"
          }`}
        >
          <div className="flex items-center gap-2 leahe-input px-3 min-h-[44px] md:min-h-[38px]">
            <Search className="w-3.5 h-3.5 leahe-muted shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("notes.filterPlaceholder")}
              className="w-full min-w-0 bg-transparent text-xs leahe-text focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label={t("common.clear")}
                className="p-1 leahe-muted hover:opacity-80"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="space-y-2 max-h-[560px] overflow-y-auto pr-1">
            {loading ? (
              <p className="text-xs leahe-muted p-6 text-center">{t("notes.loading")}</p>
            ) : filteredNotes.length === 0 ? (
              <p className="text-xs leahe-muted p-6 text-center">{t("notes.emptyList")}</p>
            ) : (
              filteredNotes.map((n) => {
                const fname = n.filename || n.name;
                const active = selectedFile === fname && !newMode;
                const itemType = n.parsed?.entry_type || n.type || "note";
                const itemTitle = n.title || n.parsed?.situation || fname;
                const itemMood = n.parsed?.initial_mood ?? n.initial_mood;
                const itemDate = formatNoteTimestamp(n.timestamp || n.parsed?.timestamp, lang);

                return (
                  <button
                    key={fname}
                    type="button"
                    onClick={() => handleOpenNote(n)}
                    style={
                      active
                        ? {
                            backgroundColor: "var(--leahe-accent-soft)",
                            border: "1px solid var(--leahe-accent-border)",
                          }
                        : undefined
                    }
                    className={`w-full min-h-[56px] p-3 rounded-2xl text-left transition flex items-start gap-3 min-w-0 ${
                      active ? "" : "leahe-card-recessed hover:opacity-95"
                    }`}
                  >
                    <FileText
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        active ? "leahe-sage-text" : "leahe-muted"
                      }`}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-xs font-semibold leahe-text truncate">{itemTitle}</div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] leahe-muted">
                        <span className="px-1.5 py-0.5 rounded-md leahe-pill-sage font-medium">
                          {translateEntryType(itemType)}
                        </span>
                        {itemMood !== null && itemMood !== undefined && (
                          <span>
                            {t("common.mood")}: {itemMood}/10
                          </span>
                        )}
                        {itemDate && <span className="truncate">{itemDate}</span>}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Structured Detail / Edit / New Pane */}
        <div
          className={`lg:col-span-8 leahe-card p-5 sm:p-6 space-y-5 min-w-0 ${
            isPaneOpen ? "block" : "hidden lg:block"
          }`}
        >
          {!isPaneOpen ? (
            <div className="py-16 text-center space-y-3">
              <div
                className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center"
                style={{
                  backgroundColor: "var(--leahe-accent-soft)",
                  color: "var(--leahe-accent)",
                }}
              >
                <NotebookPen className="w-6 h-6" />
              </div>
              <p className="text-xs leahe-muted max-w-sm mx-auto leading-relaxed">
                {t("notes.emptySelection")}
              </p>
            </div>
          ) : newMode ? (
            /* NEW STRUCTURED RECORD FORM */
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b leahe-border">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setNewMode(false)}
                    aria-label={t("notes.backToList")}
                    className="lg:hidden min-h-[44px] min-w-[44px] rounded-xl leahe-btn-secondary flex items-center justify-center"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <h3 className="text-sm font-bold leahe-text truncate">
                    {t("notes.newNoteHeading")}
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setNewMode(false)}
                    className="min-h-[44px] md:min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-medium leahe-btn-secondary"
                  >
                    {t("common.cancel")}
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveNew}
                    disabled={saving}
                    className="min-h-[44px] md:min-h-[36px] px-4 py-1.5 rounded-xl text-xs font-semibold leahe-btn-primary flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{saving ? t("common.saving") : t("common.save")}</span>
                  </button>
                </div>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl leahe-pill-warm text-xs font-medium flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label className="block text-xs font-medium leahe-text mb-1.5">
                    {t("notes.fields.title")}
                  </label>
                  <input
                    type="text"
                    value={newForm.title}
                    onChange={(e) => {
                      setNewForm({ ...newForm, title: e.target.value });
                      if (formError) setFormError("");
                    }}
                    placeholder={t("notes.fields.titlePlaceholder")}
                    className={`w-full min-h-[44px] md:min-h-[38px] px-3 py-2 text-xs leahe-input ${
                      formError && !newForm.title.trim() && !newForm.content.trim()
                        ? "leahe-input-error"
                        : ""
                    }`}
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium leahe-text mb-1.5">
                    {t("notes.fields.filename")}
                  </label>
                  <input
                    type="text"
                    value={newForm.filename}
                    onChange={(e) => setNewForm({ ...newForm, filename: e.target.value })}
                    placeholder={t("notes.fields.filenamePlaceholder")}
                    className="w-full min-h-[44px] md:min-h-[38px] px-3 py-2 text-xs leahe-input font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label className="block text-xs font-medium leahe-text mb-1.5">
                    {t("notes.fields.mood")}:{" "}
                    <span className="font-bold leahe-sage-text">{newForm.mood}/10</span>
                  </label>
                  <input
                    type="range"
                    min="1"
                    max="10"
                    value={newForm.mood}
                    onChange={(e) => setNewForm({ ...newForm, mood: Number(e.target.value) })}
                    className="w-full h-8 leahe-range-sage"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium leahe-text mb-1.5">
                    {t("notes.fields.emotion")}
                  </label>
                  <select
                    value={newForm.emotion}
                    onChange={(e) => setNewForm({ ...newForm, emotion: e.target.value })}
                    className="w-full min-h-[44px] md:min-h-[38px] px-3 py-2 text-xs leahe-input"
                  >
                    {renderEmotionSelectOptions(emotions, translateEmotion, translateEmotionCategory)}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium leahe-text mb-1.5">
                  {t("notes.fields.tags")}
                </label>
                <input
                  type="text"
                  value={newForm.tags_text}
                  onChange={(e) => setNewForm({ ...newForm, tags_text: e.target.value })}
                  placeholder={t("notes.fields.tagsPlaceholder")}
                  className="w-full min-h-[44px] md:min-h-[38px] px-3 py-2 text-xs leahe-input"
                />
              </div>

              <div>
                <label className="block text-xs font-medium leahe-text mb-1.5">
                  {t("notes.fields.notesBody")}
                </label>
                <textarea
                  rows={8}
                  value={newForm.content}
                  onChange={(e) => {
                    setNewForm({ ...newForm, content: e.target.value });
                    if (formError) setFormError("");
                  }}
                  placeholder={t("notes.fields.notesPlaceholder")}
                  className={`w-full p-3.5 text-xs leahe-input leading-relaxed ${
                    formError && !newForm.title.trim() && !newForm.content.trim()
                      ? "leahe-input-error"
                      : ""
                  }`}
                />
              </div>
            </div>
          ) : parsedSelected ? (
            /* VIEW OR STRUCTURED EDIT MODE */
            <div className="space-y-5">
              {/* Top Action Bar */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b leahe-border">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFile(null);
                      setSelectedDetail(null);
                      setEditing(false);
                    }}
                    aria-label={t("notes.backToList")}
                    className="lg:hidden min-h-[44px] min-w-[44px] rounded-xl leahe-btn-secondary flex items-center justify-center shrink-0"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[10px] font-semibold uppercase px-2.5 py-0.5 rounded-full leahe-pill-sage">
                        {translateEntryType(parsedSelected.entry_type)}
                      </span>
                      {parsedSelected.timestamp && (
                        <span className="text-[11px] leahe-muted flex items-center gap-1">
                          <Calendar className="w-3 h-3 shrink-0" />
                          {formatNoteTimestamp(parsedSelected.timestamp, lang)}
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-bold leahe-text break-words">
                      {parsedSelected.situation || selectedDetail?.title || selectedFile}
                    </h3>
                    {parsedSelected.tags?.length > 0 && !editing && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {parsedSelected.tags.map((tag, idx) => (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full leahe-card-recessed leahe-muted"
                          >
                            <Tag className="w-2.5 h-2.5" />
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!editing ? (
                    <>
                      <button
                        type="button"
                        onClick={handleStartEdit}
                        className="min-h-[44px] md:min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold leahe-btn-secondary flex items-center gap-1.5"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>{t("common.edit")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onConfirm({
                            title: t("notes.deleteTitle"),
                            message: t("notes.deleteMessage", { filename: selectedFile }),
                            confirmLabel: t("common.delete"),
                            onConfirm: async () => {
                              try {
                                await deleteNote(selectedFile);
                                showNotification(
                                  t("notes.deletedToast", { filename: selectedFile })
                                );
                                setSelectedFile(null);
                                setSelectedDetail(null);
                                loadNotesList();
                                onRefreshData?.();
                              } catch (err) {
                                showNotification(`${t("toast.deleteFailed")}: ${formatApiError(err)}`, "error");
                              }
                            },
                          })
                        }
                        className="min-h-[44px] md:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold leahe-pill-warm flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{t("common.delete")}</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(false);
                          setFormError("");
                        }}
                        className="min-h-[44px] md:min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-medium leahe-btn-secondary"
                      >
                        {t("common.cancel")}
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveEdit}
                        disabled={saving}
                        className="min-h-[44px] md:min-h-[36px] px-4 py-1.5 rounded-xl text-xs font-semibold leahe-btn-primary flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{saving ? t("common.saving") : t("common.save")}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {!editing ? (
                /* STRUCTURED READ-ONLY VIEW (ZERO RAW YAML) */
                <div className="space-y-4">
                  {/* Mood & Emotion Summary Cards */}
                  {(parsedSelected.initial_mood !== null ||
                    parsedSelected.primary_emotion ||
                    parsedSelected.energy_level !== null) && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {parsedSelected.initial_mood !== null && (
                        <div className="leahe-card-recessed p-3.5 space-y-1">
                          <div className="text-[11px] leahe-muted font-medium">
                            {t("notes.fields.moodShift")}
                          </div>
                          <div className="text-sm font-bold leahe-text flex items-center gap-1.5">
                            <span
                              className={
                                parsedSelected.initial_mood <= 3 ? "leahe-warm-text" : "leahe-text"
                              }
                            >
                              {parsedSelected.initial_mood}/10
                            </span>
                            {parsedSelected.final_mood !== null &&
                              parsedSelected.final_mood !== undefined && (
                                <>
                                  <ArrowRight className="w-3.5 h-3.5 leahe-subtle" />
                                  <span className="leahe-sage-text">
                                    {parsedSelected.final_mood}/10
                                  </span>
                                </>
                              )}
                          </div>
                        </div>
                      )}

                      {parsedSelected.primary_emotion && (
                        <div className="leahe-card-recessed p-3.5 space-y-1">
                          <div className="text-[11px] leahe-muted font-medium">
                            {t("notes.fields.emotion")}
                          </div>
                          <div className="text-sm font-bold leahe-text">
                            {translateEmotion(parsedSelected.primary_emotion)}
                            {parsedSelected.emotion_intensity_initial !== null &&
                              parsedSelected.emotion_intensity_initial !== undefined && (
                                <span className="text-xs font-normal leahe-muted ml-1.5">
                                  ({parsedSelected.emotion_intensity_initial}%)
                                </span>
                              )}
                          </div>
                        </div>
                      )}

                      {parsedSelected.energy_level !== null && (
                        <div className="leahe-card-recessed p-3.5 space-y-1">
                          <div className="text-[11px] leahe-muted font-medium">
                            {t("quickCheckin.energy")}
                          </div>
                          <div className="text-sm font-bold leahe-sage-text">
                            {parsedSelected.energy_level}/10
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Pleasure Prediction Card */}
                  {parsedSelected.task_fields && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="leahe-card-recessed p-4 space-y-1.5 text-xs">
                        <div className="text-[11px] font-bold uppercase tracking-wider leahe-muted">
                          {t("notes.fields.prediction")}
                        </div>
                        <div className="leahe-text">
                          {t("behavioral.pleasure.predDiffShort")}{" "}
                          <b>{parsedSelected.task_fields.predicted_difficulty ?? t("common.na")}%</b>
                        </div>
                        <div className="leahe-text">
                          {t("behavioral.pleasure.predPleaShort")}{" "}
                          <b>{parsedSelected.task_fields.predicted_pleasure ?? t("common.na")}%</b>
                        </div>
                      </div>
                      <div className="leahe-card-recessed p-4 space-y-1.5 text-xs">
                        <div className="text-[11px] font-bold uppercase tracking-wider leahe-sage-text">
                          {t("notes.fields.outcome")}
                        </div>
                        <div className="leahe-text">
                          {t("behavioral.pleasure.actDiffShort")}{" "}
                          <b>
                            {parsedSelected.task_fields.actual_difficulty !== null &&
                            parsedSelected.task_fields.actual_difficulty !== undefined
                              ? `${parsedSelected.task_fields.actual_difficulty}%`
                              : t("common.pending")}
                          </b>
                        </div>
                        <div className="leahe-text">
                          {t("behavioral.pleasure.actPleaShort")}{" "}
                          <b>
                            {parsedSelected.task_fields.actual_pleasure !== null &&
                            parsedSelected.task_fields.actual_pleasure !== undefined
                              ? `${parsedSelected.task_fields.actual_pleasure}%`
                              : t("common.pending")}
                          </b>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Behavioral Experiment Card */}
                  {parsedSelected.experiment_fields && (
                    <div className="space-y-3">
                      {parsedSelected.experiment_fields.fear_prediction && (
                        <div className="p-4 rounded-2xl leahe-pill-warm space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider">
                            <span>{t("behavioral.experiments.fearLabel")}</span>
                            {parsedSelected.experiment_fields.predicted_belief !== null && (
                              <span>{parsedSelected.experiment_fields.predicted_belief}%</span>
                            )}
                          </div>
                          <p className="text-xs leahe-text leading-relaxed">
                            {parsedSelected.experiment_fields.fear_prediction}
                          </p>
                        </div>
                      )}
                      {parsedSelected.experiment_fields.experiment_plan && (
                        <div className="leahe-card-recessed p-4 space-y-1">
                          <div className="text-[11px] font-bold uppercase tracking-wider leahe-muted">
                            {t("behavioral.experiments.planPrefix")}
                          </div>
                          <p className="text-xs leahe-text leading-relaxed">
                            {parsedSelected.experiment_fields.experiment_plan}
                          </p>
                        </div>
                      )}
                      {parsedSelected.experiment_fields.actual_outcome && (
                        <div className="p-4 rounded-2xl leahe-pill-sage space-y-1">
                          <div className="text-[11px] font-bold uppercase tracking-wider">
                            {t("behavioral.experiments.actualOutcome")}
                          </div>
                          <p className="text-xs leahe-text leading-relaxed">
                            {parsedSelected.experiment_fields.actual_outcome}
                          </p>
                          {parsedSelected.experiment_fields.conclusion && (
                            <p className="text-[11px] leahe-muted pt-1">
                              {parsedSelected.experiment_fields.conclusion}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* CBT Structured Sections */}
                  {parsedSelected.automatic_thought && (
                    <div
                      className="p-4 rounded-2xl space-y-1.5"
                      style={{
                        backgroundColor: "var(--leahe-warm-soft)",
                        border: "1px solid var(--leahe-warm-border)",
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider leahe-warm-text">
                        <span>{t("notes.fields.automaticThought")}</span>
                        {parsedSelected.belief_initial !== null &&
                          parsedSelected.belief_initial !== undefined && (
                            <span>
                              {t("notes.fields.beliefInitial")}: {parsedSelected.belief_initial}%
                            </span>
                          )}
                      </div>
                      <p className="text-xs leahe-text font-medium leading-relaxed break-words">
                        &ldquo;{parsedSelected.automatic_thought}&rdquo;
                      </p>
                    </div>
                  )}

                  {parsedSelected.distortions?.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider leahe-muted">
                        {t("notes.fields.distortions")}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {parsedSelected.distortions.map((d, idx) => (
                          <span
                            key={idx}
                            className="text-xs px-2.5 py-1 rounded-xl leahe-pill-warm font-medium"
                          >
                            {translateDistortionName(d)}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {(parsedSelected.evidence_for || parsedSelected.evidence_against) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {parsedSelected.evidence_for && (
                        <div className="leahe-card-recessed p-4 space-y-1.5">
                          <div className="text-[11px] font-bold uppercase tracking-wider leahe-muted">
                            {t("notes.fields.evidenceFor")}
                          </div>
                          <p className="text-xs leahe-text leading-relaxed break-words">
                            {parsedSelected.evidence_for}
                          </p>
                        </div>
                      )}
                      {parsedSelected.evidence_against && (
                        <div className="leahe-card-recessed p-4 space-y-1.5">
                          <div className="text-[11px] font-bold uppercase tracking-wider leahe-sage-text">
                            {t("notes.fields.evidenceAgainst")}
                          </div>
                          <p className="text-xs leahe-text leading-relaxed break-words">
                            {parsedSelected.evidence_against}
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {parsedSelected.alternative_thought && (
                    <div
                      className="p-4 rounded-2xl space-y-1.5"
                      style={{
                        backgroundColor: "var(--leahe-accent-soft)",
                        border: "1px solid var(--leahe-accent-border)",
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider leahe-sage-text">
                        <span>{t("notes.fields.alternativeThought")}</span>
                        {parsedSelected.belief_final !== null &&
                          parsedSelected.belief_final !== undefined && (
                            <span>
                              {t("notes.fields.beliefFinal")}: {parsedSelected.belief_final}%
                            </span>
                          )}
                      </div>
                      <p className="text-xs leahe-text leading-relaxed break-words">
                        {parsedSelected.alternative_thought}
                      </p>
                    </div>
                  )}

                  {parsedSelected.action_plan && (
                    <div className="leahe-card-recessed p-4 space-y-1">
                      <div className="text-[11px] font-bold uppercase tracking-wider leahe-sage-text">
                        {t("notes.fields.actionPlan")}
                      </div>
                      <p className="text-xs leahe-text leading-relaxed break-words">
                        {parsedSelected.action_plan}
                      </p>
                    </div>
                  )}

                  {parsedSelected.technique_used && (
                    <div className="text-[11px] leahe-muted flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 leahe-sage-text shrink-0" />
                      <span>{translateMethod(parsedSelected.technique_used)}</span>
                    </div>
                  )}

                  {/* Reflection / Freeform Prose */}
                  {(parsedSelected.notes ||
                    (!parsedSelected.hasFrontmatter && parsedSelected.body_markdown)) && (
                    <div className="leahe-card-recessed p-4 space-y-1.5">
                      <div className="text-[11px] font-bold uppercase tracking-wider leahe-muted">
                        {t("notes.fields.notesBody")}
                      </div>
                      <p className="text-xs leahe-text whitespace-pre-wrap leading-relaxed break-words">
                        {parsedSelected.notes || parsedSelected.body_markdown}
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                /* STRUCTURED EDIT FORM (NO RAW YAML TEXTAREA) */
                editForm && (
                  <div className="space-y-4">
                    {formError && (
                      <div
                        role="alert"
                        className="p-3 rounded-xl leahe-pill-warm text-xs font-medium flex items-center gap-2"
                      >
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{formError}</span>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-medium leahe-text mb-1.5">
                        {t("notes.fields.title")}
                      </label>
                      <input
                        type="text"
                        value={editForm.title}
                        onChange={(e) => {
                          setEditForm({ ...editForm, title: e.target.value });
                          if (formError) setFormError("");
                        }}
                        placeholder={t("notes.fields.titlePlaceholder")}
                        className="w-full min-h-[44px] md:min-h-[38px] px-3 py-2 text-xs leahe-input"
                      />
                    </div>

                    {parsedSelected.entry_type !== "pleasure_prediction" &&
                      parsedSelected.entry_type !== "behavioral_experiment" && (
                        <>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                            <div className="min-w-0">
                              <label className="block text-xs font-medium leahe-text mb-1.5">
                                {t("notes.fields.mood")}:{" "}
                                <span className="font-bold leahe-sage-text">
                                  {editForm.initial_mood}/10
                                </span>
                              </label>
                              <input
                                type="range"
                                min="1"
                                max="10"
                                value={editForm.initial_mood ?? 5}
                                onChange={(e) =>
                                  setEditForm({
                                    ...editForm,
                                    initial_mood: Number(e.target.value),
                                  })
                                }
                                className="w-full h-8 leahe-range-sage"
                              />
                            </div>

                            <div className="min-w-0">
                              <label className="block text-xs font-medium leahe-text mb-1.5">
                                {t("notes.fields.emotion")}
                              </label>
                              <select
                                value={editForm.primary_emotion}
                                onChange={(e) =>
                                  setEditForm({ ...editForm, primary_emotion: e.target.value })
                                }
                                className="w-full min-h-[44px] md:min-h-[38px] px-3 py-2 text-xs leahe-input"
                              >
                                {renderEmotionSelectOptions(
                                  emotions,
                                  translateEmotion,
                                  translateEmotionCategory
                                )}
                              </select>
                            </div>

                            <div className="min-w-0">
                              <label className="block text-xs font-medium leahe-text mb-1.5">
                                {t("notes.fields.intensity")}:{" "}
                                <span className="font-bold leahe-warm-text">
                                  {editForm.emotion_intensity_initial}%
                                </span>
                              </label>
                              <input
                                type="range"
                                min="0"
                                max="100"
                                step="5"
                                value={editForm.emotion_intensity_initial ?? 50}
                                onChange={(e) =>
                                  setEditForm({
                                    ...editForm,
                                    emotion_intensity_initial: Number(e.target.value),
                                  })
                                }
                                className="w-full h-8 leahe-range-warm"
                              />
                            </div>
                          </div>

                          <div>
                            <label className="block text-xs font-medium leahe-text mb-1.5">
                              {t("notes.fields.tags")}
                            </label>
                            <input
                              type="text"
                              value={editForm.tags_text}
                              onChange={(e) =>
                                setEditForm({ ...editForm, tags_text: e.target.value })
                              }
                              placeholder={t("notes.fields.tagsPlaceholder")}
                              className="w-full min-h-[44px] md:min-h-[38px] px-3 py-2 text-xs leahe-input"
                            />
                          </div>
                        </>
                      )}

                    {isCbtRecord && (
                      <div className="space-y-4 pt-2 border-t leahe-border">
                        <div>
                          <label className="block text-xs font-medium leahe-text mb-1.5">
                            {t("notes.fields.automaticThought")}
                          </label>
                          <textarea
                            rows={2}
                            value={editForm.automatic_thought}
                            onChange={(e) =>
                              setEditForm({ ...editForm, automatic_thought: e.target.value })
                            }
                            className="w-full p-3 text-xs leahe-input"
                          />
                        </div>

                        {distortions.length > 0 && (
                          <div>
                            <label className="block text-xs font-medium leahe-text mb-1.5">
                              {t("notes.fields.distortions")}
                            </label>
                            <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto p-2.5 leahe-card-recessed">
                              {distortions.map((d) => {
                                const active = editForm.distortions.some((item) =>
                                  distortionMatches(item, d.name)
                                );
                                return (
                                  <button
                                    key={d.code}
                                    type="button"
                                    onClick={() => toggleEditDistortion(d.name)}
                                    className={`px-2.5 py-1 rounded-xl text-[11px] font-medium transition ${
                                      active
                                        ? "leahe-pill-warm"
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

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-medium leahe-text mb-1.5">
                              {t("notes.fields.evidenceFor")}
                            </label>
                            <textarea
                              rows={3}
                              value={editForm.evidence_for}
                              onChange={(e) =>
                                setEditForm({ ...editForm, evidence_for: e.target.value })
                              }
                              className="w-full p-3 text-xs leahe-input"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium leahe-text mb-1.5">
                              {t("notes.fields.evidenceAgainst")}
                            </label>
                            <textarea
                              rows={3}
                              value={editForm.evidence_against}
                              onChange={(e) =>
                                setEditForm({ ...editForm, evidence_against: e.target.value })
                              }
                              className="w-full p-3 text-xs leahe-input"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-medium leahe-sage-text mb-1.5">
                            {t("notes.fields.alternativeThought")}
                          </label>
                          <textarea
                            rows={3}
                            value={editForm.alternative_thought}
                            onChange={(e) =>
                              setEditForm({ ...editForm, alternative_thought: e.target.value })
                            }
                            className="w-full p-3 text-xs leahe-input"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-medium leahe-text mb-1.5">
                              {t("notes.fields.finalMood")}:{" "}
                              <span className="font-bold leahe-sage-text">
                                {editForm.final_mood !== "" && editForm.final_mood !== null
                                  ? `${editForm.final_mood}/10`
                                  : t("common.na")}
                              </span>
                            </label>
                            <input
                              type="range"
                              min="1"
                              max="10"
                              value={
                                editForm.final_mood !== "" && editForm.final_mood !== null
                                  ? editForm.final_mood
                                  : editForm.initial_mood ?? 5
                              }
                              onChange={(e) =>
                                setEditForm({ ...editForm, final_mood: Number(e.target.value) })
                              }
                              className="w-full h-8 leahe-range-sage"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium leahe-text mb-1.5">
                              {t("notes.fields.actionPlan")}
                            </label>
                            <input
                              type="text"
                              value={editForm.action_plan}
                              onChange={(e) =>
                                setEditForm({ ...editForm, action_plan: e.target.value })
                              }
                              className="w-full min-h-[44px] md:min-h-[38px] px-3 py-2 text-xs leahe-input"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-medium leahe-text mb-1.5">
                        {t("notes.fields.notesBody")}
                      </label>
                      <textarea
                        rows={5}
                        value={editForm.notes}
                        onChange={(e) => {
                          setEditForm({ ...editForm, notes: e.target.value });
                          if (formError) setFormError("");
                        }}
                        placeholder={t("notes.fields.notesPlaceholder")}
                        className="w-full p-3.5 text-xs leahe-input leading-relaxed"
                      />
                    </div>
                  </div>
                )
              )}
            </div>
          ) : (
            <div className="py-12 text-center text-xs leahe-muted">{t("notes.loading")}</div>
          )}
        </div>
      </div>
    </div>
  );
}
