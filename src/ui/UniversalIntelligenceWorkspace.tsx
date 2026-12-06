import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ExternalLink,
  FilePlus2,
  Mic,
  MicOff,
  Play,
  ShieldCheck,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import {
  executeUniversalToolAction,
  fetchUniversalStatus,
  fileToUniversalPayload,
  runUniversalHackathonDemo,
  runUniversalStream,
  type UniversalProcessResult,
  type UniversalStageItem,
  type UniversalStatusResponse,
  type UploadedUniversalFilePayload,
} from '../agents/universalClient';
import type {
  AuthUser,
  DocumentIndexRecord,
  LocaleCode,
  ProfileAttribute,
} from '../domain/schemas';
import { isSafeHttpUrl } from '../engine/continuity';
import {
  isSpeechSynthesisSupported,
  isVoiceSearchSupported,
  speakText,
  startVoiceSearch,
  stopSpeaking,
} from './VoiceAndSpeech';
import { Button } from './primitives/Button';
import { StatusBadge } from './primitives/StatusBadge';

interface UniversalIntelligenceWorkspaceProps {
  locale: LocaleCode;
  attributes: ProfileAttribute[];
  documents: DocumentIndexRecord[];
  syncSubjectId: string;
  currentUser: AuthUser | null;
  authToken: string | null;
  onOpenDetail: (opportunityId: string) => void;
  onToast: (message: string) => void;
}

