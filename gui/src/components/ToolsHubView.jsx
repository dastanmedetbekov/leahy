import React from "react";
import {
  Feather,
  Columns3,
  ShieldAlert,
  Trophy,
  FlaskConical,
  TrendingUp,
  Clock,
  NotebookPen,
  ClipboardCheck,
  BookOpen,
  ArrowRight,
} from "lucide-react";
import { useI18n } from "../i18n";

function ToolRow({ icon: Icon, title, desc, tone = "sage", onClick, bordered = true }) {
  return (
    <div className={bordered ? "border-t leahe-border py-1" : "py-1"}>
      <button
        type="button"
        onClick={onClick}
        className="w-full py-3.5 px-2 -mx-2 rounded-xl flex items-start justify-between gap-4 text-left transition hover:bg-[var(--leahe-recessed)] group min-w-0"
      >
        <div className="flex items-start gap-3.5 min-w-0">
          <div
            className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 mt-0.5"
            style={{
              backgroundColor:
                tone === "warm" ? "var(--leahe-warm-soft)" : "var(--leahe-accent-soft)",
              color: tone === "warm" ? "var(--leahe-warm)" : "var(--leahe-accent)",
            }}
          >
            <Icon className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold leahe-text leading-snug">{title}</div>
            <p className="text-[13px] leahe-muted leading-relaxed mt-0.5">{desc}</p>
          </div>
        </div>
        <ArrowRight className="w-4 h-4 leahe-subtle shrink-0 mt-2 transition-transform group-hover:translate-x-0.5" />
      </button>
    </div>
  );
}

export default function ToolsHubView({ onNavigate }) {
  const { t } = useI18n();

  const quickExercises = [
    {
      id: "fiveStep",
      icon: Feather,
      tone: "sage",
      view: "studios",
      sub: "5col",
      title: t("toolkit.items.fiveStep.title"),
      desc: t("toolkit.items.fiveStep.desc"),
    },
    {
      id: "threeCol",
      icon: Columns3,
      tone: "sage",
      view: "studios",
      sub: "3col",
      title: t("toolkit.items.threeCol.title"),
      desc: t("toolkit.items.threeCol.desc"),
    },
    {
      id: "decat",
      icon: ShieldAlert,
      tone: "warm",
      view: "studios",
      sub: "decat",
      title: t("toolkit.items.decat.title"),
      desc: t("toolkit.items.decat.desc"),
    },
    {
      id: "wins",
      icon: Trophy,
      tone: "sage",
      view: "studios",
      sub: "wins",
      title: t("toolkit.items.wins.title"),
      desc: t("toolkit.items.wins.desc"),
    },
  ];

  const practiceTools = [
    {
      id: "experiments",
      icon: FlaskConical,
      tone: "warm",
      view: "behavioral",
      sub: "experiments",
      title: t("toolkit.items.experiments.title"),
      desc: t("toolkit.items.experiments.desc"),
    },
    {
      id: "ladders",
      icon: TrendingUp,
      tone: "warm",
      view: "behavioral",
      sub: "ladders",
      title: t("toolkit.items.ladders.title"),
      desc: t("toolkit.items.ladders.desc"),
    },
    {
      id: "procrastination",
      icon: Clock,
      tone: "sage",
      view: "behavioral",
      sub: "procrastination",
      title: t("toolkit.items.procrastination.title"),
      desc: t("toolkit.items.procrastination.desc"),
    },
    {
      id: "notes",
      icon: NotebookPen,
      tone: "sage",
      view: "notes",
      sub: "",
      title: t("toolkit.items.notes.title"),
      desc: t("toolkit.items.notes.desc"),
    },
    {
      id: "das",
      icon: ClipboardCheck,
      tone: "warm",
      view: "das",
      sub: "",
      title: t("toolkit.items.das.title"),
      desc: t("toolkit.items.das.desc"),
    },
    {
      id: "guides",
      icon: BookOpen,
      tone: "sage",
      view: "guides",
      sub: "distortions",
      title: t("toolkit.items.guides.title"),
      desc: t("toolkit.items.guides.desc"),
    },
  ];

  return (
    <div className="max-w-2xl mx-auto py-2 sm:py-4 space-y-8 min-w-0 animate-fade-in">
      <header className="space-y-1.5 border-b leahe-border pb-5">
        <h2 className="leahe-serif text-2xl sm:text-3xl font-semibold leahe-text">
          {t("toolkit.title")}
        </h2>
        <p className="text-sm leahe-muted leading-relaxed">{t("toolkit.subtitle")}</p>
      </header>

      <section className="space-y-1">
        <h3 className="text-xs font-semibold uppercase tracking-wider leahe-subtle pb-2">
          {t("toolkit.quickSection")}
        </h3>
        <div>
          {quickExercises.map((item, idx) => (
            <ToolRow
              key={item.id}
              bordered={idx > 0}
              icon={item.icon}
              title={item.title}
              desc={item.desc}
              tone={item.tone}
              onClick={() => onNavigate(item.view, item.sub)}
            />
          ))}
        </div>
      </section>

      <section className="space-y-1">
        <h3 className="text-xs font-semibold uppercase tracking-wider leahe-subtle pb-2">
          {t("toolkit.deepSection")}
        </h3>
        <div>
          {practiceTools.map((item, idx) => (
            <ToolRow
              key={item.id}
              bordered={idx > 0}
              icon={item.icon}
              title={item.title}
              desc={item.desc}
              tone={item.tone}
              onClick={() => onNavigate(item.view, item.sub)}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
