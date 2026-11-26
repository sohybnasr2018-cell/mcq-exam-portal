import { normalizeDigits } from './digits';

export interface ParsedOption {
  text: string;
  isCorrect: boolean;
}

export interface ParsedQuestion {
  text: string;
  marks: number;
  options: ParsedOption[];
}

export interface ParsedExamTxt {
  meta: {
    title?: string;
    duration?: number;
    instructions?: string;
  };
  questions: ParsedQuestion[];
  errors: string[];
  warnings: string[];
}

export const EXAM_TXT_TEMPLATE = `Title: Hematology Quiz - Sample Exam
Duration: 30
Instructions: Read each question carefully before selecting your answer.

===

Q: What is the normal lifespan of a mature human red blood cell (erythrocyte) in circulation?
A) 30 days
B) 60 days
C) 120 days
D) 180 days
Answer: C
Marks: 1

---

Q: Which vitamin is essential for the synthesis of clotting factors II, VII, IX, and X in the liver?
A) Vitamin C
B) Vitamin K
C) Vitamin B12
D) Vitamin D
Answer: B
Marks: 1

---

Q: A patient presents with microcytic, hypochromic anemia and low serum ferritin. Which condition is most likely?
A) Iron deficiency anemia
B) Megaloblastic anemia
C) Aplastic anemia
D) Hemolytic anemia
Answer: A
Marks: 2
`;

export function downloadExamTemplate(): void {
  const blob = new Blob(['\uFEFF' + EXAM_TXT_TEMPLATE], {
    type: 'text/plain;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', 'exam_template.txt');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

const OPTION_LABEL_INDEX: Record<string, number> = {
  a: 0,
  b: 1,
  c: 2,
  d: 3,
  e: 4,
  f: 5,
  'أ': 0,
  'ا': 0,
  'ب': 1,
  'ج': 2,
  'د': 3,
  'ه': 4,
  'هـ': 4,
  'و': 5,
  '1': 0,
  '2': 1,
  '3': 2,
  '4': 3,
  '5': 4,
  '6': 5,
};

const OPTION_LINE_RE = /^\s*(\*)?\s*\(?([A-Fa-fأابجدهو1-6])\)?\s*[.)\-:]\s+(.+)$/;
const QUESTION_START_RE = /^\s*(?:Q(?:uestion)?\s*\d*|س(?:ؤال)?\s*\d*)\s*[:.\-)]\s*(.*)$/i;
const NUMBERED_QUESTION_RE = /^\s*(\d+)\s*[.)]\s+(.+)$/;
const ANSWER_LINE_RE = /^\s*(?:Answer|Ans|Correct(?:\s+Answer)?|الإجابة|الاجابة|الجواب(?:\s+الصحيح)?)\s*[:\-]\s*(.+)$/i;
const MARKS_LINE_RE = /^\s*(?:Marks?|Score|Points?|الدرجة|الدرجات)\s*[:\-]\s*(.+)$/i;
const TITLE_META_RE = /^\s*(?:Title|Exam\s*Title|العنوان|اسم\s*الامتحان)\s*[:\-]\s*(.+)$/i;
const DURATION_META_RE = /^\s*(?:Duration(?:\s*\(minutes\))?|Time|المدة)\s*[:\-]\s*(.+)$/i;
const INSTRUCTIONS_META_RE = /^\s*(?:Instructions?|التعليمات)\s*[:\-]\s*(.+)$/i;

interface DraftQuestion {
  stemLines: string[];
  options: { labelKey: string; text: string; starMarked: boolean }[];
  answerRaw?: string;
  marksRaw?: string;
}

function resolveAnswerIndex(
  answerRaw: string | undefined,
  options: { labelKey: string; text: string; starMarked: boolean }[]
): number {
  const starIdx = options.findIndex((o) => o.starMarked);
  if (!answerRaw) return starIdx;

  const cleaned = normalizeDigits(answerRaw).trim();
  // Match leading option key like "C", "C)", "(C)", "أ", "3"
  const keyMatch = cleaned.match(/^\(?([A-Fa-fأابجدهو1-6])\)?(?:[.)\-:\s].*)?$/);
  if (keyMatch) {
    const key = keyMatch[1].toLowerCase();
    const byLabel = options.findIndex((o) => o.labelKey === key);
    if (byLabel !== -1) return byLabel;
    const mapped = OPTION_LABEL_INDEX[key];
    if (mapped !== undefined && mapped >= 0 && mapped < options.length) {
      return mapped;
    }
  }

  // Fallback: exact text match
  const byText = options.findIndex(
    (o) => o.text.trim().toLowerCase() === cleaned.toLowerCase()
  );
  if (byText !== -1) return byText;

  return starIdx;
}

