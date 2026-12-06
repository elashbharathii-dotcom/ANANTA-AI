import type { LocaleCode } from '../domain/schemas';

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.speechSynthesis !== 'undefined' &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

export function speakText(text: string, locale: LocaleCode): boolean {
  if (!isSpeechSynthesisSupported() || !text.trim()) return false;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = locale === 'ta' ? 'ta-IN' : 'en-IN';
    utterance.rate = 0.95;
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeaking(): void {
  if (isSpeechSynthesisSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore synthesis stop failure
    }
  }
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: {
    0: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function isVoiceSearchSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function startVoiceSearch(
  locale: LocaleCode,
  onTranscript: (text: string) => void,
  onEnd: () => void,
  onError: (msg: string) => void,
): () => void {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    onError('Voice search is not supported in this browser.');
    onEnd();
    return () => {};
  }

  try {
    const recognition = new Ctor();
    recognition.lang = locale === 'ta' ? 'ta-IN' : 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    let ended = false;
    const finalize = () => {
      if (ended) return;
      ended = true;
      onEnd();
    };
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript ?? '';
      if (transcript.trim()) {
        onTranscript(transcript.trim());
      }
    };
    recognition.onerror = (event) => {
      const code = event?.error ?? '';
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        onError('Microphone permission was denied. Allow microphone access in your browser settings.');
      } else if (code === 'audio-capture') {
        onError('No working microphone was detected for voice input.');
      } else if (code === 'no-speech') {
        onError('No speech detected. Speak clearly or type your question.');
      } else if (code === 'network') {
        onError('Browser speech recognition network error. You can record an audio note or type instead.');
      } else {
        onError('Could not capture voice input. Please try again or type.');
      }
      finalize();
    };
    recognition.onend = () => {
      finalize();
    };
    recognition.start();
    return () => {
      try {
        recognition.stop();
      } catch {
        // Ignore stop errors
      }
      finalize();
    };
  } catch {
    onError('Unable to start microphone voice input.');
    onEnd();
    return () => {};
  }
}
