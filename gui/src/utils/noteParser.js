function unquoteScalar(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2) ||
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2)
  ) {
    return s
      .slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\'/g, "'")
      .replace(/\\n/g, "\n");
  }
  return s;
}

function parseInlineArray(raw) {
  const inner = raw.slice(1, -1).trim();
  if (!inner) return [];
  return inner
    .split(",")
    .map((part) => unquoteScalar(part))
    .filter(Boolean);
}

function coerceValue(raw) {
  const s = String(raw ?? "").trim();
  if (s === "" || s === "null" || s === "~") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  if (s.startsWith("[") && s.endsWith("]")) {
    return parseInlineArray(s);
  }
  if (/^-?\d+$/.test(s)) {
    const n = parseInt(s, 10);
    return Number.isNaN(n) ? s : n;
  }
  if (/^-?\d+\.\d+$/.test(s)) {
    const n = parseFloat(s);
    return Number.isNaN(n) ? s : n;
  }
  return unquoteScalar(s);
}

export function stripFrontmatter(rawContent) {
  const text = String(rawContent || "").replace(/\r\n/g, "\n");
  if (!text.startsWith("---\n") && text.trimStart().indexOf("---\n") !== 0) {
    return text.trim();
  }
  const trimmed = text.trimStart();
  const match = trimmed.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) return text.trim();
  return trimmed.slice(match[0].length).trim();
}

function parseYamlFrontmatter(rawContent) {
  const text = String(rawContent || "").replace(/\r\n/g, "\n").trimStart();
  const match = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) {
    return { frontmatter: {}, body: String(rawContent || "").trim(), hasFrontmatter: false };
  }

  const yamlBlock = match[1];
  const body = text.slice(match[0].length).trim();
  const frontmatter = {};
  const lines = yamlBlock.split("\n");
  let currentKey = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#")) continue;

    const listMatch = line.match(/^\s*-\s+(.*)$/);
    if (listMatch && currentKey) {
      if (!Array.isArray(frontmatter[currentKey])) {
        frontmatter[currentKey] = [];
      }
      const val = unquoteScalar(listMatch[1]);
      if (val) frontmatter[currentKey].push(val);
      continue;
    }

    const kvMatch = line.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/);
    if (kvMatch) {
      const key = kvMatch[1];
      const rawVal = kvMatch[2];
      currentKey = key;
      if (rawVal === "" || rawVal === "|" || rawVal === ">") {
        // Might be followed by list items or multiline text
        const nextLine = lines[i + 1] || "";
        if (/^\s*-\s+/.test(nextLine)) {
          frontmatter[key] = [];
        } else if (rawVal === "|" || rawVal === ">") {
          const collected = [];
          while (i + 1 < lines.length && (/^\s{2,}/.test(lines[i + 1]) || !lines[i + 1].trim())) {
            i += 1;
            collected.push(lines[i].replace(/^\s{2}/, ""));
          }
          frontmatter[key] = collected.join("\n").trim();
        } else {
          frontmatter[key] = null;
        }
      } else {
        frontmatter[key] = coerceValue(rawVal);
      }
    }
  }

  return { frontmatter, body, hasFrontmatter: true };
}

