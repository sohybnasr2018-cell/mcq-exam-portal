import { useEffect, useId, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { Save, ArrowLeft, FileUp, Download } from 'lucide-react';
import QuestionBuilder from './QuestionBuilder';
import TxtExamImporter from './TxtExamImporter';
import { ModalDialog } from '../ModalDialog';
import { downloadExamTemplate } from '../../utils/examTxtParser';

export default function ExamEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isNew = id === 'new';

  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [duration, setDuration] = useState(60);
  const [showResults, setShowResults] = useState(false);
  const [showAnswers, setShowAnswers] = useState(false);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [skipRegistration, setSkipRegistration] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showTxtModal, setShowTxtModal] = useState(false);

  const txtModalTitleId = useId();

  useEffect(() => {
    if (!isNew) {
      loadExam();
    }
  }, [id]);

  const loadExam = async () => {
    const { data } = await supabase.from('exams').select('*').eq('id', id).single();
    if (data) {
      setTitle(data.title);
      setInstructions(data.instructions || '');
      setDuration(data.duration_minutes);
      setShowResults(Boolean(data.show_results));
      setShowAnswers(Boolean(data.show_answers));
      setShowLeaderboard(Boolean(data.show_leaderboard));
      setSkipRegistration(Boolean(data.skip_registration));
    }
  };

  const handleSkipRegistrationChange = (checked: boolean) => {
    setSkipRegistration(checked);
    if (checked) {
      setShowResults(true);
      setShowAnswers(true);
      setShowLeaderboard(true);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!duration || duration < 1) {
      alert('مدة الامتحان يجب أن تكون دقيقة واحدة على الأقل.');
      return;
    }

    setSaving(true);
    const examData = {
      title: title.trim(),
      instructions: instructions.trim(),
      duration_minutes: duration,
      show_results: showResults,
      show_answers: showAnswers,
      show_leaderboard: showLeaderboard,
      skip_registration: skipRegistration,
    };
    const fallbackExamData = {
      title: examData.title,
      instructions: examData.instructions,
      duration_minutes: examData.duration_minutes,
      show_results: examData.show_results,
      show_answers: examData.show_answers,
    };

    const isMissingColumnError = (err: any) =>
      Boolean(
        err?.message?.includes('skip_registration') ||
          err?.message?.includes('show_leaderboard')
      );

    if (isNew) {
      let { data, error } = await supabase.from('exams').insert([examData]).select().single();
      if (error && isMissingColumnError(error)) {
        if (skipRegistration) {
          alert('لتفعيل خيار "امتحان بدون تسجيل دخول"، يرجى تشغيل كود SQL الجديد في Supabase أولاً.');
        }
        const retry = await supabase.from('exams').insert([fallbackExamData]).select().single();
        data = retry.data;
        error = retry.error;
      }
      if (error) {
        console.error('Insert error:', error);
        alert('حدث خطأ أثناء حفظ الامتحان: ' + error.message);
      } else if (data) {
        navigate(`/admin/exams/${data.id}`);
      }
    } else {
      let { error } = await supabase.from('exams').update(examData).eq('id', id);
      if (error && isMissingColumnError(error)) {
        if (skipRegistration) {
          alert('لتفعيل خيار "امتحان بدون تسجيل دخول"، يرجى تشغيل كود SQL الجديد في Supabase أولاً.');
        }
        const retry = await supabase.from('exams').update(fallbackExamData).eq('id', id);
        error = retry.error;
      }
      if (error) {
        console.error('Update error:', error);
        alert('حدث خطأ أثناء تحديث الامتحان: ' + error.message);
      }
    }

    setSaving(false);
  };

  return (
    <div className="p-4 sm:p-8 max-w-4xl mx-auto">
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <div className="flex items-center space-x-4">
          <button
            type="button"
            onClick={() => navigate('/admin')}
            className="text-gray-500 dark:text-slate-400 hover:text-gray-800 dark:hover:text-slate-100 p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            <ArrowLeft size={24} />
          </button>
          <h2 className="text-2xl font-bold text-gray-800 dark:text-slate-100">
            {isNew ? 'Create New Exam' : 'Edit Exam'}
          </h2>
        </div>
      </div>

      {/* Fast Bulk TXT Upload Banner on New Exam Creation */}
      {isNew && (
        <div
          className="mb-6 bg-gradient-to-l from-indigo-50 to-blue-50 dark:from-indigo-950/50 dark:to-blue-950/40 border border-indigo-200 dark:border-indigo-900/60 rounded-2xl p-5 flex items-center justify-between gap-4 flex-wrap shadow-xs"
          dir="rtl"
        >
          <div>
            <h3 className="font-bold text-base text-indigo-950 dark:text-indigo-200">
              ⚡ الخيار الأسرع: رفع الامتحان كاملاً دفعة واحدة كملف TXT
            </h3>
            <p className="text-xs text-indigo-800/80 dark:text-indigo-300/80 mt-1">
              بدلاً من كتابة كل سؤال يدوياً، ارفع ملف TXT مطابق للقالب وسيتم إنشاء الامتحان وجميع الأسئلة والإجابات في خطوة واحدة!
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={downloadExamTemplate}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-slate-600 rounded-xl text-xs font-bold hover:bg-indigo-100 dark:hover:bg-slate-700 transition cursor-pointer"
            >
              <Download size={14} />
              <span>تحميل القالب (.txt)</span>
            </button>
            <button
              type="button"
              onClick={() => setShowTxtModal(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition shadow-sm cursor-pointer"
            >
              <FileUp size={16} />
              <span>رفع ملف الامتحان (.txt)</span>
            </button>
          </div>
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="bg-white dark:bg-slate-800 p-6 rounded-2xl shadow-sm border border-gray-100 dark:border-slate-700 space-y-6 transition-colors duration-200"
      >
        <div>
          <label className="block text-sm font-semibold text-gray-700 dark:text-slate-300 mb-1">
            Exam Title
          </label>
          <input
            required
            type="text"
            className="w-full px-4 py-2.5 border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-700/60 text-gray-800 dark:text-slate-100 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div>
          <label className="block text-sm font-semibold text-gray-700 dark:text-slate-300 mb-1">
            Instructions (Optional)
          </label>
          <textarea
            className="w-full px-4 py-2.5 border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-700/60 text-gray-800 dark:text-slate-100 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition h-24"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </div>

        <div>
          <label className="block text-sm font-semibold text-gray-700 dark:text-slate-300 mb-1">
            Duration (minutes)
          </label>
          <input
            required
            type="number"
            min="1"
            className="w-full md:w-1/3 px-4 py-2.5 border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-700/60 text-gray-800 dark:text-slate-100 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition"
            value={duration || ''}
            onChange={(e) => {
              const parsed = parseInt(e.target.value, 10);
              setDuration(Number.isNaN(parsed) ? 0 : parsed);
            }}
          />
        </div>

        <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-xl p-4">
          <label className="flex items-center space-x-3 cursor-pointer">
            <input
              type="checkbox"
              className="w-5 h-5 text-emerald-600 rounded border-gray-300 dark:border-slate-600 focus:ring-emerald-500 cursor-pointer"
              checked={skipRegistration}
              onChange={(e) => handleSkipRegistrationChange(e.target.checked)}
            />
            <span className="text-sm font-semibold text-emerald-950 dark:text-emerald-200">
              🚀 امتحان مفتوح بدون تسجيل دخول (دخول الطالب على الأسئلة مباشرة)
            </span>
          </label>
          <p className="text-xs text-emerald-800 dark:text-emerald-300/80 mt-1 mr-8 ml-8 leading-relaxed">
            عند التفعيل، يدخل الطالب إلى الامتحان مباشرة دون إدخال اسم أو كود أو رقم واتساب، وتُفعّل تلقائياً إظهار النتيجة ومراجعة الإجابات والترتيب الفعلي فور التسليم.
          </p>
        </div>

        <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/50 rounded-xl p-4">
          <label className="flex items-center space-x-3 cursor-pointer">
            <input
              type="checkbox"
              className="w-5 h-5 text-blue-600 rounded border-gray-300 dark:border-slate-600 focus:ring-blue-500 cursor-pointer"
              checked={showResults}
              onChange={(e) => setShowResults(e.target.checked)}
            />
            <span className="text-sm font-semibold text-gray-800 dark:text-slate-200">
              إظهار النتيجة والدرجة للطالب فور تسليم الامتحان (Show score to student after submission)
            </span>
          </label>
          <p className="text-xs text-gray-500 dark:text-slate-400 mt-1 mr-8 ml-8 leading-relaxed">
            عند التفعيل، سيرى الطالب درجته النهائية والنسبة المئوية فور انتهاء الامتحان.
          </p>
        </div>

        <div className="bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-900/50 rounded-xl p-4">
          <label className="flex items-center space-x-3 cursor-pointer">
            <input
              type="checkbox"
              className="w-5 h-5 text-purple-600 rounded border-gray-300 dark:border-slate-600 focus:ring-purple-500 cursor-pointer"
              checked={showAnswers}
              onChange={(e) => setShowAnswers(e.target.checked)}
            />
            <span className="text-sm font-semibold text-purple-950 dark:text-purple-200">
              السماح للطالب بمراجعة أسئلة الامتحان كاملة وإجاباته وأخطائه (Show Full Exam & Review to Student)
            </span>
          </label>
          <p className="text-xs text-purple-700 dark:text-purple-300 mt-1 mr-8 ml-8 leading-relaxed">
            عند التفعيل، يظهر زر للطالب بعد تسليم الامتحان لمراجعة كل سؤال وإجابته النموذجية.
          </p>
        </div>

        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 rounded-xl p-4">
          <label className="flex items-center space-x-3 cursor-pointer">
            <input
              type="checkbox"
              className="w-5 h-5 text-amber-600 rounded border-gray-300 dark:border-slate-600 focus:ring-amber-500 cursor-pointer"
              checked={showLeaderboard}
              onChange={(e) => setShowLeaderboard(e.target.checked)}
            />
            <span className="text-sm font-semibold text-amber-950 dark:text-amber-200">
              إظهار ترتيب الطالب الفعلي بين الممتحنين بعد التسليم (Show Student&apos;s Own Rank)
            </span>
          </label>
          <p className="text-xs text-amber-800 dark:text-amber-300/80 mt-1 mr-8 ml-8 leading-relaxed">
            عند التفعيل، يرى كل طالب ترتيبه الفعلي فقط بين الممتحنين (حسب أعلى درجة ثم الأسبق تسليماً) ويتحدث تلقائياً دون إظهار أسماء أو درجات باقي الطلبة.
          </p>
        </div>

        {isNew && (
          <div className="bg-slate-50 dark:bg-slate-900/40 border border-slate-200 dark:border-slate-700 rounded-xl p-4 flex items-start gap-3">
            <div className="w-8 h-8 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 font-bold text-sm">
              1
            </div>
            <div>
              <h4 className="font-bold text-gray-800 dark:text-slate-200 text-sm">
                أو الإضافة اليدوية خطوة بخطوة:
              </h4>
              <p className="text-gray-600 dark:text-slate-400 text-xs mt-1 leading-relaxed">
                أدخل عنوان الامتحان والمدة واضغط على زر <strong>"حفظ الامتحان وبدء إضافة الأسئلة"</strong> بالأسفل لفتح منشئ الأسئلة.
              </p>
            </div>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="flex items-center space-x-2 bg-blue-600 text-white px-6 py-2.5 rounded-xl hover:bg-blue-700 transition disabled:opacity-50 font-semibold shadow-sm cursor-pointer"
          >
            <Save size={18} />
            <span>
              {saving
                ? 'جاري الحفظ...'
                : isNew
                ? 'حفظ الامتحان وبدء إضافة الأسئلة (Save & Add Questions)'
                : 'حفظ التعديلات (Save Changes)'}
            </span>
          </button>
        </div>
      </form>

      {!isNew && (
        <div className="mt-8 bg-white dark:bg-slate-800 p-6 rounded-2xl shadow-sm border border-gray-100 dark:border-slate-700 transition-colors duration-200">
          <div className="mb-6 pb-3 border-b border-gray-100 dark:border-slate-700">
            <h3 className="text-xl font-bold text-gray-800 dark:text-slate-100">
              أسئلة الامتحان (Exam Questions)
            </h3>
            <p className="text-xs text-gray-400 dark:text-slate-400 mt-1">
              أضف الأسئلة يدوياً أو ارفع ملف TXT لإضافتها دفعة واحدة
            </p>
          </div>
          <QuestionBuilder examId={id!} />
        </div>
      )}

      {/* Bulk Create Exam from TXT Modal */}
      <ModalDialog
        open={showTxtModal}
        onClose={() => setShowTxtModal(false)}
        titleId={txtModalTitleId}
        dir="rtl"
        lightDismiss
        maxWidthClass="max-w-3xl"
      >
        <TxtExamImporter
          mode="create-exam"
          onImported={(res) => {
            setShowTxtModal(false);
            if (res?.examId) {
              navigate(`/admin/exams/${res.examId}`);
            }
          }}
          onClose={() => setShowTxtModal(false)}
        />
      </ModalDialog>
    </div>
  );
}
