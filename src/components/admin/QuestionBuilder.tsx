import { useEffect, useId, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { Plus, Trash2, CheckCircle2, FileUp, Download } from 'lucide-react';
import { ModalDialog } from '../ModalDialog';
import TxtExamImporter from './TxtExamImporter';
import { downloadExamTemplate } from '../../utils/examTxtParser';

interface Option {
  id: string;
  text: string;
  order_num?: number;
  is_correct: boolean;
}

interface Question {
  id: string;
  text: string;
  marks: number;
  options: Option[];
}

export default function QuestionBuilder({ examId }: { examId: string }) {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loading, setLoading] = useState(true);
  const [showImportModal, setShowImportModal] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

  const importTitleId = useId();
  const deleteTitleId = useId();

  // Debounce timers so rapid typing never drops or races DB updates
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  useEffect(() => {
    loadQuestions();
    return () => {
      Object.values(timersRef.current).forEach(clearTimeout);
    };
  }, [examId]);

  const scheduleSave = (key: string, fn: () => Promise<void>, immediate = false) => {
    if (timersRef.current[key]) {
      clearTimeout(timersRef.current[key]);
      delete timersRef.current[key];
    }
    if (immediate) {
      fn();
      return;
    }
    timersRef.current[key] = setTimeout(() => {
      delete timersRef.current[key];
      fn();
    }, 400);
  };

  const loadQuestions = async () => {
    setLoading(true);
    try {
      const { data: qData, error: qError } = await supabase
        .from('questions')
        .select('*')
        .eq('exam_id', examId)
        .order('order_num');

      if (qError) {
        console.error('Error loading questions:', qError);
        return;
      }

      if (!qData || qData.length === 0) {
        setQuestions([]);
        return;
      }

      const qIds = qData.map((q) => q.id);

      const { data: oData, error: oError } = await supabase
        .from('options')
        .select('*')
        .in('question_id', qIds)
        .order('order_num');

      if (oError) console.error('Error loading options:', oError);

      const { data: kData, error: kError } = await supabase
        .from('question_keys')
        .select('*')
        .in('question_id', qIds);

      if (kError) console.error('Error loading question keys:', kError);

      const loadedQuestions = qData.map((q) => {
        const correctId = kData?.find((k) => k.question_id === q.id)?.correct_option_id;
        const qOptions =
          oData
            ?.filter((o) => o.question_id === q.id)
            .sort((a, b) => (a.order_num ?? 0) - (b.order_num ?? 0))
            .map((o) => ({
              id: o.id,
              text: o.text,
              order_num: o.order_num,
              is_correct: correctId === o.id,
            })) || [];
        return { id: q.id, text: q.text, marks: q.marks ?? 1, options: qOptions };
      });

      setQuestions(loadedQuestions);
    } catch (err) {
      console.error('Unexpected error loading questions:', err);
    } finally {
      setLoading(false);
    }
  };

  const addQuestion = async () => {
    const { data: newQ, error } = await supabase
      .from('questions')
      .insert({
        exam_id: examId,
        text: '',
        marks: 1,
        order_num: questions.length,
      })
      .select()
      .single();

    if (error) {
      console.error(error);
      alert('حدث خطأ أثناء إضافة السؤال: ' + error.message);
    } else if (newQ) {
      setQuestions((prev) => [
        ...prev,
        { id: newQ.id, text: newQ.text, marks: newQ.marks ?? 1, options: [] },
      ]);
    }
  };

  const confirmDeleteQuestion = async () => {
    if (!deleteTargetId) return;
    await supabase.from('questions').delete().eq('id', deleteTargetId);
    setQuestions((prev) => prev.filter((q) => q.id !== deleteTargetId));
    setDeleteTargetId(null);
  };

  const addOption = async (qId: string) => {
    const qIndex = questions.findIndex((q) => q.id === qId);
    if (qIndex === -1) return;

    const { data: newOpt, error } = await supabase
      .from('options')
      .insert({
        question_id: qId,
        text: '',
        order_num: questions[qIndex].options.length,
      })
      .select()
      .single();

    if (error) {
      console.error(error);
      alert('حدث خطأ أثناء إضافة الخيار: ' + error.message);
    } else if (newOpt) {
      setQuestions((prev) =>
        prev.map((q) =>
          q.id === qId
            ? {
                ...q,
                options: [...q.options, { id: newOpt.id, text: newOpt.text, is_correct: false }],
              }
            : q
        )
      );
    }
  };

  const handleQuestionTextChange = (qId: string, text: string, immediate = false) => {
    setQuestions((prev) => prev.map((q) => (q.id === qId ? { ...q, text } : q)));
    scheduleSave(
      `q_text_${qId}`,
      async () => {
        await supabase.from('questions').update({ text }).eq('id', qId);
      },
      immediate
    );
  };

  const handleQuestionMarksChange = (qId: string, rawVal: string, immediate = false) => {
    const parsed = parseFloat(rawVal);
    const marks = !Number.isNaN(parsed) && parsed > 0 ? parsed : 1;
    setQuestions((prev) => prev.map((q) => (q.id === qId ? { ...q, marks } : q)));
    scheduleSave(
      `q_marks_${qId}`,
      async () => {
        await supabase.from('questions').update({ marks }).eq('id', qId);
      },
      immediate
    );
  };

  const handleOptionTextChange = (oId: string, text: string, immediate = false) => {
    setQuestions((prev) =>
      prev.map((q) => ({
        ...q,
        options: q.options.map((o) => (o.id === oId ? { ...o, text } : o)),
      }))
    );
    scheduleSave(
      `opt_text_${oId}`,
      async () => {
        await supabase.from('options').update({ text }).eq('id', oId);
      },
      immediate
    );
  };

  const setCorrectOption = async (qId: string, oId: string) => {
    const { error } = await supabase.from('question_keys').upsert({
      question_id: qId,
      correct_option_id: oId,
    });

    if (error) {
      console.error(error);
      alert('حدث خطأ أثناء تعيين الإجابة الصحيحة: ' + error.message);
    } else {
      setQuestions((prev) =>
        prev.map((q) =>
          q.id === qId
            ? { ...q, options: q.options.map((o) => ({ ...o, is_correct: o.id === oId })) }
            : q
        )
      );
    }
  };

  const deleteOption = async (qId: string, oId: string) => {
    await supabase.from('options').delete().eq('id', oId);
    setQuestions((prev) =>
      prev.map((q) =>
        q.id === qId ? { ...q, options: q.options.filter((o) => o.id !== oId) } : q
      )
    );
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-8 text-gray-500 dark:text-slate-400 space-x-2">
        <div className="animate-spin rounded-full h-5 w-5 border-2 border-blue-600 border-t-transparent"></div>
        <span className="text-sm">جاري تحميل الأسئلة... (Loading questions...)</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Bulk TXT Upload Toolbar */}
      <div
        className="flex items-center justify-between gap-3 flex-wrap bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/50 rounded-xl p-4"
        dir="rtl"
      >
        <div className="text-xs text-blue-900 dark:text-blue-200">
          <strong className="block text-sm">الإضافة السريعة من ملف TXT ({questions.length} سؤال حالياً)</strong>
          <span>بدلاً من الكتابة يدوياً، يمكنك رفع ملف نصي يحتوي على كل الأسئلة والإجابات دفعة واحدة.</span>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={downloadExamTemplate}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-slate-600 rounded-xl text-xs font-bold hover:bg-blue-100 dark:hover:bg-slate-600 transition cursor-pointer"
          >
            <Download size={14} />
            <span>تحميل القالب (.txt)</span>
          </button>
          <button
            type="button"
            onClick={() => setShowImportModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
          >
            <FileUp size={15} />
            <span>رفع الأسئلة من ملف TXT</span>
          </button>
        </div>
      </div>

      {questions.map((q, index) => (
        <div
          key={q.id}
          className="border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 p-5 rounded-2xl relative group transition-colors"
        >
          <div className="flex justify-between items-center mb-4 gap-3 flex-wrap">
            <h4 className="font-bold text-gray-700 dark:text-slate-200">Question {index + 1}</h4>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-slate-400 font-semibold">
                <span>Marks:</span>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  value={q.marks}
                  onChange={(e) => handleQuestionMarksChange(q.id, e.target.value)}
                  onBlur={(e) => handleQuestionMarksChange(q.id, e.target.value, true)}
                  className="w-16 px-2 py-1 border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-gray-800 dark:text-slate-100 rounded-lg text-xs text-center outline-none focus:ring-2 focus:ring-blue-500"
                />
              </label>
              <button
                type="button"
                onClick={() => setDeleteTargetId(q.id)}
                className="text-red-500 hover:text-red-700 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                title="Delete Question"
              >
                <Trash2 size={18} />
              </button>
            </div>
          </div>

          <textarea
            value={q.text}
            onChange={(e) => handleQuestionTextChange(q.id, e.target.value)}
            onBlur={(e) => handleQuestionTextChange(q.id, e.target.value, true)}
            placeholder="Type your question here..."
            className="w-full p-3 border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-700/60 rounded-xl mb-4 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-gray-800 dark:text-slate-100 transition"
            rows={2}
          />

          <div className="space-y-2.5 pl-2 sm:pl-4">
            {q.options.map((opt, optIndex) => (
              <div key={opt.id} className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => setCorrectOption(q.id, opt.id)}
                  className={`p-1.5 rounded-full transition cursor-pointer shrink-0 ${
                    opt.is_correct
                      ? 'text-green-600 dark:text-green-400 bg-green-100 dark:bg-green-950/60 ring-2 ring-green-500'
                      : 'text-gray-400 dark:text-slate-400 bg-gray-100 dark:bg-slate-700 hover:bg-gray-200 dark:hover:bg-slate-600'
                  }`}
                  title={opt.is_correct ? 'Correct answer' : 'Click to mark as correct answer'}
                >
                  <CheckCircle2 size={18} />
                </button>
                <input
                  type="text"
                  value={opt.text}
                  onChange={(e) => handleOptionTextChange(opt.id, e.target.value)}
                  onBlur={(e) => handleOptionTextChange(opt.id, e.target.value, true)}
                  placeholder={`Option ${optIndex + 1}...`}
                  className="flex-1 p-2.5 border border-gray-200 dark:border-slate-600 bg-white dark:bg-slate-700/60 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-gray-800 dark:text-slate-100 transition"
                />
                <button
                  type="button"
                  onClick={() => deleteOption(q.id, opt.id)}
                  className="text-red-400 hover:text-red-600 p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 transition cursor-pointer shrink-0"
                  title="Delete option"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => addOption(q.id)}
              className="text-blue-600 dark:text-blue-400 text-sm font-semibold flex items-center mt-3 hover:underline cursor-pointer"
            >
              <Plus size={16} className="mr-1" /> Add Option
            </button>
          </div>
        </div>
      ))}

      <button
        type="button"
        onClick={addQuestion}
        className="w-full py-3.5 border-2 border-dashed border-gray-300 dark:border-slate-700 text-gray-600 dark:text-slate-300 rounded-2xl hover:bg-gray-50 dark:hover:bg-slate-800/80 flex items-center justify-center font-semibold transition cursor-pointer"
      >
        <Plus size={20} className="mr-2" /> Add New Question
      </button>

      {/* Bulk Import Modal */}
      <ModalDialog
        open={showImportModal}
        onClose={() => setShowImportModal(false)}
        titleId={importTitleId}
        dir="rtl"
        lightDismiss
        maxWidthClass="max-w-3xl"
      >
        <TxtExamImporter
          mode="add-questions"
          examId={examId}
          existingCount={questions.length}
          onImported={() => {
            setShowImportModal(false);
            loadQuestions();
          }}
          onClose={() => setShowImportModal(false)}
        />
      </ModalDialog>

      {/* Delete Question Confirmation */}
      <ModalDialog
        open={Boolean(deleteTargetId)}
        onClose={() => setDeleteTargetId(null)}
        titleId={deleteTitleId}
        dir="rtl"
        maxWidthClass="max-w-sm"
      >
        <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-gray-200 dark:border-slate-700 p-6 text-right">
          <h1 id={deleteTitleId} className="text-base font-bold text-gray-900 dark:text-slate-100 mb-2">
            حذف السؤال؟
          </h1>
          <p className="text-xs text-gray-500 dark:text-slate-400 mb-5">
            سيتم حذف هذا السؤال وجميع اختياراته نهائياً.
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => setDeleteTargetId(null)}
              className="px-4 py-2 rounded-xl border border-gray-300 dark:border-slate-600 text-xs font-bold text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700 transition cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={confirmDeleteQuestion}
              className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition cursor-pointer"
            >
              حذف نهائي
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