function extractSections(bodyMd) {
  const lines = String(bodyMd || "").replace(/\r\n/g, "\n").split("\n");
  let headingTitle = "";
  const sections = {};
  let currentHeader = null;
  let buffer = [];

  const flush = () => {
    if (currentHeader) {
      sections[currentHeader] = buffer.join("\n").trim();
    }
    buffer = [];
  };

  for (const line of lines) {
    if (line.startsWith("# ") && !headingTitle && !currentHeader) {
      headingTitle = line.slice(2).trim();
      continue;
    }
    const hMatch = line.match(/^#{2,3}\s+(.+)$/);
    if (hMatch) {
      flush();
      currentHeader = hMatch[1].trim().toLowerCase();
      continue;
    }
    if (currentHeader) {
      buffer.push(line);
    } else if (!line.startsWith("- **") && line.trim()) {
      // Unheaded body prose
      if (!sections._intro) sections._intro = line;
      else sections._intro += "\n" + line;
    }
  }
  flush();

  return { headingTitle, sections };
}

function findSection(sections, keywords) {
  for (const [hdr, val] of Object.entries(sections)) {
    if (hdr === "_intro") continue;
    if (keywords.some((kw) => hdr.includes(kw))) {
      return val || null;
    }
  }
  return null;
}

function cleanProse(text) {
  if (!text) return "";
  // Remove leading metadata bullets like "- **Mood:** ..." if left over
  const lines = String(text)
    .split("\n")
    .filter((l) => !/^\s*-\s*\*\*(Mood|Emotion|Energy|Date|Tags|Type):\*\*/i.test(l));
  return lines.join("\n").trim();
}

function parseStrList(val) {
  if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean);
  if (typeof val === "string") {
    return val
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function toIntOrNull(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? Math.round(n) : null;
}

export function parseNoteContent(rawContent, filename = "", serverParsed = null) {
  const stem = String(filename || "").replace(/\.md$/i, "");
  const { frontmatter: fm, body, hasFrontmatter } = parseYamlFrontmatter(rawContent);
  const { headingTitle, sections } = extractSections(body);

  if (serverParsed && typeof serverParsed === "object") {
    const cleanBody = cleanProse(stripFrontmatter(serverParsed.body_markdown ?? body));
    return {
      ...serverParsed,
      entry_type: serverParsed.entry_type || (hasFrontmatter ? "quick" : "note"),
      situation: serverParsed.situation || headingTitle || stem,
      distortions: Array.isArray(serverParsed.distortions) ? serverParsed.distortions : [],
      tags: Array.isArray(serverParsed.tags) ? serverParsed.tags : [],
      body_markdown: cleanBody,
      hasFrontmatter,
    };
  }

  const rawType = fm.type || fm.entry_type || (hasFrontmatter ? "quick" : "note");

  if (rawType === "pleasure_prediction") {
    const notesVal = fm.notes || findSection(sections, ["notes", "reflection"]) || null;
    return {
      entry_type: "pleasure_prediction",
      timestamp: String(fm.timestamp || ""),
      initial_mood: null,
      final_mood: null,
      mood_delta: null,
      primary_emotion: null,
      emotion_intensity_initial: null,
      emotion_intensity_final: null,
      energy_level: null,
      situation: fm.task_name || fm.title || headingTitle || stem,
      automatic_thought: null,
      belief_initial: null,
      distortions: [],
      evidence_for: null,
      evidence_against: null,
      alternative_thought: null,
      belief_final: null,
      action_plan: null,
      technique_used: null,
      tags: parseStrList(fm.tags),
      notes: notesVal,
      body_markdown: cleanProse(body),
      hasFrontmatter,
      task_fields: {
        task_name: fm.task_name || stem,
        status: fm.status || "pending",
        predicted_difficulty: toIntOrNull(fm.predicted_difficulty),
        predicted_pleasure: toIntOrNull(fm.predicted_pleasure),
        actual_difficulty: toIntOrNull(fm.actual_difficulty),
        actual_pleasure: toIntOrNull(fm.actual_pleasure),
        difficulty_delta: toIntOrNull(fm.difficulty_delta),
        pleasure_delta: toIntOrNull(fm.pleasure_delta),
        completed_at: fm.completed_at ? String(fm.completed_at) : null,
        notes: notesVal,
      },
    };
  }

  if (rawType === "behavioral_experiment") {
    const notesVal = fm.notes || findSection(sections, ["notes", "reflection"]) || null;
    return {
      entry_type: "behavioral_experiment",
      timestamp: String(fm.timestamp || ""),
      initial_mood: null,
      final_mood: null,
      mood_delta: null,
      primary_emotion: null,
      emotion_intensity_initial: null,
      emotion_intensity_final: null,
      energy_level: null,
      situation: fm.title || headingTitle || stem,
      automatic_thought: null,
      belief_initial: null,
      distortions: [],
      evidence_for: null,
      evidence_against: null,
      alternative_thought: null,
      belief_final: null,
      action_plan: null,
      technique_used: null,
      tags: parseStrList(fm.tags),
      notes: notesVal,
      body_markdown: cleanProse(body),
      hasFrontmatter,
      experiment_fields: {
        title: fm.title || stem,
        fear_prediction: fm.fear_prediction || findSection(sections, ["fear", "prediction"]) || "",
        predicted_belief: toIntOrNull(fm.predicted_belief),
        experiment_plan: fm.experiment_plan || findSection(sections, ["plan"]) || "",
        status: fm.status || "pending",
        actual_outcome: fm.actual_outcome || findSection(sections, ["outcome"]) || null,
        actual_severity: toIntOrNull(fm.actual_severity),
        prediction_error: toIntOrNull(fm.prediction_error),
        fear_realized: typeof fm.fear_realized === "boolean" ? fm.fear_realized : null,
        conclusion: fm.conclusion || findSection(sections, ["conclusion"]) || null,
        completed_at: fm.completed_at ? String(fm.completed_at) : null,
        notes: notesVal,
      },
    };
  }

  const distortionsSection = findSection(sections, ["distortion"]);
  const parsedDistortions =
    parseStrList(fm.distortions).length > 0
      ? parseStrList(fm.distortions)
      : distortionsSection
      ? distortionsSection
          .split("\n")
          .map((l) => l.replace(/^\s*[-*]\s*/, "").trim())
          .filter(Boolean)
      : [];

  const notesText =
    fm.notes ||
    findSection(sections, ["reflection", "notes"]) ||
    (!hasFrontmatter ? cleanProse(body) : cleanProse(sections._intro || "")) ||
    null;

  const initialMood = toIntOrNull(fm.initial_mood);
  const finalMood = toIntOrNull(fm.final_mood);
  const moodDelta =
    initialMood !== null && finalMood !== null ? finalMood - initialMood : null;

  return {
    entry_type: String(rawType),
    timestamp: String(fm.timestamp || ""),
    initial_mood: initialMood,
    final_mood: finalMood,
    mood_delta: moodDelta,
    primary_emotion: fm.primary_emotion || null,
    emotion_intensity_initial: toIntOrNull(fm.emotion_intensity_initial),
    emotion_intensity_final: toIntOrNull(fm.emotion_intensity_final),
    energy_level: toIntOrNull(fm.energy_level),
    situation: fm.situation || fm.title || findSection(sections, ["situation", "trigger"]) || headingTitle || stem,
    automatic_thought:
      fm.automatic_thought || findSection(sections, ["automatic", "nat"]) || null,
    belief_initial: toIntOrNull(fm.belief_initial),
    distortions: parsedDistortions,
    evidence_for: fm.evidence_for || findSection(sections, ["evidence for"]) || null,
    evidence_against: fm.evidence_against || findSection(sections, ["evidence against"]) || null,
    alternative_thought:
      fm.alternative_thought ||
      findSection(sections, ["alternative", "reframe", "rational"]) ||
      null,
    belief_final: toIntOrNull(fm.belief_final),
    action_plan: fm.action_plan || findSection(sections, ["action"]) || null,
    technique_used: fm.technique_used || null,
    tags: parseStrList(fm.tags),
    notes: notesText,
    body_markdown: cleanProse(body),
    hasFrontmatter,
  };
}

export function formatNoteTimestamp(ts, lang = "en") {
  if (!ts) return "";
  const raw = String(ts).trim();
  const d = new Date(raw);
  if (!Number.isNaN(d.getTime())) {
    try {
      return new Intl.DateTimeFormat(lang === "ru" ? "ru-RU" : "en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(d);
    } catch {
      return raw.slice(0, 16).replace("T", " ");
    }
  }
  return raw.slice(0, 16).replace("T", " ");
}
