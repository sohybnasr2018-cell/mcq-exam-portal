import { useEffect, useState, DragEvent } from 'react';
import { supabase } from '../../lib/supabase';
import {
  Upload,
  Download,
  FileText,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Sparkles,
  X,
} from 'lucide-react';
import {
  downloadExamTemplate,
  parseExamTxt,
  ParsedExamTxt,
  EXAM_TXT_TEMPLATE,
} from '../../utils/examTxtParser';

interface TxtExamImporterProps {
  mode: 'create-exam' | 'add-questions';
  examId?: string;
  existingCount?: number;
  onImported: (result?: { examId?: string }) => void;
  onClose?: () => void;
}

export default function TxtExamImporter({
  mode,
  examId,
  existingCount = 0,
  onImported,
  onClose,
}: TxtExamImporterProps) {
  const [inputTab, setInputTab] = useState<'file' | 'paste'>('file');
  const [rawText, setRawText] = useState('');
  const [fileName, setFileName] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [parsed, setParsed] = useState<ParsedExamTxt | null>(null);

  // Create-exam metadata overrides
  const [examTitle, setExamTitle] = useState('');
  const [examDuration, setExamDuration] = useState(60);
  const [examInstructions, setExamInstructions] = useState('');
  const [showResults, setShowResults] = useState(true);
  const [showAnswers, setShowAnswers] = useState(true);
  const [showLeaderboard, setShowLeaderboard] = useState(true);
  const [skipRegistration, setSkipRegistration] = useState(false);

  // Add-questions mode strategy
  const [replaceExisting, setReplaceExisting] = useState(false);

  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');

  useEffect(() => {
    if (!rawText.trim()) {
      setParsed(null);
      return;
    }
    const res = parseExamTxt(rawText);
    setParsed(res);
    if (mode === 'create-exam') {
      if (res.meta.title && !examTitle) setExamTitle(res.meta.title);
      if (res.meta.duration && res.meta.duration > 0) setExamDuration(res.meta.duration);
      if (res.meta.instructions && !examInstructions) setExamInstructions(res.meta.instructions);
    }
  }, [rawText, mode]);

  const handleFileRead = (file: File) => {
    setImportError('');
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = String(ev.target?.result || '');
      setRawText(content);
      const res = parseExamTxt(content);
      setParsed(res);
      if (mode === 'create-exam') {
        if (res.meta.title) setExamTitle(res.meta.title);
        if (res.meta.duration && res.meta.duration > 0) setExamDuration(res.meta.duration);
        if (res.meta.instructions) setExamInstructions(res.meta.instructions);
      }
    };
    reader.onerror = () => {
      setImportError('تعذر قراءة الملف. تأكد من أن الملف بصيغة نصية (UTF-8 .txt).');
    };
    reader.readAsText(file, 'UTF-8');
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFileRead(file);
  };

  const handleLoadSample = () => {
    setFileName('exam_template.txt');
    setRawText(EXAM_TXT_TEMPLATE);
    const res = parseExamTxt(EXAM_TXT_TEMPLATE);
    setParsed(res);
    if (mode === 'create-exam') {
      if (res.meta.title) setExamTitle(res.meta.title);
      if (res.meta.duration) setExamDuration(res.meta.duration);
      if (res.meta.instructions) setExamInstructions(res.meta.instructions);
    }
  };

  const handleImport = async () => {
    if (!parsed || parsed.questions.length === 0 || parsed.errors.length > 0) return;
    setImportError('');

    if (mode === 'create-exam') {
      if (!examTitle.trim()) {
        setImportError('يرجى إدخال عنوان الامتحان قبل الاستيراد.');
        return;
      }
      if (!examDuration || examDuration < 1) {
        setImportError('مدة الامتحان يجب أن تكون دقيقة واحدة على الأقل.');
        return;
      }
    }

    setImporting(true);
    try {
      let targetExamId = examId;

      // 1. Create exam if in create-exam mode
      if (mode === 'create-exam') {
        const basePayload = {
          title: examTitle.trim(),
          instructions: examInstructions.trim(),
          duration_minutes: examDuration,
          show_results: showResults,
          show_answers: showAnswers,
        };
        let { data: createdExam, error: examErr } = await supabase
          .from('exams')
          .insert([
            {
              ...basePayload,
              show_leaderboard: showLeaderboard,
              skip_registration: skipRegistration,
            },
          ])
          .select('id')
          .single();

        if (
          examErr &&
          (examErr.message?.includes('show_leaderboard') ||
            examErr.message?.includes('skip_registration'))
        ) {
          if (skipRegistration) {
            alert('لتفعيل "بدون تسجيل دخول"، يرجى تشغيل كود SQL الجديد في Supabase أولاً.');
          }
          const retry = await supabase
            .from('exams')
            .insert([basePayload])
            .select('id')
            .single();
          createdExam = retry.data;
          examErr = retry.error;
        }

        if (examErr || !createdExam) {
          throw new Error(examErr?.message || 'فشل إنشاء الامتحان.');
        }
        targetExamId = createdExam.id;
      }

      if (!targetExamId) throw new Error('معرّف الامتحان غير متوفر.');

      // 2. Optionally delete old questions when replacing
      let startOrder = mode === 'add-questions' ? existingCount : 0;
      if (mode === 'add-questions' && replaceExisting && existingCount > 0) {
        const { error: delErr } = await supabase
          .from('questions')
          .delete()
          .eq('exam_id', targetExamId);
        if (delErr) throw delErr;
        startOrder = 0;
      }

      // 3. Batch insert questions
      const questionRows = parsed.questions.map((q, idx) => ({
        exam_id: targetExamId,
        text: q.text,
        marks: q.marks,
        order_num: startOrder + idx,
      }));

      const { data: insertedQuestions, error: qErr } = await supabase
        .from('questions')
        .insert(questionRows)
        .select('id, order_num');

      if (qErr || !insertedQuestions) {
        throw new Error(qErr?.message || 'فشل حفظ الأسئلة.');
      }

      // Map order_num -> question id
      const qIdByOrder = new Map<number, string>();
      insertedQuestions.forEach((row: any) => {
        qIdByOrder.set(row.order_num, row.id);
      });

      // 4. Batch insert options
      const optionRows: {
        question_id: string;
        text: string;
        order_num: number;
      }[] = [];

      parsed.questions.forEach((q, qIdx) => {
        const qId = qIdByOrder.get(startOrder + qIdx);
        if (!qId) return;
        q.options.forEach((opt, oIdx) => {
          optionRows.push({
            question_id: qId,
            text: opt.text,
            order_num: oIdx,
          });
        });
      });

      const { data: insertedOptions, error: optErr } = await supabase
        .from('options')
        .insert(optionRows)
        .select('id, question_id, order_num');

      if (optErr || !insertedOptions) {
        throw new Error(optErr?.message || 'فشل حفظ الاختيارات.');
      }

      // Map (question_id + '_' + order_num) -> option id
      const optIdByKey = new Map<string, string>();
      insertedOptions.forEach((row: any) => {
        optIdByKey.set(`${row.question_id}_${row.order_num}`, row.id);
      });

      // 5. Batch insert question_keys
      const keyRows: { question_id: string; correct_option_id: string }[] = [];
      parsed.questions.forEach((q, qIdx) => {
        const qId = qIdByOrder.get(startOrder + qIdx);
        if (!qId) return;
        const correctOptIdx = q.options.findIndex((o) => o.isCorrect);
        const correctOptId = optIdByKey.get(`${qId}_${correctOptIdx}`);
        if (correctOptId) {
          keyRows.push({ question_id: qId, correct_option_id: correctOptId });
        }
      });

      if (keyRows.length > 0) {
        const { error: keyErr } = await supabase.from('question_keys').insert(keyRows);
        if (keyErr) throw new Error(keyErr.message);
      }

      onImported({ examId: targetExamId });
    } catch (err: any) {
      console.error('TXT import error:', err);
      setImportError(err.message || 'حدث خطأ أثناء رفع الأسئلة.');
    } finally {
      setImporting(false);
    }
  };

  const totalMarks = parsed?.questions.reduce((acc, q) => acc + q.marks, 0) ?? 0;
  const canImport =
    Boolean(parsed) &&
    parsed!.questions.length > 0 &&
    parsed!.errors.length === 0 &&
    !importing;

  return (
    <div
      className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-gray-200 dark:border-slate-700 w-full max-h-[90vh] flex flex-col overflow-hidden text-right"
      dir="rtl"
    >
      {/* Header */}
      <div className="p-4 sm:p-5 border-b border-gray-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/90 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <FileText size={20} />
          </div>
          <div>
            <h1 className="font-bold text-base sm:text-lg text-gray-800 dark:text-slate-100">
              {mode === 'create-exam'
                ? 'رفع امتحان كامل دفعة واحدة من ملف TXT'
                : 'استيراد أسئلة من ملف TXT'}
            </h1>
            <p className="text-xs text-gray-500 dark:text-slate-400">
              أسرع وأسهل من الإدخال اليدوي — مع معاينة فورية وفحص كامل للأخطاء قبل الحفظ
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-2 text-gray-400 hover:text-gray-700 dark:hover:text-slate-200 hover:bg-gray-200 dark:hover:bg-slate-700 rounded-xl transition cursor-pointer"
          >
            <X size={20} />
          </button>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
        {/* Template Download Banner */}
        <div className="bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900/60 rounded-xl p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="text-xs text-indigo-900 dark:text-indigo-200 leading-relaxed">
            <strong className="block text-sm mb-0.5">القالب الرسمي المعتمد (.txt)</strong>
            <span>
              حمّل ملف القالب الجاهز واكتب أسئلتك بنفس التنسيق (`Q:` ثم `A) B) C) D)` ثم `Answer:`).
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleLoadSample}
              className="px-3 py-2 bg-white dark:bg-slate-700 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-slate-600 rounded-lg text-xs font-bold hover:bg-indigo-100 dark:hover:bg-slate-600 transition cursor-pointer inline-flex items-center gap-1.5"
            >
              <Sparkles size={14} />
              <span>تجربة القالب</span>
            </button>
            <button
              type="button"
              onClick={downloadExamTemplate}
              className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition shadow-xs cursor-pointer inline-flex items-center gap-1.5"
            >
              <Download size={14} />
              <span>تحميل القالب (.txt)</span>
            </button>
          </div>
        </div>

        {/* Input Mode Tabs */}
        <div className="flex items-center gap-2 border-b border-gray-200 dark:border-slate-700 pb-2">
          <button
            type="button"
            onClick={() => setInputTab('file')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              inputTab === 'file'
                ? 'bg-blue-600 text-white'
                : 'bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-slate-300'
            }`}
          >
            رفع ملف .txt
          </button>
          <button
            type="button"
            onClick={() => setInputTab('paste')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              inputTab === 'paste'
                ? 'bg-blue-600 text-white'
                : 'bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-slate-300'
            }`}
          >
            أو لصق النص مباشرة
          </button>
        </div>

        {inputTab === 'file' ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`border-2 border-dashed rounded-2xl p-6 text-center transition ${
              isDragging
                ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/30'
                : 'border-gray-300 dark:border-slate-600 hover:border-blue-400 bg-gray-50/50 dark:bg-slate-900/30'
            }`}
          >
            <Upload size={28} className="mx-auto text-blue-500 mb-2" />
            <p className="text-sm font-bold text-gray-700 dark:text-slate-200 mb-1">
              {fileName ? `تم اختيار الملف: ${fileName}` : 'اسحب ملف الامتحان (.txt) وأفلته هنا'}
            </p>
            <p className="text-xs text-gray-400 dark:text-slate-400 mb-3">
              أو اضغط لاختيار ملف من جهازك (يدعم اللغة العربية والإنجليزية بترميز UTF-8)
            </p>
            <label className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold cursor-pointer transition shadow-xs">
              <Upload size={14} />
              <span>اختيار ملف TXT</span>
              <input
                type="file"
                accept=".txt,text/plain"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileRead(f);
                }}
              />
            </label>
          </div>
        ) : (
          <div>
            <label htmlFor="txt-paste-area" className="block text-xs font-bold text-gray-700 dark:text-slate-300 mb-1.5">
              الصق محتوى الامتحان هنا بنفس صيغة القالب:
            </label>
            <textarea
              id="txt-paste-area"
              rows={8}
              dir="auto"
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={EXAM_TXT_TEMPLATE}
              className="w-full p-3 border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-900/60 text-gray-800 dark:text-slate-100 rounded-xl font-mono text-xs focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>
        )}

        {/* Exam Metadata Form when creating a full exam */}
        {mode === 'create-exam' && parsed && parsed.questions.length > 0 && (
          <div className="bg-slate-50 dark:bg-slate-900/50 border border-gray-200 dark:border-slate-700 rounded-xl p-4 space-y-3">
            <h3 className="text-xs font-bold text-gray-700 dark:text-slate-200">
              بيانات الامتحان (تم قراءتها تلقائياً ويمكنك تعديلها):
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="import-exam-title" className="block text-xs font-semibold text-gray-600 dark:text-slate-300 mb-1">
                  اسم الامتحان <span className="text-red-500">*</span>
                </label>
                <input
                  id="import-exam-title"
                  type="text"
                  value={examTitle}
                  onChange={(e) => setExamTitle(e.target.value)}
                  placeholder="مثال: Hematology Quiz 5"
                  className="w-full px-3 py-2 border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-700/60 text-gray-800 dark:text-slate-100 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label htmlFor="import-exam-duration" className="block text-xs font-semibold text-gray-600 dark:text-slate-300 mb-1">
                  المدة (دقيقة) <span className="text-red-500">*</span>
                </label>
                <input
                  id="import-exam-duration"
                  type="number"
                  min={1}
                  value={examDuration || ''}
                  onChange={(e) => {
                    const n = parseInt(e.target.value, 10);
                    setExamDuration(Number.isNaN(n) ? 0 : n);
                  }}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-700/60 text-gray-800 dark:text-slate-100 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div>
              <label htmlFor="import-exam-instructions" className="block text-xs font-semibold text-gray-600 dark:text-slate-300 mb-1">
                التعليمات (اختياري)
              </label>
              <input
                id="import-exam-instructions"
                type="text"
                value={examInstructions}
                onChange={(e) => setExamInstructions(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-700/60 text-gray-800 dark:text-slate-100 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="flex items-center gap-4 flex-wrap pt-1 text-xs">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showResults}
                  onChange={(e) => setShowResults(e.target.checked)}
                  className="accent-blue-600"
                />
                <span>إظهار الدرجة</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showAnswers}
                  onChange={(e) => setShowAnswers(e.target.checked)}
                  className="accent-purple-600"
                />
                <span>إتاحة المراجعة</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showLeaderboard}
                  onChange={(e) => setShowLeaderboard(e.target.checked)}
                  className="accent-amber-600"
                />
                <span>إظهار ترتيب الطالب</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer font-bold text-emerald-700 dark:text-emerald-300">
                <input
                  type="checkbox"
                  checked={skipRegistration}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setSkipRegistration(checked);
                    if (checked) {
                      setShowResults(true);
                      setShowAnswers(true);
                      setShowLeaderboard(true);
                    }
                  }}
                  className="accent-emerald-600"
                />
                <span>🚀 بدون تسجيل دخول (دخول مباشر)</span>
              </label>
            </div>
          </div>
        )}

        {/* Append vs Replace option when adding to an existing exam */}
        {mode === 'add-questions' && existingCount > 0 && parsed && parsed.questions.length > 0 && (
          <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-xl p-3 flex items-center justify-between flex-wrap gap-3 text-xs">
            <span className="font-semibold text-amber-900 dark:text-amber-200">
              يوجد حالياً {existingCount} سؤال في هذا الامتحان:
            </span>
            <div className="flex items-center gap-4">
              <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                <input
                  type="radio"
                  name="importStrategy"
                  checked={!replaceExisting}
                  onChange={() => setReplaceExisting(false)}
                  className="accent-blue-600"
                />
                <span>إضافة بعد الأسئلة الحالية</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-red-700 dark:text-red-300">
                <input
                  type="radio"
                  name="importStrategy"
                  checked={replaceExisting}
                  onChange={() => setReplaceExisting(true)}
                  className="accent-red-600"
                />
                <span>حذف القديمة واستبدالها</span>
              </label>
            </div>
          </div>
        )}

        {/* Validation Errors & Warnings */}
        {importError && (
          <div className="p-3.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-xl text-xs font-semibold flex items-start gap-2">
            <AlertCircle size={16} className="shrink-0 mt-0.5" />
            <span>{importError}</span>
          </div>
        )}

        {parsed && parsed.errors.length > 0 && (
          <div className="p-4 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl text-xs space-y-1.5">
            <div className="font-bold text-red-800 dark:text-red-300 flex items-center gap-1.5">
              <AlertCircle size={15} />
              <span>أخطاء في تنسيق الملف ({parsed.errors.length}):</span>
            </div>
            <ul className="list-disc list-inside text-red-700 dark:text-red-300 space-y-1">
              {parsed.errors.map((err, i) => (
                <li key={i}>{err}</li>
              ))}
            </ul>
          </div>
        )}

        {parsed && parsed.warnings.length > 0 && (
          <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl text-xs text-amber-800 dark:text-amber-300 space-y-1">
            {parsed.warnings.map((w, i) => (
              <p key={i} className="flex items-center gap-1.5">
                <AlertTriangle size={13} />
                <span>{w}</span>
              </p>
            ))}
          </div>
        )}

        {/* Parsed Preview */}
        {parsed && parsed.questions.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-gray-700 dark:text-slate-200">
              <span>
                معاينة الأسئلة الجاهزة للاستيراد ({parsed.questions.length} سؤال — إجمالي {totalMarks} درجة):
              </span>
            </div>
            <div className="max-h-72 overflow-y-auto space-y-3 border border-gray-200 dark:border-slate-700 rounded-xl p-3 bg-gray-50/70 dark:bg-slate-900/40">
              {parsed.questions.map((q, idx) => (
                <div
                  key={idx}
                  className="bg-white dark:bg-slate-800 p-3.5 rounded-xl border border-gray-200 dark:border-slate-700 text-xs space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-bold text-gray-800 dark:text-slate-100 whitespace-pre-line" dir="auto">
                      {idx + 1}. {q.text}
                    </p>
                    <span className="shrink-0 px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold">
                      {q.marks} درجة
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {q.options.map((opt, oIdx) => (
                      <div
                        key={oIdx}
                        dir="auto"
                        className={`px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 ${
                          opt.isCorrect
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-400 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200 font-bold'
                            : 'bg-gray-50 dark:bg-slate-700/40 border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-300'
                        }`}
                      >
                        {opt.isCorrect && <CheckCircle2 size={13} className="shrink-0 text-emerald-600" />}
                        <span className="truncate">{opt.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="p-4 border-t border-gray-100 dark:border-slate-700 bg-white dark:bg-slate-800 flex items-center justify-between gap-3">
        <span className="text-xs text-gray-400 dark:text-slate-400">
          {parsed?.questions.length
            ? `جاهز لرفع ${parsed.questions.length} سؤال دفعة واحدة`
            : 'اختر ملف .txt أو الصق النص للمعاينة'}
        </span>
        <div className="flex items-center gap-2">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-gray-300 dark:border-slate-600 text-gray-600 dark:text-slate-300 text-xs font-bold hover:bg-gray-100 dark:hover:bg-slate-700 transition cursor-pointer"
            >
              إلغاء
            </button>
          )}
          <button
            type="button"
            disabled={!canImport}
            onClick={handleImport}
            className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition shadow-sm disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            {importing
              ? 'جاري رفع الامتحان...'
              : mode === 'create-exam'
              ? 'إنشاء الامتحان ورفع جميع الأسئلة الآن'
              : `إضافة ${parsed?.questions.length ?? 0} سؤال إلى الامتحان`}
          </button>
        </div>
      </div>
    </div>
  );
}