export function parseExamTxt(raw: string): ParsedExamTxt {
  const errors: string[] = [];
  const warnings: string[] = [];
  const meta: ParsedExamTxt['meta'] = {};

  if (!raw || !raw.trim()) {
    return {
      meta,
      questions: [],
      errors: ['الملف فارغ. يرجى تحميل ملف يحتوي على أسئلة أو تحميل القالب الجاهز أولاً.'],
      warnings,
    };
  }

  // Strip UTF-8 BOM and normalize line endings
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');

  const drafts: DraftQuestion[] = [];
  const state: { current: DraftQuestion | null } = { current: null };
  let inHeaderPhase = true;

  const finalizeCurrent = () => {
    const cur = state.current;
    if (!cur) return;
    const hasContent =
      cur.stemLines.some((l) => l.trim().length > 0) || cur.options.length > 0;
    if (hasContent) {
      drafts.push(cur);
    }
    state.current = null;
  };

  const ensureCurrent = (): DraftQuestion => {
    if (!state.current) {
      state.current = { stemLines: [], options: [] };
    }
    return state.current;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    // Ignore comment lines
    if (trimmed.startsWith('#') || trimmed.startsWith('//')) {
      continue;
    }

    // Section / Question separators
    if (/^={3,}$/.test(trimmed)) {
      inHeaderPhase = false;
      finalizeCurrent();
      continue;
    }

    if (/^-{3,}$/.test(trimmed)) {
      inHeaderPhase = false;
      finalizeCurrent();
      continue;
    }

    if (trimmed === '') {
      // Blank line inside multi-line question stem only if options haven't started
      continue;
    }

    // Header metadata lines (only before questions start)
    if (inHeaderPhase && !state.current) {
      const titleMatch = trimmed.match(TITLE_META_RE);
      if (titleMatch) {
        meta.title = titleMatch[1].trim();
        continue;
      }
      const durMatch = trimmed.match(DURATION_META_RE);
      if (durMatch) {
        const digits = normalizeDigits(durMatch[1]).match(/\d+/);
        if (digits) meta.duration = parseInt(digits[0], 10);
        continue;
      }
      const instMatch = trimmed.match(INSTRUCTIONS_META_RE);
      if (instMatch) {
        meta.instructions = instMatch[1].trim();
        continue;
      }
    }

    // Once a non-metadata line appears, header phase ends
    inHeaderPhase = false;

    // Answer line
    const ansMatch = trimmed.match(ANSWER_LINE_RE);
    if (ansMatch) {
      ensureCurrent().answerRaw = ansMatch[1].trim();
      continue;
    }

    // Marks line
    const marksMatch = trimmed.match(MARKS_LINE_RE);
    if (marksMatch) {
      ensureCurrent().marksRaw = marksMatch[1].trim();
      continue;
    }

    // Explicit Q: / Q1: / س: header
    const qMatch = trimmed.match(QUESTION_START_RE);
    if (qMatch) {
      if (state.current && state.current.options.length > 0) {
        finalizeCurrent();
      }
      const draft = ensureCurrent();
      if (qMatch[1].trim()) {
        draft.stemLines.push(qMatch[1].trim());
      }
      continue;
    }

    // Option line: A) ..., B. ..., *C) ..., أ) ...
    const optMatch = rawLine.match(OPTION_LINE_RE);
    if (optMatch) {
      const leadingStar = Boolean(optMatch[1]);
      const labelKey = optMatch[2].toLowerCase();
      let optText = optMatch[3].trim();
      let trailingStar = false;
      if (optText.endsWith('*') && optText.length > 1) {
        trailingStar = true;
        optText = optText.slice(0, -1).trim();
      }
      ensureCurrent().options.push({
        labelKey,
        text: optText,
        starMarked: leadingStar || trailingStar,
      });
      continue;
    }

    // Numbered line (e.g., "1. Question text") when starting a new question after options
    const numQMatch = trimmed.match(NUMBERED_QUESTION_RE);
    if (numQMatch && state.current && state.current.options.length > 0) {
      finalizeCurrent();
      const draft = ensureCurrent();
      draft.stemLines.push(numQMatch[2].trim());
      continue;
    }

    // Plain line: part of the question stem
    const draft = ensureCurrent();
    if (draft.options.length > 0) {
      // Append continuation text to last option if options already started and no separator yet
      const lastOpt = draft.options[draft.options.length - 1];
      lastOpt.text = `${lastOpt.text} ${trimmed}`.trim();
    } else {
      // Strip leading numbering like "1." on first line of a block if present
      const cleanStem = numQMatch ? numQMatch[2].trim() : trimmed;
      draft.stemLines.push(cleanStem);
    }
  }

  finalizeCurrent();

  if (drafts.length === 0) {
    errors.push('لم يتم العثور على أي أسئلة داخل الملف. تأكد من اتباع نفس تنسيق القالب (Q: و A) و Answer:).');
    return { meta, questions: [], errors, warnings };
  }

  const questions: ParsedQuestion[] = [];

  drafts.forEach((d, idx) => {
    const qNum = idx + 1;
    const stem = d.stemLines.join('\n').trim();
    if (!stem) {
      errors.push(`السؤال رقم ${qNum}: نص السؤال فارغ.`);
      return;
    }
    if (d.options.length < 2) {
      errors.push(`السؤال رقم ${qNum}: يجب أن يحتوي على اختيارين على الأقل (تم العثور على ${d.options.length}).`);
      return;
    }

    const correctIdx = resolveAnswerIndex(d.answerRaw, d.options);
    if (correctIdx < 0 || correctIdx >= d.options.length) {
      errors.push(
        `السؤال رقم ${qNum}: لم يتم تحديد الإجابة الصحيحة (أضف سطر Answer: C أو ضع * قبل الاختيار الصحيح).`
      );
      return;
    }

    let marks = 1;
    if (d.marksRaw) {
      const normalized = normalizeDigits(d.marksRaw);
      const parsedMarks = parseFloat(normalized);
      if (!Number.isNaN(parsedMarks) && parsedMarks > 0) {
        marks = parsedMarks;
      } else {
        warnings.push(`السؤال رقم ${qNum}: قيمة الدرجة "${d.marksRaw}" غير واضحة، تم اعتماد 1 درجة افتراضياً.`);
      }
    }

    questions.push({
      text: stem,
      marks,
      options: d.options.map((o, oIdx) => ({
        text: o.text,
        isCorrect: oIdx === correctIdx,
      })),
    });
  });

  return { meta, questions, errors, warnings };
}
