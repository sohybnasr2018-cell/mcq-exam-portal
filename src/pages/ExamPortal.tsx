import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import {
  Clock,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Bookmark,
  BookOpen,
  XCircle,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  X,
  Trophy,
  WifiOff,
  Check,
  LogOut,
  Send,
  EyeOff,
} from 'lucide-react';
import { ThemeToggle } from '../components/ThemeToggle';
import { ModalDialog } from '../components/ModalDialog';
import { extractDigits } from '../utils/digits';

type StudentTrack = 'ahleya' | 'hokomy';

interface FormErrors {
  fullName?: string;
  uniCode?: string;
  seatNumber?: string;
  phone?: string;
}

const CheckCircle = ({ size, className }: { size: number; className?: string }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
    <polyline points="22 4 12 14.01 9 11.01"></polyline>
  </svg>
);

function sortQuestionsAndOptions(list: any[]): any[] {
  return [...list]
    .sort((a, b) => (a.order_num ?? 0) - (b.order_num ?? 0))
    .map((q) => ({
      ...q,
      options: Array.isArray(q.options)
        ? [...q.options].sort((a: any, b: any) => (a.order_num ?? 0) - (b.order_num ?? 0))
        : [],
    }));
}

export default function ExamPortal() {
  const { examId } = useParams();
  const [exam, setExam] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [fatalError, setFatalError] = useState('');
  const [startError, setStartError] = useState('');
  const [submitError, setSubmitError] = useState('');

  // Registration state
  const [fullName, setFullName] = useState('');
  const [studentType, setStudentType] = useState<StudentTrack>('ahleya');
  const [uniCode, setUniCode] = useState('');
  const [seatNumber, setSeatNumber] = useState('');
  const [phone, setPhone] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [formErrors, setFormErrors] = useState<FormErrors>({});

  // Field refs for focusing first invalid input on failed submit
  const fullNameRef = useRef<HTMLInputElement>(null);
  const uniCodeRef = useRef<HTMLInputElement>(null);
  const seatNumberRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);

  // Attempt state
  const [attempt, setAttempt] = useState<any>(null);
  const [questions, setQuestions] = useState<any[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [pendingCount, setPendingCount] = useState(0);

  // Resilient persistence & submission refs
  const pendingAnswersRef = useRef<Record<string, string>>({});
  const flushingRef = useRef(false);
  const submittingRef = useRef(false);
  const effectiveDeadlineMsRef = useRef<number | null>(null);
  const serverClockOffsetRef = useRef<number | null>(null);
  const serverTimeRpcUnavailableRef = useRef(false);
  const executeSubmitExamRef = useRef<(type: 'manual' | 'auto') => Promise<void>>(async () => {});
  const guestStartingRef = useRef(false);
  const showSubmitConfirmRef = useRef(false);
  const curtainReasonRef = useRef<
    null | 'blur' | 'hidden' | 'mouseleave' | 'meta' | 'ctrlshift' | 'screenshot' | 'print'
  >(null);
  const metaRestoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastEventLogRef = useRef<{ tab_switch: number; screenshot: number }>({
    tab_switch: 0,
    screenshot: 0,
  });

  // Single-question navigation & bookmarks
  const [currentIndex, setCurrentIndex] = useState(0);
  const [bookmarks, setBookmarks] = useState<Record<string, boolean>>({});

  // Confirmation modal for submitting exam
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);

  // Student Review modal state
  const [reviewQuestions, setReviewQuestions] = useState<any[]>([]);
  const [loadingReview, setLoadingReview] = useState(false);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [reviewFilter, setReviewFilter] = useState<'all' | 'mistakes' | 'correct'>('all');

  // Student own live rank state
  const [studentRank, setStudentRank] = useState<{
    rank: number;
    totalParticipants: number;
  } | null>(null);
  const [loadingRank, setLoadingRank] = useState(false);
  const [rankHidden, setRankHidden] = useState(false);

  const regHeadingId = useId();
  const submitDialogTitleId = useId();
  const reviewDialogTitleId = useId();

  // ─── Initial Load & Saved Student Info ─────────────────────────────────────
  useEffect(() => {
    const savedInfo = localStorage.getItem('student_info');
    if (savedInfo) {
      try {
        const parsed = JSON.parse(savedInfo);
        if (parsed.fullName) setFullName(parsed.fullName);
        if (parsed.studentType === 'hokomy' || parsed.studentType === 'ahleya') {
          setStudentType(parsed.studentType);
        }
        if (parsed.uniCode) setUniCode(extractDigits(String(parsed.uniCode), 9));
        if (parsed.seatNumber) setSeatNumber(extractDigits(String(parsed.seatNumber), 7));
        if (parsed.phone) setPhone(extractDigits(String(parsed.phone), 11));
      } catch (_) {}
    }
    loadExam();
  }, [examId]);

  // Clamp currentIndex whenever questions array changes
  useEffect(() => {
    if (questions.length > 0 && currentIndex >= questions.length) {
      setCurrentIndex(questions.length - 1);
    }
  }, [questions.length, currentIndex]);

  // ─── Flush Pending Answers to Supabase ─────────────────────────────────────
  const flushPendingAnswers = useCallback(
    async (explicitAttemptId?: string): Promise<boolean> => {
      const aid = explicitAttemptId || attempt?.id;
      if (!aid || flushingRef.current) return Object.keys(pendingAnswersRef.current).length === 0;

      const entries = Object.entries(pendingAnswersRef.current);
      if (entries.length === 0) {
        setPendingCount(0);
        return true;
      }

      flushingRef.current = true;
      setSyncStatus('saving');

      const payload = entries.map(([question_id, selected_option_id]) => ({
        attempt_id: aid,
        question_id,
        selected_option_id,
      }));

      let lastErr: any = null;
      for (let attemptIdx = 0; attemptIdx < 3; attemptIdx++) {
        try {
          const { error } = await supabase
            .from('answers')
            .upsert(payload, { onConflict: 'attempt_id,question_id' });
          if (!error) {
            entries.forEach(([qId, optId]) => {
              if (pendingAnswersRef.current[qId] === optId) {
                delete pendingAnswersRef.current[qId];
              }
            });
            const remaining = Object.keys(pendingAnswersRef.current).length;
            setPendingCount(remaining);
            setSyncStatus(remaining === 0 ? 'saved' : 'saving');
            flushingRef.current = false;
            return remaining === 0;
          }
          lastErr = error;
        } catch (err) {
          lastErr = err;
        }
        await new Promise((r) => setTimeout(r, 400 * (attemptIdx + 1)));
      }

      console.error('Failed to sync pending answers:', lastErr);
      setPendingCount(Object.keys(pendingAnswersRef.current).length);
      setSyncStatus('error');
      flushingRef.current = false;
      return false;
    },
    [attempt?.id]
  );

  // Flush answers automatically when browser regains connectivity
  useEffect(() => {
    if (!attempt || attempt.status !== 'in_progress') return;
    const handleOnline = () => {
      flushPendingAnswers(attempt.id);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [attempt?.id, attempt?.status, flushPendingAnswers]);

  // Warn student before closing/reloading tab mid-exam
  useEffect(() => {
    if (!attempt || attempt.status !== 'in_progress') return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (Object.keys(pendingAnswersRef.current).length > 0) {
        flushPendingAnswers(attempt.id);
      }
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [attempt?.id, attempt?.status, flushPendingAnswers]);

  // Keep showSubmitConfirmRef synchronized without tearing down protection listeners
  useEffect(() => {
    showSubmitConfirmRef.current = showSubmitConfirm;
  }, [showSubmitConfirm]);

  // ─── Synchronous 0ms Pre-Capture Shield & Silent Admin Tracking ───────────
  const dismissCurtain = useCallback(() => {
    if (metaRestoreTimerRef.current) {
      clearTimeout(metaRestoreTimerRef.current);
      metaRestoreTimerRef.current = null;
    }
    curtainReasonRef.current = null;
    document.documentElement.classList.remove('exam-curtain-active');
  }, []);

  useEffect(() => {
    const rootEl = document.documentElement;
    if (!attempt || attempt.status !== 'in_progress') {
      rootEl.classList.remove('exam-active-session', 'exam-curtain-active');
      curtainReasonRef.current = null;
      return;
    }

    rootEl.classList.add('exam-active-session');

    let hasBlurred = false;
    let metaPressedAt = 0;
    let metaComboUsed = false;
    let ctrlShiftPressedAt = 0;
    let ctrlShiftComboUsed = false;

    const desktopHoverCapable =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(hover: hover) and (pointer: fine)').matches;

    const activateCurtain = (
      reason: 'blur' | 'hidden' | 'mouseleave' | 'meta' | 'ctrlshift' | 'screenshot' | 'print'
    ) => {
      if (metaRestoreTimerRef.current) {
        clearTimeout(metaRestoreTimerRef.current);
        metaRestoreTimerRef.current = null;
      }
      // Keep higher-priority lock reasons (screenshot/print/meta) intact over weaker ones
      if (
        (curtainReasonRef.current === 'screenshot' || curtainReasonRef.current === 'print') &&
        reason !== 'screenshot' &&
        reason !== 'print'
      ) {
        rootEl.classList.add('exam-curtain-active');
        return;
      }
      curtainReasonRef.current = reason;
      rootEl.classList.add('exam-curtain-active');
    };

    const recordEvent = async (type: 'tab_switch' | 'screenshot') => {
      const now = Date.now();
      const minGap = type === 'screenshot' ? 1500 : 1200;
      if (now - lastEventLogRef.current[type] < minGap) return;
      lastEventLogRef.current[type] = now;
      try {
        await supabase.rpc('record_violation', { p_attempt_id: attempt.id, p_type: type });
      } catch (_) {
        try {
          await supabase.rpc('record_violation', { p_attempt_id: attempt.id });
        } catch (_) {}
      }
    };

    const clearClipboardSilently = () => {
      try {
        if (document.hasFocus() && navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText('').catch(() => {});
        }
      } catch (_) {}
    };

    const handleBlur = (e: FocusEvent) => {
      // Only trigger when the browser window itself loses focus, never internal radio/button focus moves
      if (e.target !== window || showSubmitConfirmRef.current) return;
      activateCurtain('blur');
      hasBlurred = true;
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (!showSubmitConfirmRef.current) {
          activateCurtain('hidden');
        }
        hasBlurred = true;
      } else {
        if (hasBlurred) {
          hasBlurred = false;
          recordEvent('tab_switch');
        }
        if (
          document.hasFocus() &&
          (curtainReasonRef.current === 'blur' || curtainReasonRef.current === 'hidden')
        ) {
          dismissCurtain();
        }
      }
    };

    const handlePageHide = () => {
      if (!showSubmitConfirmRef.current) {
        activateCurtain('hidden');
        hasBlurred = true;
      }
    };

    const handleFocus = (e: FocusEvent) => {
      if (e.target !== window) return;
      if (hasBlurred) {
        hasBlurred = false;
        recordEvent('tab_switch');
      }
      if (
        !document.hidden &&
        (curtainReasonRef.current === 'blur' || curtainReasonRef.current === 'hidden')
      ) {
        dismissCurtain();
      }
    };

    const handleMouseLeave = (e: MouseEvent) => {
      if (!desktopHoverCapable || showSubmitConfirmRef.current) return;
      // Ignore child element mouseleave; only trigger when cursor actually leaves the document viewport
      if (e.target !== document.documentElement || e.relatedTarget !== null) return;
      if (
        e.clientY <= 1 ||
        e.clientX <= 1 ||
        e.clientX >= window.innerWidth - 1 ||
        e.clientY >= window.innerHeight - 1
      ) {
        activateCurtain('mouseleave');
      }
    };

    const handleMouseEnter = () => {
      if (!desktopHoverCapable) return;
      if (curtainReasonRef.current === 'mouseleave' && document.hasFocus() && !document.hidden) {
        dismissCurtain();
      }
    };

    const isPrintScreenKey = (e: KeyboardEvent) =>
      e.key === 'PrintScreen' || e.code === 'PrintScreen' || e.keyCode === 44;

    const isMetaKey = (e: KeyboardEvent) =>
      e.key === 'Meta' ||
      e.key === 'OS' ||
      e.code === 'MetaLeft' ||
      e.code === 'MetaRight' ||
      e.code === 'OSLeft' ||
      e.code === 'OSRight';

    const handleKeyDown = (e: KeyboardEvent) => {
      // 1. Dedicated PrintScreen key (capture phase)
      if (isPrintScreenKey(e)) {
        e.preventDefault();
        activateCurtain('screenshot');
        recordEvent('screenshot');
        clearClipboardSilently();
        return;
      }

      // 2. Meta (Win / Cmd) pressed -> synchronously shield BEFORE Win+Shift+S / Cmd+Shift+3/4/5 finishes
      if (isMetaKey(e)) {
        metaPressedAt = Date.now();
        metaComboUsed = e.shiftKey;
        activateCurtain('meta');
        return;
      }

      // 3. Ctrl+Shift held -> synchronously shield BEFORE Edge/Firefox Ctrl+Shift+S or DevTools shortcut
      if (e.ctrlKey && e.shiftKey) {
        if (!ctrlShiftPressedAt) ctrlShiftPressedAt = Date.now();
        activateCurtain('ctrlshift');
      }

      const lower = e.key.toLowerCase();

      // 4. Known screenshot combos while Meta or Ctrl+Shift is held
      if (e.metaKey && e.shiftKey) {
        metaComboUsed = true;
        if (['s', '3', '4', '5'].includes(lower)) {
          e.preventDefault();
          activateCurtain('screenshot');
          recordEvent('screenshot');
          clearClipboardSilently();
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.shiftKey && ['s', 'i', 'j', 'c', 'k'].includes(lower)) {
        e.preventDefault();
        ctrlShiftComboUsed = true;
        metaComboUsed = true;
        if (lower === 's') {
          activateCurtain('screenshot');
          recordEvent('screenshot');
          clearClipboardSilently();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && ['p', 's', 'u', 'c', 'x', 'a'].includes(lower)) {
        e.preventDefault();
        if (lower === 'p') {
          activateCurtain('print');
          recordEvent('screenshot');
        }
        return;
      }

      if (e.key === 'F12') {
        e.preventDefault();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      // Many Windows systems fire PrintScreen on keyup rather than keydown
      if (isPrintScreenKey(e)) {
        e.preventDefault();
        activateCurtain('screenshot');
        recordEvent('screenshot');
        clearClipboardSilently();
        return;
      }

      // Auto-restore after brief accidental single Win/Meta tap only if focus never left and no combo used
      if (isMetaKey(e)) {
        const heldMs = Date.now() - metaPressedAt;
        if (!metaComboUsed && heldMs < 500 && document.hasFocus() && !document.hidden) {
          metaRestoreTimerRef.current = setTimeout(() => {
            if (curtainReasonRef.current === 'meta' && document.hasFocus() && !document.hidden) {
              dismissCurtain();
            }
          }, 550);
        }
        metaPressedAt = 0;
        return;
      }

      // Auto-restore after brief Ctrl+Shift language toggle (<450ms) when no capture key was hit
      if (e.key === 'Control' || e.key === 'Shift') {
        if (
          ctrlShiftPressedAt &&
          !ctrlShiftComboUsed &&
          Date.now() - ctrlShiftPressedAt < 450 &&
          curtainReasonRef.current === 'ctrlshift' &&
          document.hasFocus() &&
          !document.hidden
        ) {
          dismissCurtain();
        }
        if (!e.ctrlKey && !e.shiftKey) {
          ctrlShiftPressedAt = 0;
          ctrlShiftComboUsed = false;
        }
      }
    };

    const handleBeforePrint = () => {
      activateCurtain('print');
      recordEvent('screenshot');
    };

    const handleBlockAction = (e: Event) => {
      e.preventDefault();
    };

    window.addEventListener('blur', handleBlur, false);
    document.addEventListener('visibilitychange', handleVisibilityChange, false);
    window.addEventListener('pagehide', handlePageHide, false);
    window.addEventListener('focus', handleFocus, false);
    document.documentElement.addEventListener('mouseleave', handleMouseLeave, false);
    document.documentElement.addEventListener('mouseenter', handleMouseEnter, false);
    document.documentElement.addEventListener('mousemove', handleMouseEnter, {
      passive: true,
    });
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);
    window.addEventListener('beforeprint', handleBeforePrint, false);
    window.addEventListener('contextmenu', handleBlockAction, true);
    window.addEventListener('copy', handleBlockAction, true);
    window.addEventListener('cut', handleBlockAction, true);
    window.addEventListener('dragstart', handleBlockAction, true);

    return () => {
      if (metaRestoreTimerRef.current) {
        clearTimeout(metaRestoreTimerRef.current);
        metaRestoreTimerRef.current = null;
      }
      rootEl.classList.remove('exam-active-session', 'exam-curtain-active');
      curtainReasonRef.current = null;
      window.removeEventListener('blur', handleBlur, false);
      document.removeEventListener('visibilitychange', handleVisibilityChange, false);
      window.removeEventListener('pagehide', handlePageHide, false);
      window.removeEventListener('focus', handleFocus, false);
      document.documentElement.removeEventListener('mouseleave', handleMouseLeave, false);
      document.documentElement.removeEventListener('mouseenter', handleMouseEnter, false);
      document.documentElement.removeEventListener('mousemove', handleMouseEnter);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keyup', handleKeyUp, true);
      window.removeEventListener('beforeprint', handleBeforePrint, false);
      window.removeEventListener('contextmenu', handleBlockAction, true);
      window.removeEventListener('copy', handleBlockAction, true);
      window.removeEventListener('cut', handleBlockAction, true);
      window.removeEventListener('dragstart', handleBlockAction, true);
    };
  }, [attempt?.id, attempt?.status, dismissCurtain]);

  // ─── Submit Exam Function ───────────────────────────────────────────────────
  const executeSubmitExam = useCallback(
    async (type: 'manual' | 'auto') => {
      if (!attempt?.id || submittingRef.current) return;
      submittingRef.current = true;
      setLoading(true);
      setSubmitError('');

      // Ensure pending answers reach DB before grading
      await flushPendingAnswers(attempt.id);

      try {
        const { data, error } = await supabase.rpc('submit_exam', {
          p_attempt_id: attempt.id,
          p_submission_type: type,
        });
        if (error) throw error;

        if (data && data.success) {
          const { data: updated } = await supabase
            .from('attempts')
            .select('*')
            .eq('id', attempt.id)
            .single();
          const finalAttempt = updated ?? {
            ...attempt,
            status: data.status || (type === 'auto' ? 'expired' : 'submitted'),
            submission_type: type,
          };
          setAttempt(finalAttempt);
          setShowSubmitConfirm(false);
          localStorage.removeItem(`answers_${attempt.id}`);
        } else {
          throw new Error(data?.error || 'تعذر تسليم الامتحان.');
        }
      } catch (err: any) {
        console.error('Submit error:', err);
        if (type === 'manual') {
          setSubmitError(
            'تعذر الاتصال بالخادم لتسليم الامتحان. إجاباتك محفوظة محلياً، يرجى التحقق من الإنترنت والضغط على تسليم مرة أخرى.'
          );
        } else {
          // On auto-timeout, still transition cleanly if DB finalized via cron or retry
          setAttempt((prev: any) =>
            prev ? { ...prev, status: 'expired', submission_type: 'auto' } : prev
          );
        }
      } finally {
        submittingRef.current = false;
        setLoading(false);
      }
    },
    [attempt, flushPendingAnswers]
  );

  executeSubmitExamRef.current = executeSubmitExam;

  // Measure clock offset between student device and server UTC so wrong device time/timezone never breaks exam timer
  const syncServerClockOffset = useCallback(async (): Promise<number | null> => {
    try {
      const t0 = Date.now();
      const res = await fetch(`${window.location.origin}/?_clock=${t0}`, {
        method: 'HEAD',
        cache: 'no-store',
      });
      const t1 = Date.now();
      const dateHeader = res.headers.get('date');
      if (dateHeader) {
        const parsedServerMs = Date.parse(dateHeader);
        if (!Number.isNaN(parsedServerMs)) {
          const clientMidMs = Math.round((t0 + t1) / 2);
          // HTTP Date header has 1-second resolution; add 500ms midpoint compensation
          const rawOffset = parsedServerMs + 500 - clientMidMs;
          const normalized = Math.abs(rawOffset) < 3000 ? 0 : rawOffset;
          serverClockOffsetRef.current = normalized;
          return normalized;
        }
      }
    } catch {
      // Fall back to Supabase RPC check below if same-origin HEAD check failed
    }

    if (!serverTimeRpcUnavailableRef.current) {
      try {
        const t0 = Date.now();
        const { data, error } = await supabase.rpc('get_server_time');
        const t1 = Date.now();
        if (error) {
          if (
            error.code === 'PGRST202' ||
            error.code === '42883' ||
            String(error.message || '').includes('get_server_time')
          ) {
            serverTimeRpcUnavailableRef.current = true;
          }
        } else if (typeof data === 'string') {
          const parsedServerMs = Date.parse(data);
          if (!Number.isNaN(parsedServerMs)) {
            const clientMidMs = Math.round((t0 + t1) / 2);
            const rawOffset = parsedServerMs - clientMidMs;
            const normalized = Math.abs(rawOffset) < 3000 ? 0 : rawOffset;
            serverClockOffsetRef.current = normalized;
            return normalized;
          }
        }
      } catch {
        // Ignore network errors while offline
      }
    }

    return serverClockOffsetRef.current;
  }, []);

  // ─── Drift-Free Countdown Timer Synchronized with Server UTC ─────────────────
  useEffect(() => {
    if (!attempt || attempt.status !== 'in_progress' || !attempt.deadline_at) {
      effectiveDeadlineMsRef.current = null;
      return;
    }

    const rawDeadline = new Date(attempt.deadline_at).getTime();
    if (Number.isNaN(rawDeadline)) {
      effectiveDeadlineMsRef.current = null;
      return;
    }

    const totalDurationSeconds = (exam?.duration_minutes || 60) * 60;
    let cancelled = false;
    let interval: ReturnType<typeof setInterval> | null = null;
    let resyncInFlight = false;
    let activeOffsetMs = serverClockOffsetRef.current ?? 0;
    let hasTrustedClock = serverClockOffsetRef.current !== null;
    let prevWallMs = Date.now();

    const getRemainingSeconds = () => {
      const serverNowMs = Date.now() + activeOffsetMs;
      return Math.max(0, Math.ceil((rawDeadline - serverNowMs) / 1000));
    };

    const refreshClockOffset = async () => {
      if (cancelled || resyncInFlight) return null;
      resyncInFlight = true;
      try {
        const freshOffset = await syncServerClockOffset();
        if (!cancelled && freshOffset !== null) {
          activeOffsetMs = freshOffset;
          hasTrustedClock = true;
          effectiveDeadlineMsRef.current = rawDeadline - activeOffsetMs;
        }
        return freshOffset;
      } finally {
        resyncInFlight = false;
      }
    };

    const syncClock = () => {
      if (cancelled) return;
      const wallNow = Date.now();
      const wallDelta = wallNow - prevWallMs;
      prevWallMs = wallNow;

      // Re-sync server clock if system time jumped backward/forward or resumed after sleep
      if (wallDelta < -2000 || wallDelta > 10000) {
        void refreshClockOffset().then(() => {
          if (cancelled) return;
          const corrected = getRemainingSeconds();
          setTimeLeft(corrected);
          if (corrected <= 0 && hasTrustedClock) {
            if (interval) {
              clearInterval(interval);
              interval = null;
            }
            executeSubmitExamRef.current('auto');
          }
        });
      }

      const remaining = getRemainingSeconds();
      setTimeLeft(remaining);
      if (remaining <= 0) {
        if (!hasTrustedClock) {
          void refreshClockOffset().then((fresh) => {
            if (cancelled) return;
            if (fresh !== null) {
              const corrected = getRemainingSeconds();
              setTimeLeft(corrected);
              if (corrected > 0) return;
            }
            if (interval) {
              clearInterval(interval);
              interval = null;
            }
            executeSubmitExamRef.current('auto');
          });
          return;
        }
        if (interval) {
          clearInterval(interval);
          interval = null;
        }
        executeSubmitExamRef.current('auto');
      }
    };

    const startCountdown = () => {
      if (cancelled) return;
      prevWallMs = Date.now();
      const remaining = getRemainingSeconds();
      effectiveDeadlineMsRef.current = rawDeadline - activeOffsetMs;

      if (remaining <= 0) {
        setTimeLeft(0);
        executeSubmitExamRef.current('auto');
        return;
      }

      setTimeLeft(remaining);
      if (interval) clearInterval(interval);
      interval = setInterval(syncClock, 1000);
    };

    // Always synchronize against server UTC before allowing an auto-timeout on load/start
    if (!hasTrustedClock) {
      const prelim = Math.ceil((rawDeadline - Date.now()) / 1000);
      if (prelim > 0 && prelim <= totalDurationSeconds + 60) {
        setTimeLeft(prelim);
      }
      void refreshClockOffset().then((fresh) => {
        if (cancelled) return;
        if (fresh === null) {
          // Offline / unreachable server clock: clamp impossible local clock values safely instead of expiring prematurely
          const started = attempt.started_at ? new Date(attempt.started_at).getTime() : NaN;
          if (!Number.isNaN(started) && prelim <= 0 && started > Date.now()) {
            activeOffsetMs = started - Date.now();
          } else if (prelim > totalDurationSeconds + 60) {
            activeOffsetMs = rawDeadline - (Date.now() + totalDurationSeconds * 1000);
          }
        }
        startCountdown();
      });
    } else {
      startCountdown();
      // Silently verify server offset in background without blocking existing countdown
      void refreshClockOffset().then((fresh) => {
        if (cancelled || fresh === null) return;
        const corrected = getRemainingSeconds();
        setTimeLeft(corrected);
        if (corrected <= 0) {
          if (interval) {
            clearInterval(interval);
            interval = null;
          }
          executeSubmitExamRef.current('auto');
        }
      });
    }

    const onVisibility = () => {
      if (!document.hidden && !cancelled) {
        void refreshClockOffset().then(() => {
          if (cancelled) return;
          const remaining = getRemainingSeconds();
          setTimeLeft(remaining);
          if (remaining <= 0 && hasTrustedClock) {
            if (interval) {
              clearInterval(interval);
              interval = null;
            }
            executeSubmitExamRef.current('auto');
          }
        });
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      if (interval) clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [attempt?.id, attempt?.status, attempt?.deadline_at, exam?.duration_minutes, syncServerClockOffset]);

  // ─── Load Exam, Attempt, Questions & Leaderboard ──────────────────────────
  const startDirectGuestExam = async (examData: any, forceNewToken = false) => {
    if (guestStartingRef.current) return;
    guestStartingRef.current = true;
    setLoading(true);
    setFatalError('');

    try {
      const tokenKey = `guest_token_${examId}`;
      let guestToken = forceNewToken ? null : localStorage.getItem(tokenKey);
      if (!guestToken) {
        guestToken =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
        localStorage.setItem(tokenKey, guestToken);
      }

      const { data, error } = await supabase.rpc('start_guest_exam', {
        p_exam_id: examId,
        p_guest_token: guestToken,
      });

      if (error) throw error;
      if (!data?.success || !data?.attempt) {
        throw new Error(data?.error || 'تعذر بدء الامتحان مباشرة.');
      }

      setAttempt(data.attempt);
      setFullName(data.student_name || 'طالب زائر');
      localStorage.setItem(`attempt_${examId}`, data.attempt.id);

      if (data.attempt.status === 'in_progress') {
        localStorage.removeItem(`bookmarks_${data.attempt.id}`);
        setBookmarks({});
        await loadQuestions(data.attempt.id);
      } else if (Boolean(examData?.show_answers || examData?.skip_registration)) {
        await loadReviewData(data.attempt.id);
      }
    } catch (err: any) {
      console.error('Failed to start direct guest exam:', err);
      setFatalError(
        err?.message || 'تعذر الدخول المباشر للامتحان. يرجى التأكد من اتصالك بالإنترنت والمحاولة مرة أخرى.'
      );
    } finally {
      guestStartingRef.current = false;
      setLoading(false);
    }
  };

  const loadExam = async () => {
    setLoading(true);
    setFatalError('');
    try {
      const { data, error } = await supabase
        .from('exams')
        .select('*')
        .eq('id', examId)
        .eq('is_published', true)
        .single();
      if (error || !data) {
        setFatalError('الامتحان غير موجود أو غير متاح حالياً.');
        setLoading(false);
        return;
      }
      setExam(data);
      const savedAttempt = localStorage.getItem(`attempt_${examId}`);
      let resumed = false;
      if (savedAttempt) {
        resumed = await resumeAttempt(
          savedAttempt,
          Boolean(data.show_answers || data.skip_registration)
        );
      }
      if (!resumed && data.skip_registration) {
        await startDirectGuestExam(data);
        return;
      }
      setLoading(false);
    } catch (err: any) {
      console.error('Failed to load exam', err);
      setFatalError('تعذر تحميل بيانات الامتحان. يرجى التأكد من اتصالك بالإنترنت والمحاولة مرة أخرى.');
      setLoading(false);
    }
  };

  const resumeAttempt = async (attemptId: string, allowReview = false): Promise<boolean> => {
    try {
      const { data } = await supabase.from('attempts').select('*').eq('id', attemptId).single();
      if (data) {
        setAttempt(data);
        const savedBookmarks = localStorage.getItem(`bookmarks_${attemptId}`);
        if (savedBookmarks) {
          try {
            setBookmarks(JSON.parse(savedBookmarks));
          } catch (_) {}
        }
        if (data.status === 'in_progress') {
          await loadQuestions(attemptId);
        } else if (allowReview) {
          await loadReviewData(attemptId);
        }
        return true;
      } else {
        localStorage.removeItem(`attempt_${examId}`);
        return false;
      }
    } catch (err) {
      console.error('Failed to resume attempt', err);
      return false;
    }
  };

  const loadQuestions = async (attemptId: string) => {
    // 1. Load cached questions first so UI renders immediately even on slow connections
    const cached = localStorage.getItem(`cached_questions_${examId}`);
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setQuestions(sortQuestionsAndOptions(parsed));
        }
      } catch (_) {}
    }

    try {
      const { data: qData } = await supabase
        .from('questions')
        .select('*, options(*)')
        .eq('exam_id', examId)
        .order('order_num');
      if (qData && qData.length > 0) {
        const sorted = sortQuestionsAndOptions(qData);
        setQuestions(sorted);
        localStorage.setItem(`cached_questions_${examId}`, JSON.stringify(sorted));
      }
    } catch (err) {
      console.error('Failed to fetch questions from network', err);
    }

    // 2. Merge server answers with any unsynced local answers
    const localAnswersRaw = localStorage.getItem(`answers_${attemptId}`);
    let localAnswers: Record<string, string> = {};
    if (localAnswersRaw) {
      try {
        localAnswers = JSON.parse(localAnswersRaw) || {};
      } catch (_) {}
    }

    try {
      const { data: aData } = await supabase
        .from('answers')
        .select('*')
        .eq('attempt_id', attemptId);
      const serverMap: Record<string, string> = {};
      if (aData) {
        aData.forEach((a) => {
          serverMap[a.question_id] = a.selected_option_id;
        });
      }

      // Queue any local selections that differ from server
      const merged: Record<string, string> = { ...serverMap, ...localAnswers };
      Object.entries(localAnswers).forEach(([qId, optId]) => {
        if (serverMap[qId] !== optId) {
          pendingAnswersRef.current[qId] = optId;
        }
      });
      setAnswers(merged);

      if (Object.keys(pendingAnswersRef.current).length > 0) {
        setPendingCount(Object.keys(pendingAnswersRef.current).length);
        flushPendingAnswers(attemptId);
      }
    } catch (err) {
      console.error('Failed to load saved answers', err);
      if (Object.keys(localAnswers).length > 0) {
        setAnswers(localAnswers);
      }
    }
  };

  const loadReviewData = async (targetAttemptId?: string) => {
    const aid = targetAttemptId || attempt?.id;
    if (!aid) return;
    setLoadingReview(true);
    try {
      const { data, error } = await supabase.rpc('get_student_exam_review', {
        p_attempt_id: aid,
      });
      if (!error && data && data.success && Array.isArray(data.questions)) {
        setReviewQuestions(sortQuestionsAndOptions(data.questions));
        setLoadingReview(false);
        return;
      }
    } catch (_) {}

    // Fallback
    try {
      const { data: qData } = await supabase
        .from('questions')
        .select('*, options(*)')
        .eq('exam_id', examId)
        .order('order_num');

      const { data: aData } = await supabase
        .from('answers')
        .select('*')
        .eq('attempt_id', aid);

      const aMap: Record<string, string> = {};
      if (aData) {
        aData.forEach((a: any) => {
          aMap[a.question_id] = a.selected_option_id;
        });
      }

      if (qData) {
        const formatted = sortQuestionsAndOptions(qData).map((q: any) => ({
          id: q.id,
          text: q.text,
          marks: q.marks,
          order_num: q.order_num,
          selected_option_id: aMap[q.id] || null,
          options: q.options || [],
        }));
        setReviewQuestions(formatted);
      }
    } catch (e) {
      console.error('Failed to load review', e);
    }
    setLoadingReview(false);
  };

  const loadStudentRank = useCallback(
    async (targetAttemptId?: string) => {
      const aid = targetAttemptId || attempt?.id;
      if (!aid || !examId) return;
      setLoadingRank(true);
      try {
        // 1. Primary privacy-strict RPC: returns ONLY this student's own live rank
        const { data, error } = await supabase.rpc('get_student_rank', {
          p_attempt_id: aid,
        });

        if (!error && data) {
          if (data.hidden) {
            setRankHidden(true);
            setStudentRank(null);
          } else if (data.success && typeof data.rank === 'number') {
            setRankHidden(false);
            setStudentRank({
              rank: data.rank,
              totalParticipants: data.total_participants ?? data.rank,
            });
          }
          setLoadingRank(false);
          return;
        }

        // 2. Fallback if get_student_rank hasn't been created in Supabase yet:
        // extract ONLY this student's own rank and discard everything else
        const missingFn =
          error &&
          (error.code === '42883' ||
            error.code === 'PGRST202' ||
            error.message?.includes('get_student_rank'));
        if (missingFn) {
          const { data: lbData } = await supabase.rpc('get_exam_leaderboard', {
            p_exam_id: examId,
            p_limit: 500,
          });
          if (lbData?.hidden) {
            setRankHidden(true);
            setStudentRank(null);
          } else if (lbData?.success && Array.isArray(lbData.leaderboard)) {
            setRankHidden(false);
            const myEntry = lbData.leaderboard.find((e: any) => e.attempt_id === aid);
            if (myEntry) {
              setStudentRank({
                rank: myEntry.rank,
                totalParticipants: lbData.total_participants ?? lbData.leaderboard.length,
              });
            }
          }
        }
      } catch (err) {
        console.error('Failed to load student rank:', err);
      } finally {
        setLoadingRank(false);
      }
    },
    [attempt?.id, examId]
  );

  useEffect(() => {
    if (
      !attempt ||
      attempt.status === 'in_progress' ||
      !Boolean(exam?.show_leaderboard || exam?.skip_registration)
    ) {
      return;
    }

    loadStudentRank(attempt.id);

    const onVisibility = () => {
      if (!document.hidden) {
        loadStudentRank(attempt.id);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [attempt?.id, attempt?.status, exam?.show_leaderboard, exam?.skip_registration, loadStudentRank]);

  const toggleBookmark = (questionId: string) => {
    setBookmarks((prev) => {
      const next = { ...prev, [questionId]: !prev[questionId] };
      if (!next[questionId]) delete next[questionId];
      if (attempt?.id) {
        localStorage.setItem(`bookmarks_${attempt.id}`, JSON.stringify(next));
      }
      return next;
    });
  };

  // ─── Registration Form Validation (blur + submit + input clear) ───────────
  const validateField = (
    field: keyof FormErrors,
    overrides?: Partial<{
      fullName: string;
      studentType: StudentTrack;
      uniCode: string;
      seatNumber: string;
      phone: string;
    }>
  ): string | undefined => {
    const nameVal = (overrides?.fullName ?? fullName).trim();
    const track = overrides?.studentType ?? studentType;
    const codeDigits = extractDigits(overrides?.uniCode ?? uniCode);
    const seatDigits = extractDigits(overrides?.seatNumber ?? seatNumber);
    const phoneDigits = extractDigits(overrides?.phone ?? phone);

    if (field === 'fullName') {
      if (nameVal.length < 2) return 'يرجى إدخال الاسم الكامل (حرفين على الأقل).';
      return undefined;
    }
    if (field === 'uniCode' && track === 'ahleya') {
      if (codeDigits.length !== 9) return 'الكود الجامعي لطلاب الأهلية يجب أن يتكون من 9 أرقام بالضبط.';
      return undefined;
    }
    if (field === 'seatNumber' && track === 'hokomy') {
      if (seatDigits.length !== 7) return 'رقم الجلوس لطلاب حكومي يجب أن يتكون من 7 أرقام بالضبط.';
      return undefined;
    }
    if (field === 'phone') {
      if (phoneDigits.length !== 11) return 'رقم الواتساب مطلوب ويجب أن يتكون من 11 رقماً بالضبط.';
      return undefined;
    }
    return undefined;
  };

  const handleFieldBlur = (field: keyof FormErrors) => {
    setTouched((prev) => ({ ...prev, [field]: true }));
    const errMsg = validateField(field);
    setFormErrors((prev) => ({ ...prev, [field]: errMsg }));
  };

  const validateAllAndFocus = (): boolean => {
    const errors: FormErrors = {
      fullName: validateField('fullName'),
      uniCode: studentType === 'ahleya' ? validateField('uniCode') : undefined,
      seatNumber: studentType === 'hokomy' ? validateField('seatNumber') : undefined,
      phone: validateField('phone'),
    };

    setTouched({ fullName: true, uniCode: true, seatNumber: true, phone: true });
    setFormErrors(errors);

    if (errors.fullName) {
      fullNameRef.current?.focus();
      return false;
    }
    if (studentType === 'ahleya' && errors.uniCode) {
      uniCodeRef.current?.focus();
      return false;
    }
    if (studentType === 'hokomy' && errors.seatNumber) {
      seatNumberRef.current?.focus();
      return false;
    }
    if (errors.phone) {
      phoneRef.current?.focus();
      return false;
    }
    return true;
  };

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    setStartError('');
    if (!validateAllAndFocus()) return;

    setLoading(true);
    try {
      const { data, error } = await supabase.rpc('start_exam', {
        p_exam_id: examId,
        p_full_name: fullName.trim(),
        p_university_code: studentType === 'ahleya' ? uniCode : null,
        p_seat_number: studentType === 'hokomy' ? seatNumber : null,
        p_student_type: studentType,
        p_phone_number: phone,
      });
      if (error) throw error;
      if (!data?.success) throw new Error(data?.error || 'فشل بدء الامتحان.');

      setAttempt(data.attempt);
      localStorage.setItem(`attempt_${examId}`, data.attempt.id);
      localStorage.setItem(
        'student_info',
        JSON.stringify({ fullName: fullName.trim(), studentType, uniCode, seatNumber, phone })
      );

      if (data.attempt.status === 'in_progress') {
        localStorage.removeItem(`bookmarks_${data.attempt.id}`);
        setBookmarks({});
        await loadQuestions(data.attempt.id);
      } else if (Boolean(exam?.show_answers || exam?.skip_registration)) {
        await loadReviewData(data.attempt.id);
      }
    } catch (err: any) {
      setStartError(err.message || 'تعذر بدء الامتحان، يرجى التأكد من البيانات والمحاولة مرة أخرى.');
    }
    setLoading(false);
  };

  const handleAnswerSelect = (questionId: string, optionId: string) => {
    if (attempt?.status !== 'in_progress') return;
    setAnswers((prev) => {
      const next = { ...prev, [questionId]: optionId };
      try {
        localStorage.setItem(`answers_${attempt.id}`, JSON.stringify(next));
      } catch (_) {}
      return next;
    });
    pendingAnswersRef.current[questionId] = optionId;
    setPendingCount(Object.keys(pendingAnswersRef.current).length);
    flushPendingAnswers(attempt.id);
  };

  const handleSwitchStudent = () => {
    localStorage.removeItem(`attempt_${examId}`);
    setAttempt(null);
    setQuestions([]);
    setAnswers({});
    setReviewQuestions([]);
    setStudentRank(null);
    setRankHidden(false);
    setStartError('');
    if (exam?.skip_registration) {
      startDirectGuestExam(exam, true);
    }
  };

  const formatTime = (seconds: number) => {
    const safe = Math.max(0, seconds);
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = safe % 60;
    if (h > 0) {
      return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s
        .toString()
        .padStart(2, '0')}`;
    }
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  // ─── Loading Screen ────────────────────────────────────────────────────────
  if (loading && !attempt && !exam) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-slate-900 flex items-center justify-center transition-colors duration-200" dir="rtl">
        <div className="flex flex-col items-center gap-3 text-gray-500 dark:text-slate-400">
          <RefreshCw size={28} className="animate-spin text-blue-600" />
          <span className="text-base font-semibold">جاري تحميل الامتحان...</span>
        </div>
      </div>
    );
  }

  // ─── Fatal Exam Load Error (With Retry Button) ─────────────────────────────
  if (fatalError) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-slate-900 flex flex-col items-center justify-center p-4 transition-colors duration-200" dir="rtl">
        <div className="mb-4">
          <ThemeToggle showLabel />
        </div>
        <div className="bg-white dark:bg-slate-800 border border-red-200 dark:border-red-800 rounded-2xl p-8 text-center max-w-md w-full shadow-lg">
          <div className="w-12 h-12 rounded-full bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto mb-3">
            <AlertTriangle size={24} />
          </div>
          <p className="text-red-700 dark:text-red-300 font-semibold mb-5 leading-relaxed">{fatalError}</p>
          <button
            type="button"
            onClick={loadExam}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-sm transition shadow-sm cursor-pointer"
          >
            <RefreshCw size={16} />
            <span>إعادة المحاولة</span>
          </button>
        </div>
      </div>
    );
  }

  // ─── Direct Entry Loading Guard (when skip_registration is enabled) ─────────
  if (!attempt && exam?.skip_registration) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-slate-900 flex items-center justify-center transition-colors duration-200" dir="rtl">
        <div className="flex flex-col items-center gap-3 text-gray-500 dark:text-slate-400">
          <RefreshCw size={28} className="animate-spin text-blue-600" />
          <span className="text-base font-semibold">جاري الدخول إلى الامتحان مباشرة...</span>
        </div>
      </div>
    );
  }

  // ─── Registration Form ─────────────────────────────────────────────────────
  if (!attempt) {
    const showNameError = Boolean(touched.fullName && formErrors.fullName);
    const showUniError = Boolean(studentType === 'ahleya' && touched.uniCode && formErrors.uniCode);
    const showSeatError = Boolean(studentType === 'hokomy' && touched.seatNumber && formErrors.seatNumber);
    const showPhoneError = Boolean(touched.phone && formErrors.phone);

    return (
      <div
        className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-50 dark:from-slate-900 dark:to-slate-950 flex flex-col items-center justify-center p-4 transition-colors duration-200"
        dir="rtl"
      >
        <div className="w-full max-w-md flex justify-end mb-3">
          <ThemeToggle showLabel />
        </div>

        <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-xl w-full max-w-md p-6 sm:p-8 border border-gray-100 dark:border-slate-700 transition-colors duration-200">
          <div className="text-center mb-6">
            <h1 id={regHeadingId} className="text-2xl font-extrabold text-gray-800 dark:text-slate-100">
              {exam?.title}
            </h1>
            {exam?.instructions && (
              <p className="text-gray-500 dark:text-slate-400 mt-2 text-sm leading-relaxed">
                {exam.instructions}
              </p>
            )}
            <div className="mt-3 inline-flex items-center gap-2 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-100 dark:border-blue-900/50 text-xs font-semibold px-3 py-1.5 rounded-full">
              <Clock size={14} />
              <span>مدة الامتحان: {exam?.duration_minutes} دقيقة</span>
            </div>
          </div>

          {startError && (
            <div
              role="status"
              aria-live="polite"
              className="mb-4 p-3.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-xl text-sm flex items-start gap-2"
            >
              <AlertCircle size={18} className="shrink-0 mt-0.5" />
              <span>{startError}</span>
            </div>
          )}

          <form onSubmit={handleStart} noValidate aria-labelledby={regHeadingId} className="space-y-4">
            {/* Full Name (Mandatory) */}
            <div>
              <label htmlFor="student-fullname" className="block text-sm font-semibold text-gray-700 dark:text-slate-200 mb-1">
                الاسم الكامل <span className="text-red-500" aria-hidden="true">*</span>
              </label>
              <span id="fullname-hint" className="block text-xs text-gray-500 dark:text-slate-400 mb-1.5">
                اكتب اسمك ثلاثي أو رباعي بشكل واضح (إلزامي).
              </span>
              <input
                ref={fullNameRef}
                id="student-fullname"
                name="fullName"
                type="text"
                required
                autoComplete="name"
                enterKeyHint="next"
                aria-required="true"
                aria-invalid={showNameError}
                aria-describedby={showNameError ? 'fullname-hint fullname-error' : 'fullname-hint'}
                className={`w-full p-3 min-h-[48px] border rounded-xl focus:ring-2 focus:ring-blue-500 outline-none transition ${
                  showNameError
                    ? 'user-invalid-fallback border-red-500 bg-red-50/70 dark:bg-red-950/30 text-red-900 dark:text-red-200'
                    : 'border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-700/60 text-gray-800 dark:text-slate-100'
                }`}
                placeholder="مثال: أحمد محمد علي"
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value);
                  if (formErrors.fullName) {
                    setFormErrors((prev) => ({ ...prev, fullName: undefined }));
                  }
                }}
                onBlur={() => handleFieldBlur('fullName')}
              />
              {showNameError && (
                <p id="fullname-error" className="text-red-600 dark:text-red-400 text-xs mt-1.5 flex items-center gap-1 font-medium">
                  <AlertCircle size={13} aria-hidden="true" />
                  <span>{formErrors.fullName}</span>
                </p>
              )}
            </div>

            {/* Track Selection: أهلية (كود جامعي) vs حكومي (رقم جلوس) */}
            <fieldset className="border-0 p-0 m-0">
              <legend className="block text-sm font-semibold text-gray-700 dark:text-slate-200 mb-2">
                نوع الدراسة / الشعبة <span className="text-red-500" aria-hidden="true">*</span>
              </legend>
              <div className="grid grid-cols-2 gap-3">
                <label
                  htmlFor="track-ahleya"
                  className={`flex items-center gap-2.5 p-3 min-h-[48px] rounded-xl border-2 cursor-pointer transition ${
                    studentType === 'ahleya'
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-900 dark:text-blue-200 font-bold shadow-xs'
                      : 'border-gray-200 dark:border-slate-600 bg-white dark:bg-slate-700/40 text-gray-700 dark:text-slate-300 hover:border-blue-300'
                  }`}
                >
                  <input
                    id="track-ahleya"
                    type="radio"
                    name="studentType"
                    value="ahleya"
                    checked={studentType === 'ahleya'}
                    onChange={() => {
                      setStudentType('ahleya');
                      setFormErrors((prev) => ({ ...prev, seatNumber: undefined }));
                    }}
                    className="w-4 h-4 accent-blue-600 shrink-0"
                  />
                  <div className="text-right leading-tight">
                    <span className="block text-sm">أهلية</span>
                    <span className="block text-[11px] font-normal opacity-75">كود جامعي (9 أرقام)</span>
                  </div>
                </label>

                <label
                  htmlFor="track-hokomy"
                  className={`flex items-center gap-2.5 p-3 min-h-[48px] rounded-xl border-2 cursor-pointer transition ${
                    studentType === 'hokomy'
                      ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200 font-bold shadow-xs'
                      : 'border-gray-200 dark:border-slate-600 bg-white dark:bg-slate-700/40 text-gray-700 dark:text-slate-300 hover:border-emerald-300'
                  }`}
                >
                  <input
                    id="track-hokomy"
                    type="radio"
                    name="studentType"
                    value="hokomy"
                    checked={studentType === 'hokomy'}
                    onChange={() => {
                      setStudentType('hokomy');
                      setFormErrors((prev) => ({ ...prev, uniCode: undefined }));
                    }}
                    className="w-4 h-4 accent-emerald-600 shrink-0"
                  />
                  <div className="text-right leading-tight">
                    <span className="block text-sm">حكومي</span>
                    <span className="block text-[11px] font-normal opacity-75">رقم جلوس (7 أرقام)</span>
                  </div>
                </label>
              </div>
            </fieldset>

            {/* Identifier Input based on selected track */}
            {studentType === 'ahleya' ? (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="student-unicode" className="block text-sm font-semibold text-gray-700 dark:text-slate-200">
                    الكود الجامعي (أهلية) <span className="text-red-500" aria-hidden="true">*</span>
                  </label>
                  <span className="text-xs text-gray-400 dark:text-slate-400 font-mono" dir="ltr">
                    {uniCode.length} / 9
                  </span>
                </div>
                <span id="unicode-hint" className="block text-xs text-gray-500 dark:text-slate-400 mb-1.5">
                  أدخل الكود الجامعي المكون من 9 أرقام.
                </span>
                <input
                  ref={uniCodeRef}
                  id="student-unicode"
                  name="universityCode"
                  type="text"
                  inputMode="numeric"
                  pattern="\d{9}"
                  maxLength={9}
                  required
                  dir="ltr"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="next"
                  aria-required="true"
                  aria-invalid={showUniError}
                  aria-describedby={showUniError ? 'unicode-hint unicode-error' : 'unicode-hint'}
                  className={`w-full p-3 min-h-[48px] border rounded-xl font-mono text-left focus:ring-2 focus:ring-blue-500 outline-none transition ${
                    showUniError
                      ? 'user-invalid-fallback border-red-500 bg-red-50/70 dark:bg-red-950/30 text-red-900 dark:text-red-200'
                      : 'border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-700/60 text-gray-800 dark:text-slate-100'
                  }`}
                  placeholder="9 digits"
                  value={uniCode}
                  onChange={(e) => {
                    const val = extractDigits(e.target.value, 9);
                    setUniCode(val);
                    if (formErrors.uniCode) {
                      setFormErrors((prev) => ({ ...prev, uniCode: undefined }));
                    }
                  }}
                  onBlur={() => handleFieldBlur('uniCode')}
                />
                {showUniError && (
                  <p id="unicode-error" className="text-red-600 dark:text-red-400 text-xs mt-1.5 flex items-center gap-1 font-medium">
                    <AlertCircle size={13} aria-hidden="true" />
                    <span>{formErrors.uniCode}</span>
                  </p>
                )}
              </div>
            ) : (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="student-seatnumber" className="block text-sm font-semibold text-gray-700 dark:text-slate-200">
                    رقم الجلوس (حكومي) <span className="text-red-500" aria-hidden="true">*</span>
                  </label>
                  <span className="text-xs text-gray-400 dark:text-slate-400 font-mono" dir="ltr">
                    {seatNumber.length} / 7
                  </span>
                </div>
                <span id="seat-hint" className="block text-xs text-gray-500 dark:text-slate-400 mb-1.5">
                  أدخل رقم الجلوس المكون من 7 أرقام.
                </span>
                <input
                  ref={seatNumberRef}
                  id="student-seatnumber"
                  name="seatNumber"
                  type="text"
                  inputMode="numeric"
                  pattern="\d{7}"
                  maxLength={7}
                  required
                  dir="ltr"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="next"
                  aria-required="true"
                  aria-invalid={showSeatError}
                  aria-describedby={showSeatError ? 'seat-hint seat-error' : 'seat-hint'}
                  className={`w-full p-3 min-h-[48px] border rounded-xl font-mono text-left focus:ring-2 focus:ring-emerald-500 outline-none transition ${
                    showSeatError
                      ? 'user-invalid-fallback border-red-500 bg-red-50/70 dark:bg-red-950/30 text-red-900 dark:text-red-200'
                      : 'border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-700/60 text-gray-800 dark:text-slate-100'
                  }`}
                  placeholder="7 digits"
                  value={seatNumber}
                  onChange={(e) => {
                    const val = extractDigits(e.target.value, 7);
                    setSeatNumber(val);
                    if (formErrors.seatNumber) {
                      setFormErrors((prev) => ({ ...prev, seatNumber: undefined }));
                    }
                  }}
                  onBlur={() => handleFieldBlur('seatNumber')}
                />
                {showSeatError && (
                  <p id="seat-error" className="text-red-600 dark:text-red-400 text-xs mt-1.5 flex items-center gap-1 font-medium">
                    <AlertCircle size={13} aria-hidden="true" />
                    <span>{formErrors.seatNumber}</span>
                  </p>
                )}
              </div>
            )}

            {/* WhatsApp Number (Mandatory) */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="student-phone" className="block text-sm font-semibold text-gray-700 dark:text-slate-200">
                  رقم الواتساب <span className="text-red-500" aria-hidden="true">*</span>
                </label>
                <span className="text-xs text-gray-400 dark:text-slate-400 font-mono" dir="ltr">
                  {phone.length} / 11
                </span>
              </div>
              <span id="phone-hint" className="block text-xs text-gray-500 dark:text-slate-400 mb-1.5">
                إلزامي — أدخل رقم الواتساب المكون من 11 رقماً (مثال: 01012345678).
              </span>
              <input
                ref={phoneRef}
                id="student-phone"
                name="phone"
                type="tel"
                inputMode="numeric"
                pattern="\d{11}"
                maxLength={11}
                required
                dir="ltr"
                autoComplete="tel"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="done"
                aria-required="true"
                aria-invalid={showPhoneError}
                aria-describedby={showPhoneError ? 'phone-hint phone-error' : 'phone-hint'}
                className={`w-full p-3 min-h-[48px] border rounded-xl font-mono text-left focus:ring-2 focus:ring-blue-500 outline-none transition ${
                  showPhoneError
                    ? 'user-invalid-fallback border-red-500 bg-red-50/70 dark:bg-red-950/30 text-red-900 dark:text-red-200'
                    : 'border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-700/60 text-gray-800 dark:text-slate-100'
                }`}
                placeholder="01xxxxxxxxx (11 digits)"
                value={phone}
                onChange={(e) => {
                  const val = extractDigits(e.target.value, 11);
                  setPhone(val);
                  if (formErrors.phone) {
                    setFormErrors((prev) => ({ ...prev, phone: undefined }));
                  }
                }}
                onBlur={() => handleFieldBlur('phone')}
              />
              {showPhoneError && (
                <p id="phone-error" className="text-red-600 dark:text-red-400 text-xs mt-1.5 flex items-center gap-1 font-medium">
                  <AlertCircle size={13} aria-hidden="true" />
                  <span>{formErrors.phone}</span>
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[48px] bg-blue-600 hover:bg-blue-700 text-white py-3 rounded-xl font-bold text-base transition disabled:opacity-50 mt-2 shadow-sm cursor-pointer"
            >
              {loading ? 'جاري الدخول للامتحان...' : 'دخول وبدء الامتحان الآن'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // ─── Submitted / Expired Screen ────────────────────────────────────────────
  if (attempt.status !== 'in_progress') {
    const canShowResults = Boolean(exam?.show_results || exam?.skip_registration);
    const canShowAnswers = Boolean(exam?.show_answers || exam?.skip_registration);
    const hasScore = attempt.score !== null && attempt.score !== undefined;
    const percentage =
      hasScore && attempt.max_score > 0
        ? Math.round((attempt.score / attempt.max_score) * 100)
        : null;
    const showRankCard =
      Boolean(exam?.show_leaderboard || exam?.skip_registration) && !rankHidden;

    return (
      <div className="min-h-screen bg-gray-50 dark:bg-slate-900 flex flex-col items-center justify-center p-4 py-8 transition-colors duration-200" dir="rtl">
        <div className="w-full max-w-lg flex justify-end mb-3">
          <ThemeToggle showLabel />
        </div>

        <div className="bg-white dark:bg-slate-800 p-6 sm:p-8 rounded-2xl shadow-xl max-w-lg w-full text-center border border-gray-100 dark:border-slate-700 transition-colors duration-200">
          <div className="w-16 h-16 bg-green-100 dark:bg-green-950/60 text-green-600 dark:text-green-400 rounded-full flex items-center justify-center mx-auto mb-4 shadow-xs">
            <CheckCircle size={36} />
          </div>
          <h2 className="text-2xl font-bold mb-1 text-gray-800 dark:text-slate-100">
            تم تسليم الامتحان بنجاح
          </h2>
          <p className="text-sm font-semibold text-gray-400 dark:text-slate-400 mb-3 font-mono" dir="ltr">
            Exam Submitted Successfully
          </p>
          <p className="text-gray-600 dark:text-slate-300 mb-6 text-sm leading-relaxed">
            تم استلام وتسجيل جميع إجاباتك بنجاح في النظام.
          </p>

          {canShowResults && hasScore ? (
            <div className="bg-gradient-to-br from-blue-50 to-indigo-50 dark:from-slate-700/60 dark:to-slate-800/80 border border-blue-100 dark:border-slate-600 rounded-xl p-6 mb-5 text-center">
              <p className="text-sm font-bold text-blue-700 dark:text-blue-300 mb-1">الدرجة النهائية / Score</p>
              <div className="text-4xl font-extrabold text-blue-900 dark:text-blue-100 my-2">
                {attempt.score}{' '}
                <span className="text-xl text-blue-600 dark:text-blue-400 font-semibold">
                  / {attempt.max_score}
                </span>
              </div>
              <div className="flex items-center justify-center gap-2 flex-wrap mt-2">
                {percentage !== null && (
                  <span className="inline-block px-3 py-1 bg-blue-600 text-white text-sm font-bold rounded-full">
                    {percentage}%
                  </span>
                )}
                {showRankCard && studentRank && (
                  <span className="inline-flex items-center gap-1 px-3 py-1 bg-amber-500 text-white text-sm font-bold rounded-full">
                    <Trophy size={14} />
                    <span>المركز #{studentRank.rank} من {studentRank.totalParticipants}</span>
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3 mt-4 pt-4 border-t border-blue-200/60 dark:border-slate-600 text-xs text-gray-600 dark:text-slate-300">
                <div>
                  <span className="block font-bold text-gray-800 dark:text-slate-100 text-sm">
                    {attempt.answered_questions ?? '-'}
                  </span>
                  <span>الأسئلة المجاب عليها</span>
                </div>
                <div>
                  <span className="block font-bold text-gray-800 dark:text-slate-100 text-sm">
                    {attempt.unanswered_questions ?? '-'}
                  </span>
                  <span>لم تتم الإجابة</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-blue-50/70 dark:bg-blue-950/40 border border-blue-100 dark:border-blue-900/50 rounded-xl p-4 mb-5 text-sm text-blue-900 dark:text-blue-200 leading-relaxed font-medium">
              تم استلام إجاباتك بنجاح. سيتم مراجعة النتائج وإعلانها من قبل إدارة الامتحان.
            </div>
          )}

          {/* Review Exam Answers Button (Strictly controlled by admin show_answers toggle) */}
          {canShowAnswers && (
            <div className="mb-4">
              <button
                type="button"
                onClick={() => {
                  loadReviewData(attempt?.id);
                  setShowReviewModal(true);
                }}
                className="w-full min-h-[48px] bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white font-bold py-3 px-4 rounded-xl shadow-md transition flex items-center justify-center gap-2 text-sm cursor-pointer"
              >
                <BookOpen size={18} />
                <span>مراجعة ورقة الامتحان وأخطائي (Review Exam)</span>
              </button>
            </div>
          )}

          {/* Student's Own Live Rank Card (Never shows other students) */}
          {showRankCard && (
            <div className="mb-5 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 rounded-xl p-4 text-right">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <Trophy size={18} className="text-amber-600 dark:text-amber-400" />
                  <h3 className="font-bold text-sm text-amber-950 dark:text-amber-200">
                    ترتيبك بين الممتحنين
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => loadStudentRank(attempt.id)}
                  disabled={loadingRank}
                  className="inline-flex items-center gap-1 text-xs font-bold text-amber-700 dark:text-amber-300 hover:underline disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw size={13} className={loadingRank ? 'animate-spin' : ''} />
                  <span>{loadingRank ? 'جاري التحديث...' : 'تحديث الترتيب'}</span>
                </button>
              </div>

              {loadingRank && !studentRank ? (
                <p className="text-xs text-amber-700/80 dark:text-amber-300/80 text-center py-2">
                  جاري حساب ترتيبك الفعلي...
                </p>
              ) : studentRank ? (
                <div className="bg-white/90 dark:bg-slate-800/90 border border-amber-200/80 dark:border-slate-700 rounded-xl p-4 text-center">
                  <div className="flex items-center justify-center gap-2.5 mb-1">
                    <span className="text-2xl leading-none">
                      {studentRank.rank === 1
                        ? '🥇'
                        : studentRank.rank === 2
                        ? '🥈'
                        : studentRank.rank === 3
                        ? '🥉'
                        : '🏆'}
                    </span>
                    <span className="text-2xl font-extrabold text-amber-700 dark:text-amber-300">
                      المركز #{studentRank.rank}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-gray-600 dark:text-slate-300">
                    من إجمالي{' '}
                    <strong className="text-gray-900 dark:text-slate-100">
                      {studentRank.totalParticipants}
                    </strong>{' '}
                    ممتحن سلموا الامتحان حتى الآن
                  </p>
                  <p className="text-[11px] text-gray-400 dark:text-slate-400 mt-2">
                    يتحدث ترتيبك تلقائياً مع تسليم باقي الطلبة (وفق أعلى درجة ثم الأسبق تسليماً).
                  </p>
                </div>
              ) : (
                <p className="text-xs text-amber-700/80 dark:text-amber-300/80 text-center py-2">
                  لم يتم احتساب الترتيب بعد.
                </p>
              )}
            </div>
          )}

          <div className="pt-4 border-t border-gray-100 dark:border-slate-700 flex items-center justify-between text-xs text-gray-400 dark:text-slate-400 flex-wrap gap-2">
            <span>الامتحان: {exam?.title}</span>
            <span>الطالب: {fullName || (exam?.skip_registration ? 'طالب زائر' : '-')}</span>
          </div>

          <button
            type="button"
            onClick={handleSwitchStudent}
            className="mt-4 inline-flex items-center gap-1.5 text-xs text-gray-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition cursor-pointer"
          >
            <LogOut size={13} />
            <span>
              {exam?.skip_registration
                ? 'بدء محاولة جديدة لطالب آخر على هذا الجهاز'
                : 'دخول بحساب طالب آخر على هذا الجهاز'}
            </span>
          </button>
        </div>

        {/* Full Exam Review Modal (Native <dialog>) */}
        <ModalDialog
          open={canShowAnswers && showReviewModal}
          onClose={() => setShowReviewModal(false)}
          titleId={reviewDialogTitleId}
          dir="rtl"
          lightDismiss
          maxWidthClass="max-w-3xl"
        >
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-h-[90vh] flex flex-col overflow-hidden border border-gray-200 dark:border-slate-700 text-right transition-colors duration-200">
            <div className="p-4 sm:p-5 border-b border-gray-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/90 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 flex items-center justify-center shrink-0">
                  <BookOpen size={20} />
                </div>
                <div>
                  <h1 id={reviewDialogTitleId} className="font-bold text-base sm:text-lg text-gray-800 dark:text-slate-100">
                    مراجعة ورقة الامتحان: {exam?.title}
                  </h1>
                  <p className="text-xs text-gray-500 dark:text-slate-400">
                    الطالب: {fullName || '-'}{' '}
                    {canShowResults && attempt.score !== null && `| النتيجة: ${attempt.score} / ${attempt.max_score}`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <ThemeToggle />
                <button
                  type="button"
                  onClick={() => setShowReviewModal(false)}
                  aria-label="إغلاق المراجعة"
                  className="p-2 text-gray-400 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-200 hover:bg-gray-200 dark:hover:bg-slate-700 rounded-xl transition cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            <div className="px-4 py-2.5 bg-white dark:bg-slate-800 border-b border-gray-100 dark:border-slate-700 flex items-center gap-2 flex-wrap text-xs font-bold">
              <span className="text-gray-400 dark:text-slate-400 ml-1">عرض:</span>
              <button
                type="button"
                onClick={() => setReviewFilter('all')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  reviewFilter === 'all'
                    ? 'bg-purple-600 text-white shadow-xs'
                    : 'bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-slate-300 hover:bg-gray-200 dark:hover:bg-slate-600'
                }`}
              >
                جميع الأسئلة ({reviewQuestions.length})
              </button>
              <button
                type="button"
                onClick={() => setReviewFilter('mistakes')}
                className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1 cursor-pointer ${
                  reviewFilter === 'mistakes'
                    ? 'bg-red-600 text-white shadow-xs'
                    : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/70 border border-red-200 dark:border-red-900/60'
                }`}
              >
                <XCircle size={13} />
                <span>
                  الأسئلة الخاطئة (
                  {
                    reviewQuestions.filter(
                      (q) => q.is_correct === false || (!q.selected_option_id && q.correct_option_id)
                    ).length
                  }
                  )
                </span>
              </button>
              <button
                type="button"
                onClick={() => setReviewFilter('correct')}
                className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1 cursor-pointer ${
                  reviewFilter === 'correct'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-900/60'
                }`}
              >
                <CheckCircle2 size={13} />
                <span>
                  الإجابات الصحيحة ({reviewQuestions.filter((q) => q.is_correct === true).length})
                </span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-slate-50/50 dark:bg-slate-900/50">
              {loadingReview ? (
                <div className="py-12 text-center text-gray-500 dark:text-slate-400 font-semibold text-sm flex flex-col items-center justify-center gap-2">
                  <RefreshCw size={24} className="animate-spin text-purple-600" />
                  <span>جاري تحميل ورقة الإجابات النموذجية...</span>
                </div>
              ) : reviewQuestions.length === 0 ? (
                <div className="py-12 text-center text-gray-400 dark:text-slate-500 text-sm">
                  لا توجد أسئلة متوفرة للمراجعة حالياً.
                </div>
              ) : (
                reviewQuestions
                  .filter((q) => {
                    if (reviewFilter === 'mistakes')
                      return q.is_correct === false || (!q.selected_option_id && q.correct_option_id);
                    if (reviewFilter === 'correct') return q.is_correct === true;
                    return true;
                  })
                  .map((q, idx) => {
                    const hasCorrectKey = q.correct_option_id !== undefined && q.correct_option_id !== null;
                    const isStudentCorrect = q.is_correct === true;
                    const isUnanswered = !q.selected_option_id;

                    return (
                      <div
                        key={q.id}
                        className={`bg-white dark:bg-slate-800 rounded-xl p-5 border-2 shadow-xs transition-all ${
                          !hasCorrectKey
                            ? 'border-gray-200 dark:border-slate-700'
                            : isStudentCorrect
                            ? 'border-emerald-300 dark:border-emerald-700/80'
                            : 'border-red-300 dark:border-red-700/80'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3 mb-3 pb-2 border-b border-gray-100 dark:border-slate-700 flex-wrap">
                          <div className="flex items-center gap-2">
                            <span className="w-7 h-7 bg-slate-800 dark:bg-slate-700 text-white text-xs font-bold rounded-lg flex items-center justify-center shrink-0">
                              {q.order_num !== undefined ? q.order_num + 1 : idx + 1}
                            </span>
                            <span className="text-xs text-gray-400 dark:text-slate-400 font-semibold">
                              ({q.marks ?? 1} درجة)
                            </span>
                          </div>
                          <div>
                            {hasCorrectKey ? (
                              isStudentCorrect ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-full text-xs font-bold">
                                  <CheckCircle2 size={13} />
                                  <span>إجابة صحيحة (+{q.marks ?? 1})</span>
                                </span>
                              ) : isUnanswered ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-slate-300 border border-gray-300 dark:border-slate-600 rounded-full text-xs font-bold">
                                  <AlertCircle size={13} />
                                  <span>لم تتم الإجابة (0)</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800 rounded-full text-xs font-bold">
                                  <XCircle size={13} />
                                  <span>إجابة خاطئة (0)</span>
                                </span>
                              )
                            ) : (
                              <span className="text-xs text-gray-400 dark:text-slate-400">سؤال {idx + 1}</span>
                            )}
                          </div>
                        </div>

                        <p className="text-gray-900 dark:text-slate-100 font-semibold text-base mb-4 leading-relaxed whitespace-pre-line">
                          {q.text}
                        </p>

                        <div className="space-y-2.5">
                          {q.options?.map((opt: any) => {
                            const isStudentPick = q.selected_option_id === opt.id;
                            const isCorrectOpt = q.correct_option_id === opt.id;

                            let optStyle =
                              'border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-200';
                            let badge = null;

                            if (hasCorrectKey) {
                              if (isCorrectOpt && isStudentPick) {
                                optStyle =
                                  'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-200 font-semibold';
                                badge = (
                                  <span className="mr-auto inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/60 px-2 py-0.5 rounded-md">
                                    <CheckCircle2 size={12} />
                                    <span>إجابتك (صحيحة)</span>
                                  </span>
                                );
                              } else if (isCorrectOpt && !isStudentPick) {
                                optStyle =
                                  'border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 font-semibold';
                                badge = (
                                  <span className="mr-auto inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/60 px-2 py-0.5 rounded-md">
                                    <CheckCircle2 size={12} />
                                    <span>الإجابة الصحيحة</span>
                                  </span>
                                );
                              } else if (isStudentPick && !isCorrectOpt) {
                                optStyle =
                                  'border-red-400 bg-red-50/70 dark:bg-red-950/40 text-red-950 dark:text-red-200 font-semibold';
                                badge = (
                                  <span className="mr-auto inline-flex items-center gap-1 text-[11px] font-bold text-red-700 dark:text-red-300 bg-red-100 dark:bg-red-900/60 px-2 py-0.5 rounded-md">
                                    <XCircle size={12} />
                                    <span>إجابتك (خاطئة)</span>
                                  </span>
                                );
                              }
                            } else if (isStudentPick) {
                              optStyle =
                                'border-blue-400 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200 font-semibold';
                              badge = (
                                <span className="mr-auto text-[11px] font-bold text-blue-700 dark:text-blue-300">
                                  إجابتك المسجلة
                                </span>
                              );
                            }

                            return (
                              <div
                                key={opt.id}
                                className={`flex items-center gap-3 p-3.5 border-2 rounded-xl text-sm transition-all ${optStyle}`}
                              >
                                <span className="shrink-0 w-5 h-5 rounded-full border-2 flex items-center justify-center text-xs font-bold">
                                  {isCorrectOpt ? '✓' : isStudentPick ? '✕' : '•'}
                                </span>
                                <span className="flex-1">{opt.text}</span>
                                {badge}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
              )}
            </div>

            <div className="p-4 border-t border-gray-100 dark:border-slate-700 bg-white dark:bg-slate-800 flex items-center justify-between">
              <span className="text-xs text-gray-400 dark:text-slate-400">
                مراجعة الأخطاء والإجابات النموذجية
              </span>
              <button
                type="button"
                onClick={() => setShowReviewModal(false)}
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600 text-white rounded-xl text-xs font-bold transition cursor-pointer"
              >
                إغلاق المراجعة
              </button>
            </div>
          </div>
        </ModalDialog>
      </div>
    );
  }

  // ─── Active Exam Page ──────────────────────────────────────────────────────
  const currentQuestion = questions[currentIndex];
  const answeredCount = Object.keys(answers).length;
  const bookmarkedCount = Object.keys(bookmarks).length;
  const totalQuestions = questions.length;
  const unansweredCount = Math.max(0, totalQuestions - answeredCount);

  return (
    <div
      className="exam-protected-root min-h-screen bg-gray-50 dark:bg-slate-900 text-gray-900 dark:text-slate-100 flex flex-col select-none transition-colors duration-200"
      dir="ltr"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Calm Synchronous 0ms Pre-Capture Curtain (toggled directly via html.exam-curtain-active, no scary alerts) */}
      <div
        className="exam-curtain-overlay fixed inset-0 z-50 bg-slate-950 text-white flex-col items-center justify-center p-6 text-center select-none"
        dir="rtl"
      >
        <div className="w-16 h-16 rounded-2xl bg-slate-800/90 border border-slate-700 text-slate-300 flex items-center justify-center mb-4">
          <EyeOff size={32} />
        </div>
        <h2 className="text-xl font-bold text-slate-100 mb-2">
          تم إخفاء الأسئلة مؤقتاً
        </h2>
        <p className="text-sm text-slate-400 max-w-sm leading-relaxed mb-6">
          أبقِ التركيز والمؤشر داخل نافذة الامتحان لإظهار الأسئلة ومتابعة الحل.
        </p>
        <button
          type="button"
          onClick={dismissCurtain}
          className="px-6 py-2.5 min-h-[44px] bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-sm transition shadow-md cursor-pointer"
        >
          متابعة الامتحان
        </button>
      </div>

      <div className="exam-protected-surface flex-1 flex flex-col">
      {/* Header */}
      <header className="bg-white dark:bg-slate-800 shadow-sm sticky top-0 z-20 border-b border-gray-100 dark:border-slate-700 transition-colors duration-200">
        <div className="w-full px-4 md:px-8 py-3 flex justify-between items-center gap-3 flex-wrap">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <h1 className="font-bold text-base sm:text-lg text-gray-800 dark:text-slate-100 truncate">
              {exam?.title}
            </h1>
            {syncStatus === 'saving' && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 rounded-full shrink-0">
                <RefreshCw size={11} className="animate-spin" />
                Saving...
              </span>
            )}
            {syncStatus === 'saved' && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 rounded-full shrink-0">
                <Check size={11} />
                Saved
              </span>
            )}
            {syncStatus === 'error' && (
              <button
                type="button"
                onClick={() => flushPendingAnswers(attempt.id)}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/70 border border-amber-300 dark:border-amber-800 px-2.5 py-0.5 rounded-full shrink-0 cursor-pointer"
                title="إعادة مزامنة الإجابات غير المحفوظة"
              >
                <WifiOff size={11} />
                <span>{pendingCount} unsynced — Retry</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle />
            <div
              className={`flex items-center gap-2 font-mono text-sm sm:text-base font-bold px-3 py-1.5 rounded-lg ${
                timeLeft !== null && timeLeft < 300
                  ? 'bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800'
                  : 'bg-gray-100 dark:bg-slate-700 text-gray-700 dark:text-slate-200'
              }`}
            >
              <Clock size={16} />
              <span>{timeLeft !== null ? formatTime(timeLeft) : '--:--'}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                showSubmitConfirmRef.current = true;
                setSubmitError('');
                setShowSubmitConfirm(true);
              }}
              disabled={loading}
              className="bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-lg font-bold text-sm transition shadow-sm disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <span>{loading ? 'Submitting...' : 'Submit Exam'}</span>
            </button>
          </div>
        </div>

        {/* Submit Error Banner */}
        {submitError && (
          <div
            role="status"
            aria-live="polite"
            className="bg-red-50 dark:bg-red-950/60 border-t border-red-200 dark:border-red-800 px-4 py-2 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2"
            dir="rtl"
          >
            <span className="font-semibold">{submitError}</span>
            <button
              type="button"
              onClick={() => executeSubmitExam('manual')}
              className="px-3 py-1 bg-red-600 text-white rounded-lg font-bold shrink-0 cursor-pointer"
            >
              إعادة التسليم
            </button>
          </div>
        )}

        {/* Progress bar */}
        <div className="w-full bg-gray-100 dark:bg-slate-700 h-1.5">
          <div
            className="bg-blue-500 h-1.5 transition-all duration-300"
            style={{
              width: `${totalQuestions > 0 ? ((currentIndex + 1) / totalQuestions) * 100 : 0}%`,
            }}
          />
        </div>
      </header>

      {/* Question navigator dots */}
      <div className="bg-white dark:bg-slate-800 border-b border-gray-100 dark:border-slate-700 py-3 px-4 overflow-x-auto transition-colors duration-200">
        <div className="flex gap-1.5 max-w-3xl mx-auto justify-center flex-wrap">
          {questions.map((q, i) => {
            const isCurrent = i === currentIndex;
            const isAnswered = !!answers[q.id];
            const isBookmarked = !!bookmarks[q.id];
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => setCurrentIndex(i)}
                className={`relative w-8 h-8 rounded-full text-xs font-bold transition-all border-2 flex items-center justify-center cursor-pointer ${
                  isCurrent
                    ? 'bg-blue-600 text-white border-blue-600 scale-110 shadow-sm'
                    : isBookmarked
                    ? 'bg-amber-500 text-white border-amber-600 ring-2 ring-amber-200 dark:ring-amber-900'
                    : isAnswered
                    ? 'bg-green-500 text-white border-green-500'
                    : 'bg-white dark:bg-slate-700 text-gray-500 dark:text-slate-300 border-gray-300 dark:border-slate-600 hover:border-blue-400'
                }`}
                title={`Question ${i + 1}${isBookmarked ? ' • Bookmarked' : ''}${
                  isAnswered ? ' • Answered' : ''
                }`}
              >
                {i + 1}
                {isBookmarked && isCurrent && (
                  <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-amber-300 rounded-full border border-white dark:border-slate-800" />
                )}
                {isBookmarked && isAnswered && !isCurrent && (
                  <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-emerald-300 rounded-full border border-white dark:border-slate-800" />
                )}
              </button>
            );
          })}
        </div>
        <div className="flex items-center justify-center gap-4 text-xs text-gray-500 dark:text-slate-400 mt-2.5 flex-wrap">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-green-500" />
            <span>
              Answered: <strong className="text-gray-700 dark:text-slate-200">{answeredCount}</strong>
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
            <span>
              Bookmarked: <strong className="text-gray-700 dark:text-slate-200">{bookmarkedCount}</strong>
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-gray-300 dark:bg-slate-600 border border-gray-400 dark:border-slate-500" />
            <span>
              Remaining: <strong className="text-gray-700 dark:text-slate-200">{unansweredCount}</strong>
            </span>
          </span>
        </div>
      </div>

      {/* Main question area */}
      <main className="flex-1 flex flex-col max-w-3xl w-full mx-auto px-4 py-6">
        {totalQuestions === 0 ? (
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-gray-100 dark:border-slate-700 p-8 text-center my-auto transition-colors duration-200" dir="rtl">
            <div className="w-12 h-12 bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 rounded-full flex items-center justify-center mx-auto mb-3">
              <RefreshCw size={24} className="animate-spin text-amber-600 dark:text-amber-400" />
            </div>
            <h2 className="text-base font-bold text-gray-800 dark:text-slate-100 mb-1">
              جاري تحميل أسئلة الامتحان...
            </h2>
            <p className="text-xs text-gray-500 dark:text-slate-400 mb-4">
              إذا استمر هذا لبضع ثوانٍ بسبب ضعف الاتصال، اضغط أدناه لتحميل الأسئلة فوراً:
            </p>
            <button
              type="button"
              onClick={() => attempt?.id && loadQuestions(attempt.id)}
              className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs shadow-md transition inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw size={14} />
              <span>إعادة تحميل الأسئلة الآن</span>
            </button>
          </div>
        ) : currentQuestion ? (
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-gray-100 dark:border-slate-700 p-6 flex-1 transition-colors duration-200">
            <div className="flex items-center justify-between gap-3 mb-4 pb-3 border-b border-gray-100 dark:border-slate-700 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-gray-400 dark:text-slate-400">
                  Question {currentIndex + 1} of {totalQuestions}
                </span>
                {answers[currentQuestion.id] && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800">
                    <CheckCircle2 size={12} />
                    Answered
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => toggleBookmark(currentQuestion.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                  bookmarks[currentQuestion.id]
                    ? 'bg-amber-500 text-white border-amber-600 shadow-xs hover:bg-amber-600'
                    : 'bg-white dark:bg-slate-700 text-gray-700 dark:text-slate-200 border-gray-200 dark:border-slate-600 hover:bg-amber-50 dark:hover:bg-slate-600 hover:text-amber-700 dark:hover:text-amber-300'
                }`}
              >
                <Bookmark
                  size={14}
                  className={bookmarks[currentQuestion.id] ? 'fill-white text-white' : 'text-amber-500'}
                />
                <span>Bookmark / علامة مرجعية</span>
              </button>
            </div>

            <div className="flex items-start gap-3.5 mb-6">
              <span className="shrink-0 w-9 h-9 bg-blue-600 text-white rounded-full flex items-center justify-center font-bold text-sm shadow-sm mt-1">
                {currentIndex + 1}
              </span>
              <div className="flex-1 p-4 bg-slate-50/80 dark:bg-slate-700/50 border border-slate-200 dark:border-slate-600 rounded-xl shadow-xs">
                <h2 className="text-gray-900 dark:text-slate-100 font-semibold text-lg leading-relaxed whitespace-pre-line">
                  {currentQuestion.text}
                </h2>
              </div>
            </div>

            <div className="space-y-3">
              {currentQuestion.options?.map((opt: any) => {
                const isSelected = answers[currentQuestion.id] === opt.id;
                return (
                  <label
                    key={opt.id}
                    className={`relative flex items-center gap-3 p-4 min-h-[52px] border-2 rounded-xl cursor-pointer transition-all ${
                      isSelected
                        ? 'border-blue-500 dark:border-blue-400 bg-blue-50 dark:bg-blue-950/40 shadow-sm'
                        : 'border-gray-200 dark:border-slate-700 hover:border-blue-300 dark:hover:border-blue-500 hover:bg-gray-50 dark:hover:bg-slate-700/40 bg-white dark:bg-slate-800'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-all ${
                        isSelected
                          ? 'border-blue-600 dark:border-blue-400 bg-blue-600 dark:bg-blue-500'
                          : 'border-gray-400 dark:border-slate-500'
                      }`}
                    >
                      {isSelected && <div className="w-2 h-2 rounded-full bg-white" />}
                    </div>
                    <input
                      type="radio"
                      name={`q-${currentQuestion.id}`}
                      value={opt.id}
                      checked={isSelected}
                      onChange={() => handleAnswerSelect(currentQuestion.id, opt.id)}
                      className="sr-only"
                    />
                    <span className="text-gray-700 dark:text-slate-200 text-base">{opt.text}</span>
                    {isSelected && (
                      <CheckCircle2 size={18} className="text-blue-500 dark:text-blue-400 ml-auto shrink-0" />
                    )}
                  </label>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Navigation buttons */}
        <div className="flex items-center justify-between mt-5 gap-3">
          <button
            type="button"
            onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
            disabled={currentIndex === 0}
            className="flex items-center gap-2 px-6 py-2.5 min-h-[48px] bg-white dark:bg-slate-800 border-2 border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-300 font-semibold rounded-xl hover:border-blue-400 hover:text-blue-600 dark:hover:text-blue-400 transition disabled:opacity-40 disabled:cursor-not-allowed shadow-xs cursor-pointer"
          >
            <ChevronLeft size={20} />
            Previous
          </button>

          <span className="text-sm text-gray-400 dark:text-slate-400 font-medium">
            Question {currentIndex + 1} of {totalQuestions}
          </span>

          <button
            type="button"
            onClick={() => setCurrentIndex((i) => Math.min(totalQuestions - 1, i + 1))}
            disabled={currentIndex >= totalQuestions - 1}
            className="flex items-center gap-2 px-6 py-2.5 min-h-[48px] bg-blue-600 text-white font-semibold rounded-xl hover:bg-blue-700 transition disabled:opacity-40 disabled:cursor-not-allowed shadow-sm cursor-pointer"
          >
            Next
            <ChevronRight size={20} />
          </button>
        </div>
      </main>
      </div>

      {/* Safe In-Page Submit Confirmation Dialog */}
      <ModalDialog
        open={showSubmitConfirm}
        onClose={() => setShowSubmitConfirm(false)}
        titleId={submitDialogTitleId}
        dir="rtl"
        maxWidthClass="max-w-md"
      >
        <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-gray-200 dark:border-slate-700 p-6 text-right">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-11 h-11 rounded-xl bg-green-100 dark:bg-green-950/60 text-green-600 dark:text-green-400 flex items-center justify-center shrink-0">
              <Send size={20} />
            </div>
            <div>
              <h1 id={submitDialogTitleId} className="text-lg font-bold text-gray-900 dark:text-slate-100">
                تأكيد تسليم الامتحان
              </h1>
              <p className="text-xs text-gray-500 dark:text-slate-400">
                لا يمكنك تعديل إجاباتك بعد الضغط على تسليم نهائي.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 mb-4 text-center text-xs">
            <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/50 rounded-xl p-2.5">
              <span className="block text-lg font-extrabold text-emerald-700 dark:text-emerald-300">
                {answeredCount}
              </span>
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">تمت الإجابة</span>
            </div>
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/50 rounded-xl p-2.5">
              <span className="block text-lg font-extrabold text-amber-700 dark:text-amber-300">
                {bookmarkedCount}
              </span>
              <span className="text-amber-700 dark:text-amber-400 font-semibold">علامة مرجعية</span>
            </div>
            <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 rounded-xl p-2.5">
              <span className="block text-lg font-extrabold text-red-700 dark:text-red-300">
                {unansweredCount}
              </span>
              <span className="text-red-700 dark:text-red-400 font-semibold">بدون إجابة</span>
            </div>
          </div>

          {unansweredCount > 0 && (
            <div className="mb-4 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 font-semibold flex items-center gap-2">
              <AlertTriangle size={16} className="shrink-0" />
              <span>تنبيه: يوجد {unansweredCount} سؤال لم تقم بالإجابة عنه بعد!</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              autoFocus
              onClick={() => setShowSubmitConfirm(false)}
              className="px-4 py-2.5 min-h-[44px] rounded-xl border border-gray-300 dark:border-slate-600 text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700 text-sm font-bold transition cursor-pointer"
            >
              العودة للامتحان
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => executeSubmitExam('manual')}
              className="px-5 py-2.5 min-h-[44px] rounded-xl bg-green-600 hover:bg-green-700 text-white text-sm font-bold transition shadow-sm disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'جاري التسليم...' : 'تأكيد التسليم النهائي'}
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
