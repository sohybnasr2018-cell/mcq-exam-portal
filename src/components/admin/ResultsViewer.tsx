import { useEffect, useId, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import {
  Download,
  Eye,
  X,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Trophy,
  Users,
  Copy,
  Check,
  Search,
} from 'lucide-react';
import { format } from 'date-fns';
import { ModalDialog } from '../ModalDialog';

function sortAttemptTopOrder(a: any, b: any): number {
  const scoreDiff = (b.score ?? -Infinity) - (a.score ?? -Infinity);
  if (scoreDiff !== 0) return scoreDiff;
  const subA = a.submitted_at ? new Date(a.submitted_at).getTime() : Number.MAX_SAFE_INTEGER;
  const subB = b.submitted_at ? new Date(b.submitted_at).getTime() : Number.MAX_SAFE_INTEGER;
  if (subA !== subB) return subA - subB;
  const startA = a.started_at ? new Date(a.started_at).getTime() : Number.MAX_SAFE_INTEGER;
  const startB = b.started_at ? new Date(b.started_at).getTime() : Number.MAX_SAFE_INTEGER;
  return startA - startB;
}

export default function ResultsViewer() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [attempts, setAttempts] = useState<any[]>([]);
  const [exams, setExams] = useState<any[]>([]);
  const [selectedExam, setSelectedExam] = useState<string>('');
  const [loading, setLoading] = useState(true);

  const initialTab = searchParams.get('tab') === 'leaderboard' ? 'leaderboard' : 'all';
  const [activeTab, setActiveTab] = useState<'all' | 'leaderboard'>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [trackFilter, setTrackFilter] = useState<'all' | 'ahleya' | 'hokomy'>('all');
  const [copiedTop, setCopiedTop] = useState(false);

  // Modal state for viewing student answers
  const [selectedAttempt, setSelectedAttempt] = useState<any>(null);
  const [attemptDetails, setAttemptDetails] = useState<any[]>([]);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const answersModalTitleId = useId();

  useEffect(() => {
    loadExams();
  }, []);

  useEffect(() => {
    const paramTab = searchParams.get('tab');
    if (paramTab === 'leaderboard' || paramTab === 'all') {
      setActiveTab(paramTab);
    }
    const paramExam = searchParams.get('exam');
    if (paramExam && exams.some((e) => e.id === paramExam)) {
      setSelectedExam(paramExam);
    }
  }, [searchParams, exams]);

  useEffect(() => {
    if (selectedExam) {
      loadResults(selectedExam);
    } else {
      setAttempts([]);
    }
  }, [selectedExam]);

  const loadExams = async () => {
    const { data, error } = await supabase
      .from('exams')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) {
      console.error('Error loading exams:', error);
      return;
    }
    if (data) {
      setExams(data);
      const paramExam = searchParams.get('exam');
      if (paramExam && data.some((e) => e.id === paramExam)) {
        setSelectedExam(paramExam);
      } else if (data.length > 0) {
        setSelectedExam(data[0].id);
      }
    }
  };

  const currentExam = exams.find((e) => e.id === selectedExam);

  const toggleExamFlag = async (
    field: 'show_answers' | 'show_results' | 'show_leaderboard' | 'skip_registration'
  ) => {
    if (!currentExam) return;
    const newStatus = !Boolean(currentExam[field]);
    const updatePayload: Record<string, boolean> = { [field]: newStatus };
    if (field === 'skip_registration' && newStatus) {
      updatePayload.show_results = true;
      updatePayload.show_answers = true;
      updatePayload.show_leaderboard = true;
    }
    try {
      const { error } = await supabase
        .from('exams')
        .update(updatePayload)
        .eq('id', selectedExam);
      if (error) throw error;
      setExams((prev) =>
        prev.map((e) => (e.id === selectedExam ? { ...e, ...updatePayload } : e))
      );
    } catch (err: any) {
      if (field === 'show_leaderboard' || field === 'skip_registration') {
        alert('لتفعيل هذا الإعداد، يرجى تشغيل كود SQL الجديد في Supabase أولاً.\n\n' + err.message);
      } else {
        alert('تعذر تحديث الإعداد: ' + err.message);
      }
    }
  };

  const loadResults = async (examId: string) => {
    setLoading(true);
    const { data, error } = await supabase
      .from('attempts')
      .select('*, students (*)')
      .eq('exam_id', examId)
      .order('started_at', { ascending: false });

    if (error) {
      console.error('Error loading results:', error);
      const { data: fallbackData } = await supabase
        .from('attempts')
        .select('*')
        .eq('exam_id', examId)
        .order('started_at', { ascending: false });
      setAttempts(fallbackData || []);
    } else if (data) {
      setAttempts(data);
    }
    setLoading(false);
  };

  const getStudentIdentifier = (student: any) => {
    if (!student) return '-';
    if (student.student_type === 'hokomy') {
      return student.seat_number || student.university_code || '-';
    }
    return student.university_code || student.seat_number || '-';
  };

  const filteredAttempts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return attempts.filter((a) => {
      const s = a.students;
      if (trackFilter !== 'all') {
        const sType = s?.student_type || 'ahleya';
        if (sType !== trackFilter) return false;
      }
      if (!q) return true;
      const haystack = [
        s?.full_name,
        s?.university_code,
        s?.seat_number,
        s?.phone_number,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [attempts, searchQuery, trackFilter]);

  const rankedLeaderboard = useMemo(() => {
    return attempts
      .filter((a) => (a.status === 'submitted' || a.status === 'expired') && a.score !== null)
      .sort(sortAttemptTopOrder);
  }, [attempts]);

  const exportCSV = (list: any[], filenamePrefix: string, includeRank = false) => {
    if (list.length === 0) return;

    const headers = [
      ...(includeRank ? ['Rank (الترتيب)'] : []),
      'Student Name',
      'Track (النظام)',
      'University Code (كود الأهلية)',
      'Seat Number (رقم الجلوس - حكومي)',
      'Phone',
      'Status',
      'Score',
      'Max Score',
      'Tab Switches (مرات الخروج)',
      'Screenshots (لقطات الشاشة)',
      'Started At',
      'Submitted At',
      'Submission Type',
    ];

    const rows = list.map((a, idx) => [
      ...(includeRank ? [idx + 1] : []),
      a.students?.full_name ?? '',
      a.students?.student_type === 'hokomy' ? 'حكومي' : 'أهلية',
      a.students?.university_code ?? '',
      a.students?.seat_number ?? '',
      a.students?.phone_number ?? '',
      a.status,
      a.score ?? '',
      a.max_score ?? '',
      a.tab_switches ?? a.violations ?? 0,
      a.screenshots ?? 0,
      a.started_at,
      a.submitted_at ?? '',
      a.submission_type ?? '',
    ]);

    const csvContent = [
      headers.join(','),
      ...rows.map((r) =>
        r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')
      ),
    ].join('\n');

    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `${filenamePrefix}_${selectedExam}_${new Date().toISOString()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const copyTopTenForWhatsApp = async () => {
    if (rankedLeaderboard.length === 0) return;
    const top10 = rankedLeaderboard.slice(0, 10);
    const lines = [
      `🏆 أوائل امتحان: ${currentExam?.title || ''}`,
      '──────────────────',
      ...top10.map((a, idx) => {
        const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`;
        const track = a.students?.student_type === 'hokomy' ? 'حكومي' : 'أهلية';
        const timeStr = a.submitted_at ? format(new Date(a.submitted_at), 'HH:mm:ss') : '-';
        return `${medal} ${a.students?.full_name || '-'} (${track}) — ${a.score}/${a.max_score} (${timeStr})`;
      }),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedTop(true);
      setTimeout(() => setCopiedTop(false), 2500);
    } catch (_) {}
  };

  const openStudentAnswers = async (attempt: any) => {
    setSelectedAttempt(attempt);
    setLoadingDetails(true);
    setAttemptDetails([]);

    try {
      const { data: questionsData } = await supabase
        .from('questions')
        .select('*, options(*)')
        .eq('exam_id', attempt.exam_id)
        .order('order_num');

      const qList = (questionsData || []).map((q: any) => ({
        ...q,
        options: Array.isArray(q.options)
          ? [...q.options].sort((a: any, b: any) => (a.order_num ?? 0) - (b.order_num ?? 0))
          : [],
      }));
      const questionIds = qList.map((q) => q.id);

      const keysMap: Record<string, string> = {};
      if (questionIds.length > 0) {
        const { data: keysData } = await supabase
          .from('question_keys')
          .select('question_id, correct_option_id')
          .in('question_id', questionIds);

        if (keysData) {
          keysData.forEach((k: any) => {
            keysMap[k.question_id] = k.correct_option_id;
          });
        }
      }

      const { data: answersData } = await supabase
        .from('answers')
        .select('question_id, selected_option_id')
        .eq('attempt_id', attempt.id);

      const answersMap: Record<string, string> = {};
      if (answersData) {
        answersData.forEach((a: any) => {
          answersMap[a.question_id] = a.selected_option_id;
        });
      }

      const combined = qList.map((q) => {
        const selectedOptionId = answersMap[q.id] || null;
        const correctOptionId = keysMap[q.id] || null;
        const isAnswered = selectedOptionId !== null;
        const isCorrect = isAnswered && selectedOptionId === correctOptionId;

        return {
          ...q,
          selectedOptionId,
          correctOptionId,
          isAnswered,
          isCorrect,
        };
      });

      setAttemptDetails(combined);
    } catch (err) {
      console.error('Error loading student answers:', err);
    } finally {
      setLoadingDetails(false);
    }
  };

  const closeAnswersModal = () => {
    setSelectedAttempt(null);
    setAttemptDetails([]);
  };

  const switchTab = (tab: 'all' | 'leaderboard') => {
    setActiveTab(tab);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (selectedExam) next.set('exam', selectedExam);
      next.set('tab', tab);
      return next;
    });
  };

  const correctCount = attemptDetails.filter((q) => q.isCorrect).length;
  const incorrectCount = attemptDetails.filter((q) => q.isAnswered && !q.isCorrect).length;
  const unansweredCount = attemptDetails.filter((q) => !q.isAnswered).length;

  return (
    <div className="p-4 sm:p-8">
      <div className="flex justify-between items-center mb-6 flex-wrap gap-4">
        <h2 className="text-2xl font-bold text-gray-800 dark:text-slate-100">Exam Results</h2>
        <div className="flex items-center gap-2 flex-wrap">
          {activeTab === 'leaderboard' ? (
            <>
              <button
                type="button"
                onClick={copyTopTenForWhatsApp}
                disabled={rankedLeaderboard.length === 0}
                className="flex items-center gap-2 bg-amber-500 hover:bg-amber-600 text-white px-4 py-2.5 rounded-xl font-semibold text-xs sm:text-sm transition shadow-sm disabled:opacity-50 cursor-pointer"
              >
                {copiedTop ? <Check size={17} /> : <Copy size={17} />}
                <span>{copiedTop ? 'تم نسخ الأوائل ✓' : 'نسخ قائمة الأوائل (WhatsApp)'}</span>
              </button>
              <button
                type="button"
                onClick={() => exportCSV(rankedLeaderboard, 'exam_leaderboard', true)}
                disabled={rankedLeaderboard.length === 0}
                className="flex items-center gap-2 bg-green-600 hover:bg-green-700 text-white px-4 py-2.5 rounded-xl font-semibold text-xs sm:text-sm transition shadow-sm disabled:opacity-50 cursor-pointer"
              >
                <Download size={17} />
                <span>تصدير الأوائل CSV</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => exportCSV(attempts, 'exam_results', false)}
              disabled={attempts.length === 0}
              className="flex items-center gap-2 bg-green-600 hover:bg-green-700 text-white px-5 py-2.5 rounded-xl font-semibold text-sm transition shadow-sm disabled:opacity-50 cursor-pointer"
            >
              <Download size={18} />
              <span>Export CSV</span>
            </button>
          )}
        </div>
      </div>

      {/* Exam selector & Quick Toggles */}
      <div className="mb-5 bg-white dark:bg-slate-800 p-4 sm:p-5 rounded-2xl shadow-sm border border-gray-100 dark:border-slate-700 flex items-center justify-between flex-wrap gap-4 transition-colors">
        <div className="flex items-center gap-3 flex-wrap">
          <label htmlFor="results-exam-select" className="font-semibold text-sm text-gray-700 dark:text-slate-300">
            Select Exam:
          </label>
          <select
            id="results-exam-select"
            className="p-2.5 border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-700/60 text-gray-800 dark:text-slate-100 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none min-w-[220px] text-sm"
            value={selectedExam}
            onChange={(e) => {
              setSelectedExam(e.target.value);
              setSearchParams((prev) => {
                const next = new URLSearchParams(prev);
                next.set('exam', e.target.value);
                return next;
              });
            }}
          >
            <option value="" disabled>
              Select an exam
            </option>
            {exams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.title}
              </option>
            ))}
          </select>
        </div>

        {selectedExam && currentExam && (
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => toggleExamFlag('skip_registration')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition shadow-xs cursor-pointer ${
                Boolean(currentExam.skip_registration)
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-white dark:bg-slate-700 border border-gray-300 dark:border-slate-600 text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-600'
              }`}
            >
              {Boolean(currentExam.skip_registration)
                ? '🚀 دخول مباشر (بدون تسجيل)'
                : '🔒 يتطلب تسجيل دخول'}
            </button>
            <button
              type="button"
              onClick={() => toggleExamFlag('show_results')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition shadow-xs cursor-pointer ${
                Boolean(currentExam.show_results)
                  ? 'bg-blue-600 text-white hover:bg-blue-700'
                  : 'bg-white dark:bg-slate-700 border border-gray-300 dark:border-slate-600 text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-600'
              }`}
            >
              {Boolean(currentExam.show_results) ? '🔵 النتيجة مفعلة للطلاب' : '⚪ النتيجة مخفية'}
            </button>
            <button
              type="button"
              onClick={() => toggleExamFlag('show_answers')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition shadow-xs cursor-pointer ${
                Boolean(currentExam.show_answers)
                  ? 'bg-purple-600 text-white hover:bg-purple-700'
                  : 'bg-white dark:bg-slate-700 border border-gray-300 dark:border-slate-600 text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-600'
              }`}
            >
              {Boolean(currentExam.show_answers) ? '🟣 مراجعة الأسئلة مفعلة' : '⚪ مراجعة الأسئلة مخفية'}
            </button>
            <button
              type="button"
              onClick={() => toggleExamFlag('show_leaderboard')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition shadow-xs cursor-pointer ${
                Boolean(currentExam.show_leaderboard)
                  ? 'bg-amber-500 text-white hover:bg-amber-600'
                  : 'bg-white dark:bg-slate-700 border border-gray-300 dark:border-slate-600 text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-600'
              }`}
            >
              {Boolean(currentExam.show_leaderboard)
                ? '🏆 إظهار ترتيب الطالب مفعّل'
                : '⚪ ترتيب الطالب مخفي'}
            </button>
          </div>
        )}
      </div>

      {/* Mode Tabs + Search / Filter */}
      <div className="mb-5 flex items-center justify-between gap-4 flex-wrap">
        <div className="inline-flex bg-white dark:bg-slate-800 p-1 rounded-xl border border-gray-200 dark:border-slate-700 shadow-xs">
          <button
            type="button"
            onClick={() => switchTab('all')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
              activeTab === 'all'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-700'
            }`}
          >
            <Users size={15} />
            <span>جميع الطلاب ({attempts.length})</span>
          </button>
          <button
            type="button"
            onClick={() => switchTab('leaderboard')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
              activeTab === 'leaderboard'
                ? 'bg-amber-500 text-white shadow-xs'
                : 'text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-700'
            }`}
          >
            <Trophy size={15} />
            <span>🏆 أوائل الامتحان ({rankedLeaderboard.length})</span>
          </button>
        </div>

        {activeTab === 'all' && (
          <search className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, code, seat..."
                className="pl-9 pr-3 py-2 border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-gray-800 dark:text-slate-100 rounded-xl text-xs outline-none focus:ring-2 focus:ring-blue-500 min-w-[210px]"
              />
            </div>
            <select
              aria-label="Filter by student track"
              value={trackFilter}
              onChange={(e) => setTrackFilter(e.target.value as 'all' | 'ahleya' | 'hokomy')}
              className="px-3 py-2 border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-gray-800 dark:text-slate-100 rounded-xl text-xs font-semibold outline-none"
            >
              <option value="all">الكل (أهلية + حكومي)</option>
              <option value="ahleya">أهلية فقط</option>
              <option value="hokomy">حكومي فقط</option>
            </select>
          </search>
        )}
      </div>

      {/* ─── TAB 1: TOP PERFORMERS LEADERBOARD ─────────────────────────────── */}
      {activeTab === 'leaderboard' ? (
        <div className="space-y-6">
          {/* Podium Top 3 Cards */}
          {!loading && rankedLeaderboard.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4" dir="rtl">
              {rankedLeaderboard.slice(0, 3).map((a, idx) => {
                const medals = ['🥇 المركز الأول', '🥈 المركز الثاني', '🥉 المركز الثالث'];
                const styles = [
                  'from-amber-50 to-yellow-50 dark:from-amber-950/50 dark:to-yellow-950/30 border-amber-300 dark:border-amber-700',
                  'from-slate-50 to-gray-100 dark:from-slate-800 dark:to-slate-800/80 border-slate-300 dark:border-slate-600',
                  'from-orange-50 to-amber-50/50 dark:from-orange-950/40 dark:to-slate-800 border-orange-300 dark:border-orange-800',
                ];
                const pct =
                  a.max_score > 0 ? Math.round((a.score / a.max_score) * 100) : 0;

                return (
                  <div
                    key={a.attempt_id || a.id}
                    className={`bg-gradient-to-br ${styles[idx]} border-2 rounded-2xl p-5 shadow-xs flex flex-col justify-between gap-3`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className="text-sm font-extrabold text-amber-900 dark:text-amber-300">
                          {medals[idx]}
                        </span>
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-white/80 dark:bg-slate-700 text-gray-700 dark:text-slate-200">
                          {a.students?.student_type === 'hokomy' ? 'حكومي' : 'أهلية'}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-gray-900 dark:text-slate-100 truncate">
                        {a.students?.full_name ?? '-'}
                      </h3>
                      <p className="text-xs text-gray-500 dark:text-slate-400 font-mono mt-0.5" dir="ltr">
                        {a.students?.student_type === 'hokomy' ? 'Seat:' : 'Code:'}{' '}
                        {getStudentIdentifier(a.students)}
                      </p>
                    </div>

                    <div className="flex items-end justify-between pt-3 border-t border-black/5 dark:border-white/10">
                      <div>
                        <span className="block text-[11px] text-gray-500 dark:text-slate-400">
                          توقيت التسليم
                        </span>
                        <span className="text-xs font-mono font-semibold text-gray-700 dark:text-slate-300" dir="ltr">
                          {a.submitted_at ? format(new Date(a.submitted_at), 'MMM d, HH:mm:ss') : '-'}
                        </span>
                      </div>
                      <div className="text-left" dir="ltr">
                        <span className="text-xl font-black text-blue-700 dark:text-blue-300">
                          {a.score} / {a.max_score}
                        </span>
                        <span className="block text-xs font-bold text-emerald-600 dark:text-emerald-400 text-right">
                          {pct}%
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Ranked Table */}
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-gray-100 dark:border-slate-700 overflow-hidden transition-colors">
            <div
              tabIndex={0}
              role="region"
              aria-label="Top performers leaderboard table"
              className="table-wrapper"
            >
              <table className="responsive-table text-left">
                <thead>
                  <tr className="bg-gray-50 dark:bg-slate-800 border-b border-gray-200 dark:border-slate-700 text-sm">
                    <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">Rank</th>
                    <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">Student Name</th>
                    <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">النظام</th>
                    <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">Code / Seat</th>
                    <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">Score</th>
                    <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">Exact Submission Time</th>
                    <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">Answers</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-slate-700/70">
                  {loading && selectedExam ? (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-gray-500 dark:text-slate-400">
                        Loading leaderboard...
                      </td>
                    </tr>
                  ) : rankedLeaderboard.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-gray-500 dark:text-slate-400">
                        لا توجد محاولات مسلمة لترتيب الأوائل بعد.
                      </td>
                    </tr>
                  ) : (
                    rankedLeaderboard.map((a, idx) => {
                      const rankDisplay =
                        idx === 0 ? '🥇 1' : idx === 1 ? '🥈 2' : idx === 2 ? '🥉 3' : `#${idx + 1}`;
                      const pct =
                        a.max_score > 0 ? Math.round((a.score / a.max_score) * 100) : 0;

                      return (
                        <tr
                          key={a.id}
                          className={`hover:bg-gray-50/80 dark:hover:bg-slate-700/40 text-sm transition ${
                            idx < 3 ? 'bg-amber-50/20 dark:bg-amber-950/10' : ''
                          }`}
                        >
                          <td data-label="Rank" className="p-4 font-extrabold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                            {rankDisplay}
                          </td>
                          <td data-label="Student" className="p-4 font-semibold text-gray-900 dark:text-slate-100">
                            {a.students?.full_name ?? '-'}
                          </td>
                          <td data-label="Track" className="p-4">
                            <span
                              className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                                a.students?.student_type === 'hokomy'
                                  ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                              }`}
                            >
                              {a.students?.student_type === 'hokomy' ? 'حكومي' : 'أهلية'}
                            </span>
                          </td>
                          <td data-label="Code / Seat" className="p-4 font-mono text-xs text-gray-600 dark:text-slate-300">
                            {getStudentIdentifier(a.students)}
                          </td>
                          <td data-label="Score" className="p-4 font-bold text-gray-900 dark:text-slate-100 whitespace-nowrap">
                            {a.score} / {a.max_score}{' '}
                            <span className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold">
                              ({pct}%)
                            </span>
                          </td>
                          <td data-label="Submitted At" className="p-4 text-gray-500 dark:text-slate-400 font-mono text-xs whitespace-nowrap">
                            {a.submitted_at ? format(new Date(a.submitted_at), 'MMM d, HH:mm:ss.SSS') : '-'}
                          </td>
                          <td data-label="Answers" className="p-4">
                            <button
                              type="button"
                              onClick={() => openStudentAnswers(a)}
                              className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 border border-blue-200 dark:border-blue-800 rounded-lg text-xs font-semibold transition whitespace-nowrap cursor-pointer"
                            >
                              <Eye size={14} />
                              <span>عرض الإجابات</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        /* ─── TAB 2: ALL STUDENTS TABLE ─────────────────────────────────────── */
        <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-gray-100 dark:border-slate-700 overflow-hidden transition-colors">
          <div
            tabIndex={0}
            role="region"
            aria-label="All exam attempts results table"
            className="table-wrapper"
          >
            <table className="responsive-table text-left min-w-[1000px]">
              <thead>
                <tr className="bg-gray-50 dark:bg-slate-800 border-b border-gray-200 dark:border-slate-700 text-sm">
                  <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">Student Name</th>
                  <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">النظام</th>
                  <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">Code / Seat No.</th>
                  <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">Phone</th>
                  <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">Status</th>
                  <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">Score</th>
                  <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">سجل الخروج ولقطات الشاشة</th>
                  <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">Started At</th>
                  <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">Submitted At</th>
                  <th className="p-4 font-semibold text-gray-600 dark:text-slate-400">Answers</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-slate-700/70">
                {loading && selectedExam ? (
                  <tr>
                    <td colSpan={10} className="p-6 text-center text-gray-500 dark:text-slate-400">
                      Loading results...
                    </td>
                  </tr>
                ) : filteredAttempts.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="p-6 text-center text-gray-500 dark:text-slate-400">
                      No attempts found matching your criteria.
                    </td>
                  </tr>
                ) : (
                  filteredAttempts.map((a) => (
                    <tr key={a.id} className="hover:bg-gray-50/80 dark:hover:bg-slate-700/40 text-sm transition">
                      <td data-label="Name" className="p-4 font-semibold text-gray-900 dark:text-slate-100">
                        {a.students?.full_name ?? '-'}
                      </td>
                      <td data-label="Track" className="p-4">
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                            a.students?.student_type === 'hokomy'
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                              : 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          }`}
                        >
                          {a.students?.student_type === 'hokomy' ? 'حكومي' : 'أهلية'}
                        </span>
                      </td>
                      <td data-label="Code / Seat" className="p-4 text-gray-600 dark:text-slate-300 font-mono text-xs">
                        {getStudentIdentifier(a.students)}
                      </td>
                      <td data-label="Phone" className="p-4 text-gray-600 dark:text-slate-300 font-mono text-xs">
                        {a.students?.phone_number ?? '-'}
                      </td>
                      <td data-label="Status" className="p-4">
                        <span
                          className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                            a.status === 'submitted'
                              ? 'bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-800'
                              : a.status === 'in_progress'
                              ? 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                              : 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800'
                          }`}
                        >
                          {a.status}
                        </span>
                      </td>
                      <td data-label="Score" className="p-4 font-bold text-gray-900 dark:text-slate-100">
                        {a.score !== null ? `${a.score} / ${a.max_score}` : '-'}
                      </td>
                      <td data-label="Violations" className="p-4">
                        <div className="flex flex-col gap-1 items-start whitespace-nowrap text-xs">
                          {(a.tab_switches ?? a.violations ?? 0) > 0 ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60 font-semibold rounded-md">
                              📱 خروج: <strong>{a.tab_switches ?? a.violations}</strong>{' '}
                              {(a.tab_switches ?? a.violations) === 1 ? 'مرة' : 'مرات'}
                            </span>
                          ) : (
                            <span className="text-gray-400 dark:text-slate-500 text-[11px]">📱 خروج: 0</span>
                          )}

                          {(a.screenshots ?? 0) > 0 ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-purple-50 dark:bg-purple-950/50 text-purple-800 dark:text-purple-300 border border-purple-200 dark:border-purple-900/60 font-semibold rounded-md">
                              📸 لقطات: <strong>{a.screenshots}</strong>
                            </span>
                          ) : (
                            <span className="text-gray-400 dark:text-slate-500 text-[11px]">📸 لقطات: 0</span>
                          )}
                        </div>
                      </td>
                      <td data-label="Started" className="p-4 text-gray-500 dark:text-slate-400 whitespace-nowrap text-xs">
                        {format(new Date(a.started_at), 'MMM d, HH:mm:ss')}
                      </td>
                      <td data-label="Submitted" className="p-4 text-gray-500 dark:text-slate-400 whitespace-nowrap text-xs">
                        {a.submitted_at ? format(new Date(a.submitted_at), 'MMM d, HH:mm:ss') : 'Not submitted yet'}
                      </td>
                      <td data-label="Answers" className="p-4">
                        <button
                          type="button"
                          onClick={() => openStudentAnswers(a)}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 border border-blue-200 dark:border-blue-800 rounded-lg text-xs font-semibold transition whitespace-nowrap cursor-pointer"
                        >
                          <Eye size={14} />
                          <span>عرض الإجابات</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Student Answers Modal (Native <dialog>) */}
      <ModalDialog
        open={Boolean(selectedAttempt)}
        onClose={closeAnswersModal}
        titleId={answersModalTitleId}
        dir="ltr"
        lightDismiss
        maxWidthClass="max-w-4xl"
      >
        {selectedAttempt && (
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-h-[90vh] flex flex-col overflow-hidden border border-gray-200 dark:border-slate-700">
            <div className="p-6 bg-slate-900 text-white flex justify-between items-start gap-4">
              <div>
                <div className="flex items-center gap-3 flex-wrap">
                  <h1 id={answersModalTitleId} className="text-xl font-bold">
                    {selectedAttempt.students?.full_name ?? 'Student'}
                  </h1>
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-blue-500/20 text-blue-200 border border-blue-400/40">
                    {selectedAttempt.students?.student_type === 'hokomy' ? 'حكومي' : 'أهلية'}
                  </span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                      selectedAttempt.status === 'submitted'
                        ? 'bg-green-500/20 text-green-300 border border-green-500/40'
                        : selectedAttempt.status === 'in_progress'
                        ? 'bg-blue-500/20 text-blue-300 border border-blue-500/40'
                        : 'bg-red-500/20 text-red-300 border border-red-500/40'
                    }`}
                  >
                    {selectedAttempt.status}
                  </span>
                </div>
                <p className="text-slate-400 text-xs mt-1.5 flex gap-4 flex-wrap">
                  <span>
                    {selectedAttempt.students?.student_type === 'hokomy' ? 'Seat No:' : 'Code:'}{' '}
                    {getStudentIdentifier(selectedAttempt.students)}
                  </span>
                  <span>Phone: {selectedAttempt.students?.phone_number ?? '-'}</span>
                  <span>Started: {format(new Date(selectedAttempt.started_at), 'MMM d, HH:mm')}</span>
                </p>
              </div>

              <div className="flex items-center gap-4">
                <div className="text-right">
                  <p className="text-xs text-slate-400">Score / النتيجة</p>
                  <p className="text-2xl font-black text-green-400">
                    {selectedAttempt.score !== null
                      ? `${selectedAttempt.score} / ${selectedAttempt.max_score}`
                      : '-'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeAnswersModal}
                  aria-label="Close"
                  className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-4 bg-slate-100 dark:bg-slate-800/90 border-b border-slate-200 dark:border-slate-700 text-center py-2.5 text-xs font-semibold">
              <div className="text-slate-700 dark:text-slate-300">
                Total: <span className="text-slate-900 dark:text-slate-100 font-bold">{attemptDetails.length}</span>
              </div>
              <div className="text-green-700 dark:text-green-400">
                Correct: <span className="font-bold">{correctCount}</span>
              </div>
              <div className="text-red-700 dark:text-red-400">
                Incorrect: <span className="font-bold">{incorrectCount}</span>
              </div>
              <div className="text-gray-500 dark:text-slate-400">
                Unanswered: <span className="font-bold">{unansweredCount}</span>
              </div>
            </div>

            <div className="p-6 overflow-y-auto flex-1 space-y-6 bg-slate-50 dark:bg-slate-900/60">
              {loadingDetails ? (
                <div className="text-center py-12 text-gray-500 dark:text-slate-400">
                  <div className="inline-block animate-spin rounded-full h-8 w-8 border-4 border-blue-600 border-t-transparent mb-3"></div>
                  <p>جاري تحميل تفاصيل الإجابات...</p>
                </div>
              ) : attemptDetails.length === 0 ? (
                <div className="text-center py-12 text-gray-500 dark:text-slate-400">
                  لا توجد أسئلة أو إجابات مسجلة لهذا الامتحان.
                </div>
              ) : (
                attemptDetails.map((q, idx) => (
                  <div
                    key={q.id}
                    className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-5 shadow-xs"
                  >
                    <div className="flex items-start justify-between gap-3 mb-4">
                      <div className="flex items-start gap-3">
                        <span className="w-7 h-7 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                          {idx + 1}
                        </span>
                        <h4 className="font-medium text-slate-900 dark:text-slate-100 text-base leading-relaxed whitespace-pre-line">
                          {q.text}
                        </h4>
                      </div>

                      <div className="shrink-0">
                        {!q.isAnswered ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-slate-300 rounded-md text-xs font-semibold">
                            <AlertCircle size={13} />
                            لم يُجب
                          </span>
                        ) : q.isCorrect ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-800 rounded-md text-xs font-semibold">
                            <CheckCircle2 size={13} />
                            صحيح (+{q.marks})
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800 rounded-md text-xs font-semibold">
                            <XCircle size={13} />
                            خاطئ (0)
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2 mr-10 ml-10">
                      {q.options?.map((opt: any) => {
                        const isStudentChoice = opt.id === q.selectedOptionId;
                        const isCorrectAnswer = opt.id === q.correctOptionId;

                        let optClasses =
                          'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200';
                        let badge = null;

                        if (isCorrectAnswer && isStudentChoice) {
                          optClasses =
                            'border-green-500 bg-green-50/80 dark:bg-green-950/50 text-green-900 dark:text-green-200 font-medium';
                          badge = (
                            <span className="ml-auto inline-flex items-center gap-1 text-xs text-green-700 dark:text-green-300 font-bold bg-green-100 dark:bg-green-900/60 px-2 py-0.5 rounded">
                              <CheckCircle2 size={13} /> اختيار الطالب (صحيح)
                            </span>
                          );
                        } else if (isCorrectAnswer) {
                          optClasses =
                            'border-green-500 bg-green-50/60 dark:bg-green-950/30 text-green-900 dark:text-green-200 font-medium';
                          badge = (
                            <span className="ml-auto inline-flex items-center gap-1 text-xs text-green-700 dark:text-green-300 font-bold bg-green-100 dark:bg-green-900/60 px-2 py-0.5 rounded">
                              <CheckCircle2 size={13} /> الإجابة الصحيحة
                            </span>
                          );
                        } else if (isStudentChoice) {
                          optClasses =
                            'border-red-400 bg-red-50/80 dark:bg-red-950/50 text-red-900 dark:text-red-200 font-medium';
                          badge = (
                            <span className="ml-auto inline-flex items-center gap-1 text-xs text-red-700 dark:text-red-300 font-bold bg-red-100 dark:bg-red-900/60 px-2 py-0.5 rounded">
                              <XCircle size={13} /> اختيار الطالب (خاطئ)
                            </span>
                          );
                        }

                        return (
                          <div
                            key={opt.id}
                            className={`flex items-center justify-between p-3 border rounded-xl text-sm transition ${optClasses}`}
                          >
                            <span>{opt.text}</span>
                            {badge}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="p-4 bg-white dark:bg-slate-800 border-t border-slate-200 dark:border-slate-700 flex justify-end">
              <button
                type="button"
                onClick={closeAnswersModal}
                className="px-6 py-2 bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white rounded-xl text-sm font-semibold transition cursor-pointer"
              >
                إغلاق (Close)
              </button>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