export function UniversalIntelligenceWorkspace({
  locale,
  attributes,
  documents,
  syncSubjectId,
  authToken,
  onOpenDetail,
  onToast,
}: UniversalIntelligenceWorkspaceProps) {
  const [statusInfo, setStatusInfo] = useState<UniversalStatusResponse | null>(null);
  const [textInput, setTextInput] = useState('');
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [files, setFiles] = useState<UploadedUniversalFilePayload[]>([]);
  const [audioPayload, setAudioPayload] = useState<UploadedUniversalFilePayload | undefined>(undefined);
  const [docConsent, setDocConsent] = useState(false);
  const [aiConsent, setAiConsent] = useState(true);
  const [persistConsent, setPersistConsent] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [liveStages, setLiveStages] = useState<UniversalStageItem[]>([]);
  const [result, setResult] = useState<UniversalProcessResult | null>(null);
  const [demoHeader, setDemoHeader] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [recordingAudio, setRecordingAudio] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [pendingConfirmAction, setPendingConfirmAction] = useState<{
    actionId: string;
    title: string;
    toolName: string;
    toolArgs: Record<string, unknown>;
  } | null>(null);
  const [actionOutputs, setActionOutputs] = useState<Record<string, string>>({});

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stopVoiceRef = useRef<(() => void) | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);

  const voiceSupported = useMemo(() => isVoiceSearchSupported(), []);
  const ttsSupported = useMemo(() => isSpeechSynthesisSupported(), []);
  const audioRecordingSupported =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined';

  useEffect(() => {
    let active = true;
    void fetchUniversalStatus(true).then((info) => {
      if (active) setStatusInfo(info);
    });
    return () => {
      active = false;
      stopVoiceRef.current?.();
      stopSpeaking();
    };
  }, []);

  const buildScrubbedProfile = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const a of attributes) out[a.key] = a.value;
    out.availableDocTypes = Array.from(new Set(documents.map((d) => d.docType)));
    return out;
  };

  const handleFilePick = async (selected: FileList | null) => {
    if (!selected) return;
    setErrorMsg(null);
    const next: UploadedUniversalFilePayload[] = [...files];
    for (const f of Array.from(selected)) {
      if (next.length >= 6) {
        setErrorMsg('Maximum 6 files per multimodal request.');
        break;
      }
      try {
        next.push(await fileToUniversalPayload(f));
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to read file.');
      }
    }
    setFiles(next);
  };

  const handleVoiceToggle = () => {
    if (listening) {
      stopVoiceRef.current?.();
      setListening(false);
      return;
    }
    setListening(true);
    stopVoiceRef.current = startVoiceSearch(
      locale,
      (transcript) => setVoiceTranscript((prev) => [prev, transcript].filter(Boolean).join(' ')),
      () => setListening(false),
      (msg) => setErrorMsg(msg),
    );
  };

  const handleToggleAudioRecorder = async () => {
    if (recordingAudio) {
      mediaRecorderRef.current?.stop();
      setRecordingAudio(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (evt) => {
        if (evt.data.size > 0) chunks.push(evt.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result ?? '');
          const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1]! : dataUrl;
          setAudioPayload({
            name: 'voice_note.webm',
            mimeType: blob.type || 'audio/webm',
            base64: b64,
            byteSize: blob.size,
          });
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordingAudio(true);
    } catch {
      setErrorMsg('Microphone permission denied or unavailable.');
    }
  };

  const handleProcess = async () => {
    if (!textInput.trim() && !voiceTranscript.trim() && files.length === 0 && !audioPayload) {
      setErrorMsg('Enter text, record voice, or upload an image/PDF/DOCX document first.');
      return;
    }
    if (files.length > 0 && !docConsent) {
      setErrorMsg('Please grant document matching permission above before analyzing uploaded files.');
      return;
    }

    setErrorMsg(null);
    setDemoHeader(null);
    setProcessing(true);
    setLiveStages([]);

    try {
      const outcome = await runUniversalStream({
        text: textInput,
        voiceTranscript,
        audio: audioPayload,
        files,
        language: locale,
        documentConsentGranted: docConsent,
        aiConsentGranted: aiConsent,
        persistSession: persistConsent,
        scrubbedProfile: buildScrubbedProfile(),
        syncSubjectId,
        authToken,
        onStageEvent: (evt) => {
          setLiveStages((prev) => {
            const others = prev.filter((s) => s.agentName !== evt.agentName);
            return [
              ...others,
              {
                stageOrder: evt.stageOrder,
                agentName: evt.agentName,
                status: evt.status,
                label: evt.label,
                summary: evt.detail,
              },
            ].sort((a, b) => a.stageOrder - b.stageOrder);
          });
        },
      });
      setResult(outcome);
      if (ttsSupported && outcome.finalSynthesis) {
        // Optional playback toggle left explicit for user accessibility
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Universal Intelligence processing failed.');
    } finally {
      setProcessing(false);
    }
  };

  const handleRunHackathonDemo = async () => {
    setErrorMsg(null);
    setProcessing(true);
    setLiveStages([]);
    try {
      const demoRes = await runUniversalHackathonDemo({ syncSubjectId, authToken });
      setDemoHeader(`${demoRes.demoBanner} — ${demoRes.demoStudent}`);
      setResult(demoRes.result);
      setLiveStages(demoRes.result.agentTasks);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to execute Hackathon demonstration.');
    } finally {
      setProcessing(false);
    }
  };

  const handleTriggerAction = async (action: {
    actionId: string;
    title: string;
    toolName?: string;
    toolArgs?: Record<string, unknown>;
    requiresConfirmation: boolean;
  }) => {
    if (!action.toolName) return;
    if (action.requiresConfirmation) {
      setPendingConfirmAction({
        actionId: action.actionId,
        title: action.title,
        toolName: action.toolName,
        toolArgs: action.toolArgs ?? {},
      });
      return;
    }
    try {
      const res = await executeUniversalToolAction({
        sessionId: result?.sessionId,
        toolName: action.toolName,
        args: action.toolArgs ?? {},
        userConfirmed: true,
        syncSubjectId,
        authToken,
      });
      setActionOutputs((prev) => ({
        ...prev,
        [action.actionId]: JSON.stringify(res.result, null, 2),
      }));
      onToast(`Executed "${action.title}"`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Action failed.');
    }
  };

  const handleConfirmPendingTool = async () => {
    if (!pendingConfirmAction) return;
    try {
      const res = await executeUniversalToolAction({
        sessionId: result?.sessionId,
        toolName: pendingConfirmAction.toolName,
        args: pendingConfirmAction.toolArgs,
        userConfirmed: true,
        syncSubjectId,
        authToken,
      });
      setActionOutputs((prev) => ({
        ...prev,
        [pendingConfirmAction.actionId]: JSON.stringify(res.result, null, 2),
      }));
      onToast(`Confirmed & executed "${pendingConfirmAction.title}"`);
      setPendingConfirmAction(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Confirmed tool execution failed.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Soft-White Enterprise Header Banner */}
      <section className="premium-white-band rounded-[22px] p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#BFDBFE] bg-[var(--color-primary-subtle)] px-3 py-1 text-xs font-semibold text-[var(--color-primary)]">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              ANANTA UNIVERSAL INTELLIGENCE
            </span>
            <h2 className="text-2xl font-bold tracking-tight text-[var(--color-fg)] sm:text-3xl">
              Multimodal Bridge from Messy Reality to Verified Action
            </h2>
            <p className="max-w-[66ch] text-sm text-[var(--color-fg-secondary)]">
              Combine PDFs, DOCX files, certificate photos, voice notes, and natural language in one request. 8 orchestrated backend agents extract facts, check verified rules, and plan safe actions.
            </p>
          </div>

          <div className="flex flex-col items-end gap-2">
            <StatusBadge
              tone={
                statusInfo?.connectivity
                  ? statusInfo.connectivity.connected
                    ? 'success'
                    : 'warning'
                  : statusInfo?.geminiConfigured
                    ? 'success'
                    : 'warning'
              }
            >
              {statusInfo?.connectivity
                ? statusInfo.connectivity.connected
                  ? `Gemini Ready (${statusInfo.model})`
                  : `Gemini ${statusInfo.connectivity.status ?? 'Offline'} (Deterministic Mode)`
                : statusInfo?.geminiConfigured
                  ? `Gemini Ready (${statusInfo.model})`
                  : 'Gemini Key Not Configured (Deterministic Mode)'}
            </StatusBadge>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void fetchUniversalStatus(true).then(setStatusInfo)}
                disabled={processing}
                className="rounded-full"
              >
                Refresh Status
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleRunHackathonDemo()}
                disabled={processing}
                className="rounded-full"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                Run Hackathon Sample Demo
              </Button>
            </div>
          </div>
        </div>
      </section>

      {demoHeader && (
        <div
          role="note"
          className="rounded-2xl border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] px-4 py-3 text-xs font-semibold text-[var(--color-warning-fg)]"
        >
          {demoHeader}
        </div>
      )}

      {/* A. Central Multimodal Input Area */}
      <section aria-label="Universal multimodal input" className="glass-strip space-y-4 rounded-2xl p-5 sm:p-6">
        <label htmlFor="universal-prompt-textarea" className="block text-sm font-bold text-[var(--color-fg)]">
          Ask ANANTA anything + attach supporting certificates, screenshots, PDF/DOCX documents, or voice
        </label>
        <textarea
          id="universal-prompt-textarea"
          rows={3}
          value={textInput}
          onChange={(e) => setTextInput(e.target.value)}
          placeholder="e.g. 'Here is my Class 12 marksheet and income certificate. I live in Tamil Nadu applying for B.Tech — find all scholarships I qualify for!'"
          className="w-full rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg)] p-3 text-sm text-[var(--color-fg)] placeholder:text-[var(--color-fg-muted)]"
        />

        {voiceTranscript && (
          <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-fg)]">
            <strong>Voice Transcript:</strong> {voiceTranscript}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            aria-label="Upload supporting files or images"
            multiple
            accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp"
            onChange={(e) => void handleFilePick(e.target.files)}
            className="hidden"
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <FilePlus2 className="h-4 w-4" aria-hidden="true" />
            Upload Files / Images (PDF, DOCX, JPG, PNG)
          </Button>

          {voiceSupported && (
            <Button
              type="button"
              variant={listening ? 'danger' : 'secondary'}
              size="sm"
              onClick={handleVoiceToggle}
            >
              {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              {listening ? 'Stop Speech Input' : 'Voice-to-Text'}
            </Button>
          )}

          {audioRecordingSupported && (
            <Button
              type="button"
              variant={recordingAudio ? 'danger' : 'secondary'}
              size="sm"
              onClick={() => void handleToggleAudioRecorder()}
            >
              {recordingAudio ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              {recordingAudio ? 'Stop Audio Capture' : 'Record Gemini Audio'}
            </Button>
          )}

          {audioPayload && (
            <StatusBadge tone="accent">
              Audio attached ({Math.round(audioPayload.byteSize / 1024)} KB)
            </StatusBadge>
          )}
        </div>

        {files.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {files.map((f, idx) => (
              <div
                key={`${f.name}-${idx}`}
                className="inline-flex items-center gap-2 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-1 text-xs text-[var(--color-fg)]"
              >
                <span>{f.name} ({Math.max(1, Math.round(f.byteSize / 1024))} KB)</span>
                <button
                  type="button"
                  aria-label={`Remove ${f.name}`}
                  onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                  className="cursor-pointer text-[var(--color-danger-fg)]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Consent & Execution Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border)] pt-3">
          <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--color-fg)]">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={docConsent}
                onChange={(e) => setDocConsent(e.target.checked)}
                className="h-4 w-4 accent-[var(--color-primary)]"
              />
              Permit using uploaded documents for eligibility matching
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={aiConsent}
                onChange={(e) => setAiConsent(e.target.checked)}
                className="h-4 w-4 accent-[var(--color-primary)]"
              />
              Enable Gemini multimodal extraction
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={persistConsent}
                onChange={(e) => setPersistConsent(e.target.checked)}
                className="h-4 w-4 accent-[var(--color-primary)]"
              />
              Save scrubbed session summary
            </label>
          </div>

          <Button
            variant="primary"
            size="md"
            loading={processing}
            onClick={() => void handleProcess()}
            className="rounded-full px-5"
          >
            <Bot className="h-4 w-4" aria-hidden="true" />
            Analyze &amp; Bridge to Actions
          </Button>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] px-3 py-2 text-xs text-[var(--color-danger-fg)]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {/* B. Live 8-Agent Orchestration Progress */}
      {liveStages.length > 0 && (
        <section aria-label="Real-time agent stages" className="glass-strip rounded-2xl p-5">
          <h3 className="text-sm font-bold uppercase tracking-wider text-[var(--color-fg-muted)]">
            Backend 8-Agent Execution Trace
          </h3>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {liveStages.map((s) => (
              <div
                key={s.agentName}
                className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--color-fg)]">
                    {s.stageOrder}. {s.label ?? s.agentName.replace(/_/g, ' ')}
                  </span>
                  <StatusBadge tone={s.status === 'completed' ? 'success' : 'accent'}>
                    {s.status}
                  </StatusBadge>
                </div>
                <p className="mt-1 text-[var(--color-fg-muted)]">{s.summary}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Pending Action Confirmation Prompt */}
      {pendingConfirmAction && (
        <div
          role="dialog"
          aria-modal="true"
          className="glass-strip rounded-2xl border-2 border-[var(--color-primary)] p-5"
        >
          <p className="text-sm font-bold text-[var(--color-fg)]">
            Confirm Consequential Action: {pendingConfirmAction.title}
          </p>
          <p className="mt-1 text-xs text-[var(--color-fg-muted)]">
            Tool <code>{pendingConfirmAction.toolName}</code> modifies your saved records or reminders. Confirm to execute on the backend.
          </p>
          <div className="mt-3 flex gap-2">
            <Button size="sm" variant="primary" onClick={() => void handleConfirmPendingTool()}>
              Confirm &amp; Execute
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setPendingConfirmAction(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* C & D. Structured Understanding + Action Cards + Verified Matches */}
      {result && (
        <div className="space-y-6">
          <section className="glass-strip rounded-2xl p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <StatusBadge tone={result.geminiUsed ? 'success' : 'warning'}>
                  {result.geminiUsed
                    ? `Processed by ${result.geminiModel}`
                    : 'Deterministic Fallback (No Live Gemini Key)'}
                </StatusBadge>
                <h3 className="mt-2 text-lg font-bold text-[var(--color-fg)]">
                  Intent: {result.understanding.intent.replace(/_/g, ' ')} ({result.understanding.domain.replace(/_/g, ' ')})
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge tone="neutral">
                  Confidence: {Math.round(result.understanding.confidence * 100)}%
                </StatusBadge>
                {ttsSupported && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      if (speaking) {
                        stopSpeaking();
                        setSpeaking(false);
                      } else {
                        setSpeaking(true);
                        speakText(result.finalSynthesis, locale);
                      }
                    }}
                  >
                    {speaking ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                    {speaking ? 'Stop' : 'Speak Outcome'}
                  </Button>
                )}
              </div>
            </div>

            <div className="mt-3 whitespace-pre-line rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] p-4 text-sm text-[var(--color-fg)]">
              {result.finalSynthesis}
            </div>

            {/* Distinct Fact Categories */}
            <div className="mt-4 grid gap-4 md:grid-cols-3 text-xs">
              <div className="rounded-xl border border-[var(--color-success-border)] bg-[var(--color-success-bg)]/40 p-3.5">
                <p className="font-bold text-[var(--color-success-fg)]">Explicit Verified Facts</p>
                <ul className="mt-2 space-y-1 text-[var(--color-fg)]">
                  {result.understanding.extracted_facts
                    .filter((f) => f.category === 'explicit_fact')
                    .map((f, i) => (
                      <li key={i}>• <strong>{f.label}:</strong> {f.value}</li>
                    ))}
                  {result.understanding.extracted_facts.filter((f) => f.category === 'explicit_fact').length === 0 && (
                    <li>No explicit document attributes detected yet.</li>
                  )}
                </ul>
              </div>

              <div className="rounded-xl border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)]/40 p-3.5">
                <p className="font-bold text-[var(--color-warning-fg)]">Missing Information</p>
                <ul className="mt-2 space-y-1 text-[var(--color-fg)]">
                  {result.understanding.missing_information.slice(0, 6).map((m) => (
                    <li key={m}>• {m}</li>
                  ))}
                  {result.understanding.missing_information.length === 0 && (
                    <li>All evaluated fields supplied.</li>
                  )}
                </ul>
              </div>

              <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] p-3.5">
                <p className="font-bold text-[var(--color-fg)]">Risk Flags &amp; Unverified Warnings</p>
                <ul className="mt-2 space-y-1 text-[var(--color-fg-muted)]">
                  {result.understanding.risk_flags.map((r, i) => (
                    <li key={i}>• {r}</li>
                  ))}
                  {result.understanding.risk_flags.length === 0 && (
                    <li>No validation risks detected.</li>
                  )}
                </ul>
              </div>
            </div>
          </section>

          {/* Executable Action Cards */}
          {result.understanding.recommended_actions.length > 0 && (
            <section className="glass-strip rounded-2xl p-5">
              <h3 className="flex items-center gap-2 text-base font-bold text-[var(--color-fg)]">
                <Wrench className="h-4 w-4 text-[var(--color-primary)]" aria-hidden="true" />
                Action Bridge (Verified Tools)
              </h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {result.understanding.recommended_actions.map((act) => (
                  <div
                    key={act.actionId}
                    className="flex flex-col justify-between rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] p-4 text-xs"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[var(--color-fg)]">{act.title}</span>
                        {act.requiresConfirmation && (
                          <StatusBadge tone="warning">Confirm Required</StatusBadge>
                        )}
                      </div>
                      <p className="mt-1 text-[var(--color-fg-muted)]">{act.description}</p>
                    </div>
                    <div className="mt-3 space-y-2">
                      {act.externalUrl && isSafeHttpUrl(act.externalUrl) ? (
                        <a
                          href={act.externalUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex w-full items-center justify-center gap-1 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 py-2 font-semibold text-[var(--color-primary)] hover:underline"
                        >
                          Open Official Portal
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      ) : act.toolName ? (
                        <Button
                          size="sm"
                          variant="primary"
                          className="w-full rounded-xl"
                          onClick={() => void handleTriggerAction(act)}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          {act.requiresConfirmation ? 'Review & Confirm Action' : 'Run Tool Now'}
                        </Button>
                      ) : null}
                      {actionOutputs[act.actionId] && (
                        <pre className="max-h-28 overflow-auto rounded-lg bg-[var(--color-surface)] p-2 text-[10px] text-[var(--color-fg)]">
                          {actionOutputs[act.actionId]}
                        </pre>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Evaluated Scholarship Matches */}
          {result.scholarshipMatches.length > 0 && (
            <section className="glass-strip rounded-2xl p-5">
              <h3 className="flex items-center gap-2 text-base font-bold text-[var(--color-fg)]">
                <ShieldCheck className="h-4 w-4 text-[var(--color-accent)]" aria-hidden="true" />
                Matched Official Scholarships ({result.scholarshipMatches.length})
              </h3>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                {result.scholarshipMatches.map((m) => (
                  <div
                    key={m.id}
                    className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[var(--color-fg)]">{m.title}</span>
                      <StatusBadge
                        tone={
                          m.status === 'eligible'
                            ? 'success'
                            : m.status === 'not_eligible'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {m.label}
                      </StatusBadge>
                    </div>
                    <p className="mt-1 text-[var(--color-fg-muted)]">
                      {m.provider} • {m.benefit}
                    </p>
                    <p className="mt-1 text-[var(--color-fg)]">{m.reasons.slice(0, 2).join(' • ')}</p>
                    {m.missingDocuments.length > 0 && (
                      <p className="mt-1 text-[var(--color-warning-fg)]">
                        Missing docs: {m.missingDocuments.join(', ')}
                      </p>
                    )}
                    <div className="mt-2.5 flex gap-2">
                      <Button size="sm" variant="secondary" onClick={() => onOpenDetail(m.id)}>
                        View Details
                      </Button>
                      {isSafeHttpUrl(m.officialUrl) && (
                        <a
                          href={m.officialUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--color-border-strong)] px-2.5 py-1 font-medium text-[var(--color-primary)] hover:underline"
                        >
                          Official Portal
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
