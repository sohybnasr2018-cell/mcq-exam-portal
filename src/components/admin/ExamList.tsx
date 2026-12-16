import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import {
  Plus,
  Edit2,
  Trash2,
  Eye,
  Users,
  Clock,
  Trophy,
  Copy,
  Check,
  ArrowUpRight,
} from 'lucide-react';
import { format } from 'date-fns';
import { ModalDialog } from '../ModalDialog';

type TopStudent = {
  id: string;
  fullName: string;
  studentType: 'ahleya' | 'hokomy';
  score: number;
  maxScore: number;
  submittedAt: string | null;
};

type ExamStats = {
  submitted: number;
  in_progress: number;
  full_score: number;
  topStudents: TopStudent[];
};

type Exam = {
  id: string;
  title: string;
  duration_minutes: number;
  is_published: boolean;
  skip_registration?: boolean;
  created_at: string;
  stats?: ExamStats;
};

export default function ExamList() {
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deleteTargetExam, setDeleteTargetExam] = useState<Exam | null>(null);

  const deleteDialogTitleId = useId();

  useEffect(() => {
    fetchExams();
  }, []);

  const fetchExams = async () => {
    const { data: examData } = await supabase
      .from('exams')
      .select('*')
      .order('created_at', { ascending: false });

    if (!examData) {
      setLoading(false);
      return;
    }

    const examIds = examData.map((e) => e.id);
    let attemptsData: any[] = [];

    if (examIds.length > 0) {
      const { data, error } = await supabase
        .from('attempts')
        .select('*, students (*)')
        .in('exam_id', examIds);
      if (error) {
        console.error('Error loading attempts with students:', error);
        const { data: fallbackData } = await supabase
          .from('attempts')
          .select('*')
          .in('exam_id', examIds);
        attemptsData = fallbackData || [];
      } else {
        attemptsData = data || [];
      }
    }

    const examsWithStats = examData.map((exam) => {
      const examAttempts = attemptsData.filter((a) => a.exam_id === exam.id);
      const finalized = examAttempts.filter(
        (a) => a.status === 'submitted' || a.status === 'expired'
      );
      const submitted = finalized.length;
      const in_progress = examAttempts.filter((a) => a.status === 'in_progress').length;
      const full_score = finalized.filter(
        (a) => a.score !== null && a.max_score !== null && a.max_score > 0 && a.score === a.max_score
      ).length;

      // Sort by highest score DESC, tie-break by earliest submitted_at ASC
      const topStudents: TopStudent[] = finalized
        .filter((a) => a.score !== null && a.score !== undefined)
        .sort((a, b) => {
          const scoreDiff = (b.score ?? 0) - (a.score ?? 0);
          if (scoreDiff !== 0) return scoreDiff;
          const subA = a.submitted_at ? new Date(a.submitted_at).getTime() : Number.MAX_SAFE_INTEGER;
          const subB = b.submitted_at ? new Date(b.submitted_at).getTime() : Number.MAX_SAFE_INTEGER;
          if (subA !== subB) return subA - subB;
          const startA = a.started_at ? new Date(a.started_at).getTime() : Number.MAX_SAFE_INTEGER;
          const startB = b.started_at ? new Date(b.started_at).getTime() : Number.MAX_SAFE_INTEGER;
          return startA - startB;
        })
        .slice(0, 3)
        .map((a) => ({
          id: a.id,
          fullName: a.students?.full_name || 'طالب',
          studentType: a.students?.student_type === 'hokomy' ? 'hokomy' : 'ahleya',
          score: a.score,
          maxScore: a.max_score ?? 0,
          submittedAt: a.submitted_at,
        }));

      return { ...exam, stats: { submitted, in_progress, full_score, topStudents } };
    });

    setExams(examsWithStats);
    setLoading(false);
  };

  const confirmDeleteExam = async () => {
    if (!deleteTargetExam) return;
    await supabase.from('exams').delete().eq('id', deleteTargetExam.id);
    setDeleteTargetExam(null);
    fetchExams();
  };

  const togglePublish = async (id: string, currentStatus: boolean) => {
    await supabase.from('exams').update({ is_published: !currentStatus }).eq('id', id);
    fetchExams();
  };

  const copyExamLink = async (examId: string) => {
    const url = `${window.location.origin}/exam/${examId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(examId);
      setTimeout(() => setCopiedId((prev) => (prev === examId ? null : prev)), 2000);
    } catch (_) {}
  };

  if (loading) return <div className="p-8 text-gray-500 dark:text-slate-400">Loading exams...</div>;

  return (
    <div className="p-4 sm:p-8">
      <div className="flex justify-between items-center mb-8 flex-wrap gap-3">
        <h2 className="text-2xl font-bold text-gray-800 dark:text-slate-100">Manage Exams</h2>
        <Link
          to="/admin/exams/new"
          className="flex items-center space-x-2 bg-blue-600 text-white px-4 py-2.5 rounded-xl hover:bg-blue-700 transition shadow-sm font-semibold text-sm"
        >
          <Plus size={20} />
          <span>Create New Exam</span>
        </Link>
      </div>

      <div className="space-y-4">
        {exams.length === 0 ? (
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-gray-100 dark:border-slate-700 p-8 text-center text-gray-500 dark:text-slate-400">
            No exams found.
          </div>
        ) : (
          exams.map((exam) => (
            <div
              key={exam.id}
              className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-gray-100 dark:border-slate-700 p-5 hover:shadow-md transition"
            >
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-3 flex-wrap mb-1">
                    <h3 className="text-lg font-bold text-gray-800 dark:text-slate-100 truncate">
                      {exam.title}
                    </h3>
                    <button
                      type="button"
                      onClick={() => togglePublish(exam.id, exam.is_published)}
                      className={`px-3 py-0.5 rounded-full text-xs font-semibold shrink-0 cursor-pointer ${
                        exam.is_published
                          ? 'bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-300'
                          : 'bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-slate-300'
                      }`}
                    >
                      {exam.is_published ? 'Published' : 'Draft'}
                    </button>
                    {exam.skip_registration && (
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 shrink-0">
                        🚀 بدون تسجيل
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-gray-400 dark:text-slate-400">
                    {exam.duration_minutes} min &nbsp;·&nbsp; Created{' '}
                    {format(new Date(exam.created_at), 'MMM d, yyyy')}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => copyExamLink(exam.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 rounded-xl transition cursor-pointer"
                    title="Copy student exam link"
                  >
                    {copiedId === exam.id ? <Check size={14} /> : <Copy size={14} />}
                    <span>{copiedId === exam.id ? 'تم النسخ' : 'نسخ الرابط'}</span>
                  </button>
                  <Link
                    to={`/admin/exams/${exam.id}`}
                    className="p-2 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-slate-700 rounded-xl transition"
                    title="Edit"
                  >
                    <Edit2 size={18} />
                  </Link>
                  <a
                    href={`/exam/${exam.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="p-2 text-green-600 dark:text-green-400 hover:bg-green-50 dark:hover:bg-slate-700 rounded-xl transition"
                    title="Student Link"
                  >
                    <Eye size={18} />
                  </a>
                  <button
                    type="button"
                    onClick={() => setDeleteTargetExam(exam)}
                    className="p-2 text-red-500 hover:bg-red-50 dark:hover:bg-slate-700 rounded-xl transition cursor-pointer"
                    title="Delete"
                  >
                    <Trash2 size={18} />
                  </button>
                </div>
              </div>

              {/* Stats row */}
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="flex items-center gap-3 bg-green-50 dark:bg-green-950/40 border border-green-100 dark:border-green-900/50 rounded-xl px-4 py-3">
                  <div className="w-9 h-9 bg-green-100 dark:bg-green-900/60 rounded-full flex items-center justify-center shrink-0">
                    <Users size={16} className="text-green-600 dark:text-green-300" />
                  </div>
                  <div>
                    <p className="text-2xl font-extrabold text-green-700 dark:text-green-300 leading-none">
                      {exam.stats?.submitted ?? 0}
                    </p>
                    <p className="text-xs text-green-600 dark:text-green-400 mt-0.5 font-medium">
                      سلّموا الامتحان
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3 bg-blue-50 dark:bg-blue-950/40 border border-blue-100 dark:border-blue-900/50 rounded-xl px-4 py-3">
                  <div className="w-9 h-9 bg-blue-100 dark:bg-blue-900/60 rounded-full flex items-center justify-center shrink-0">
                    <Clock size={16} className="text-blue-600 dark:text-blue-300" />
                  </div>
                  <div>
                    <p className="text-2xl font-extrabold text-blue-700 dark:text-blue-300 leading-none">
                      {exam.stats?.in_progress ?? 0}
                    </p>
                    <p className="text-xs text-blue-600 dark:text-blue-400 mt-0.5 font-medium">
                      يمتحنون الآن
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3 bg-yellow-50 dark:bg-amber-950/40 border border-yellow-100 dark:border-amber-900/50 rounded-xl px-4 py-3">
                  <div className="w-9 h-9 bg-yellow-100 dark:bg-amber-900/60 rounded-full flex items-center justify-center shrink-0">
                    <Trophy size={16} className="text-yellow-600 dark:text-amber-300" />
                  </div>
                  <div>
                    <p className="text-2xl font-extrabold text-yellow-700 dark:text-amber-300 leading-none">
                      {exam.stats?.full_score ?? 0}
                    </p>
                    <p className="text-xs text-yellow-600 dark:text-amber-400 mt-0.5 font-medium">
                      حصلوا على الدرجة الكاملة
                    </p>
                  </div>
                </div>
              </div>

              {/* Per-Exam Top Performers Box */}
              <div
                className="mt-4 bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-900/40 rounded-xl p-3.5"
                dir="rtl"
              >
                <div className="flex items-center justify-between gap-2 mb-2.5 flex-wrap">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900 dark:text-amber-300">
                    <Trophy size={14} className="text-amber-600 dark:text-amber-400" />
                    <span>أوائل الامتحان (الأعلى درجة ثم الأسبق تسليماً):</span>
                  </div>
                  <Link
                    to={`/admin/results?exam=${exam.id}&tab=leaderboard`}
                    className="inline-flex items-center gap-1 text-xs font-bold text-amber-700 dark:text-amber-300 hover:underline"
                  >
                    <span>عرض كل الأوائل</span>
                    <ArrowUpRight size={13} />
                  </Link>
                </div>

                {exam.stats?.topStudents && exam.stats.topStudents.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    {exam.stats.topStudents.map((st, idx) => {
                      const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : '🥉';
                      return (
                        <div
                          key={st.id}
                          className="flex items-center justify-between gap-2 bg-white dark:bg-slate-800/90 border border-amber-100 dark:border-slate-700 rounded-lg px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-base leading-none shrink-0">{medal}</span>
                            <div className="min-w-0">
                              <p className="font-bold text-gray-800 dark:text-slate-100 truncate">
                                {st.fullName}
                              </p>
                              <p className="text-[10px] text-gray-400 dark:text-slate-400 font-mono" dir="ltr">
                                {st.studentType === 'hokomy' ? 'حكومي' : 'أهلية'} •{' '}
                                {st.submittedAt ? format(new Date(st.submittedAt), 'HH:mm:ss') : '-'}
                              </p>
                            </div>
                          </div>
                          <span
                            className="font-extrabold text-blue-700 dark:text-blue-300 font-mono shrink-0"
                            dir="ltr"
                          >
                            {st.score}/{st.maxScore}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-gray-500 dark:text-slate-400">
                    لم يتم تسليم أي محاولات لهذا الامتحان بعد.
                  </p>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Delete Exam Confirmation Modal */}
      <ModalDialog
        open={Boolean(deleteTargetExam)}
        onClose={() => setDeleteTargetExam(null)}
        titleId={deleteDialogTitleId}
        dir="rtl"
        maxWidthClass="max-w-sm"
      >
        <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-gray-200 dark:border-slate-700 p-6 text-right">
          <h1 id={deleteDialogTitleId} className="text-base font-bold text-gray-900 dark:text-slate-100 mb-2">
            حذف الامتحان نهائياً؟
          </h1>
          <p className="text-xs text-gray-500 dark:text-slate-400 mb-5 leading-relaxed">
            هل أنت متأكد من حذف امتحان <strong>{deleteTargetExam?.title}</strong>؟ سيتم حذف جميع أسئلته ونتائج الطلاب المرتبطة به.
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => setDeleteTargetExam(null)}
              className="px-4 py-2 rounded-xl border border-gray-300 dark:border-slate-600 text-xs font-bold text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700 transition cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={confirmDeleteExam}
              className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition cursor-pointer"
            >
              حذف الامتحان
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
