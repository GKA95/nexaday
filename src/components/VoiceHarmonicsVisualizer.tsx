import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Mic, MicOff, Square} from 'lucide-react';
import {computeHarmonicBars} from '../lib/taskNotifications';

interface SpeechRecInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onstart: (() => void) | null;
  onsoundstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onresult: ((e: {
    resultIndex?: number;
    results: ArrayLike<{
      isFinal?: boolean;
      0?: {transcript?: string};
    }>;
  }) => void) | null;
  onerror: ((e: {error?: string}) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

export type VoiceStatus = 'idle' | 'connecting' | 'active';

export interface UseVoiceDictationOptions {
  onTranscript: (text: string) => void;
  onError?: (msg: string) => void;
  lang?: string;
}

export function useVoiceDictation({
  onTranscript,
  onError,
  lang = 'en-US',
}: UseVoiceDictationOptions) {
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [interimText, setInterimText] = useState('');
  const [bars, setBars] = useState<number[]>(() => computeHarmonicBars(null, 0.25, 0, 24));

  const recRef = useRef<SpeechRecInstance | null>(null);
  const rafRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const freqBufRef = useRef<Uint8Array | null>(null);
  const speechEnergyRef = useRef<number>(0.25);
  const phaseRef = useRef<number>(0);

  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const cleanupAudioGraph = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    freqBufRef.current = null;
  }, []);

  const stop = useCallback(() => {
    if (recRef.current) {
      try {
        recRef.current.stop();
      } catch {
        // ignore
      }
      recRef.current = null;
    }
    cleanupAudioGraph();
    setStatus('idle');
    setInterimText('');
    speechEnergyRef.current = 0.25;
  }, [cleanupAudioGraph]);

  useEffect(() => {
    return () => {
      if (recRef.current) {
        try {
          recRef.current.abort?.();
        } catch {
          // ignore
        }
      }
      cleanupAudioGraph();
    };
  }, [cleanupAudioGraph]);

  const startHarmonicLoop = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);

    const tick = () => {
      phaseRef.current += 0.11;
      // Gently decay synthetic speech energy after bursts
      speechEnergyRef.current = Math.max(0.28, speechEnergyRef.current * 0.94);

      if (analyserRef.current && freqBufRef.current) {
        analyserRef.current.getByteFrequencyData(
          freqBufRef.current as Uint8Array<ArrayBuffer>
        );
        setBars(
          computeHarmonicBars(
            freqBufRef.current,
            speechEnergyRef.current,
            phaseRef.current,
            24
          )
        );
      } else {
        setBars(
          computeHarmonicBars(null, speechEnergyRef.current, phaseRef.current, 24)
        );
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, []);

  const tryOpenMicAnalyser = useCallback(async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      // Guard against stop() called while getUserMedia was resolving
      if (!recRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const Ctx =
        window.AudioContext ||
        (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
      if (!Ctx) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const ctx = new Ctx();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);

      streamRef.current = stream;
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      freqBufRef.current = new Uint8Array(analyser.frequencyBinCount);
    } catch {
      // Mobile browsers sometimes lock exclusive mic for SpeechRecognition —
      // synthetic speech-reactive harmonic animation keeps running cleanly.
    }
  }, []);

  const start = useCallback(() => {
    if (status !== 'idle') {
      stop();
      return;
    }

    const SpeechRec =
      (window as unknown as {webkitSpeechRecognition?: unknown; SpeechRecognition?: unknown})
        .SpeechRecognition ||
      (window as unknown as {webkitSpeechRecognition?: unknown}).webkitSpeechRecognition;

    if (!SpeechRec) {
      onErrorRef.current?.('Voice recognition is unavailable in this browser.');
      return;
    }

    const rec = new (SpeechRec as new () => SpeechRecInstance)();
    rec.lang = lang;
    rec.interimResults = true;
    rec.continuous = false;
    recRef.current = rec;

    setStatus('connecting');
    setInterimText('');
    speechEnergyRef.current = 0.45;
    startHarmonicLoop();

    rec.onstart = () => {
      setStatus('active');
      speechEnergyRef.current = 0.55;
      void tryOpenMicAnalyser();
    };

    rec.onsoundstart = () => {
      setStatus('active');
      speechEnergyRef.current = 0.85;
    };

    rec.onspeechstart = () => {
      setStatus('active');
      speechEnergyRef.current = 0.95;
    };

    rec.onresult = (event) => {
      speechEnergyRef.current = 1.0;
      let interim = '';
      let finalChunk = '';
      const startIndex = event.resultIndex ?? 0;
      for (let i = startIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const txt = res?.[0]?.transcript || '';
        if (res?.isFinal) {
          finalChunk += txt;
        } else {
          interim += txt;
        }
      }
      if (interim.trim()) {
        setInterimText(interim.trim());
      }
      if (finalChunk.trim()) {
        setInterimText('');
        onTranscriptRef.current(finalChunk.trim());
      }
    };

    rec.onerror = (ev) => {
      const code = ev?.error || '';
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        onErrorRef.current?.('Microphone permission denied. Please allow mic access in browser settings.');
      } else if (code === 'no-speech') {
        onErrorRef.current?.('No speech detected. Tap the mic and speak clearly.');
      } else if (code && code !== 'aborted') {
        onErrorRef.current?.('Could not capture voice audio. Please try again or type.');
      }
      cleanupAudioGraph();
      recRef.current = null;
      setStatus('idle');
      setInterimText('');
    };

    rec.onend = () => {
      cleanupAudioGraph();
      recRef.current = null;
      setStatus('idle');
      setInterimText('');
    };

    try {
      rec.start();
    } catch {
      cleanupAudioGraph();
      recRef.current = null;
      setStatus('idle');
      onErrorRef.current?.('Could not start voice capture on this device.');
    }
  }, [cleanupAudioGraph, lang, startHarmonicLoop, status, stop, tryOpenMicAnalyser]);

  return {
    status,
    listening: status !== 'idle',
    interimText,
    bars,
    start,
    stop,
    toggle: status === 'idle' ? start : stop,
  };
}

export const VoiceHarmonicsPanel: React.FC<{
  status: VoiceStatus;
  bars: number[];
  interimText?: string;
  onStop: () => void;
  accent?: 'blue' | 'violet';
}> = ({status, bars, interimText, onStop, accent = 'blue'}) => {
  if (status === 'idle') return null;

  const isViolet = accent === 'violet';
  const borderClass = isViolet
    ? 'border-[#7C3AED]/45 dark:border-violet-500/45'
    : 'border-[#2563EB]/45 dark:border-blue-500/45';
  const barBgClass = isViolet
    ? 'bg-gradient-to-t from-[#7C3AED] to-fuchsia-400'
    : 'bg-gradient-to-t from-[#2563EB] to-sky-400';
  const statusTextClass = isViolet
    ? 'text-[#7C3AED] dark:text-violet-300'
    : 'text-[#2563EB] dark:text-blue-400';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-xl border ${borderClass} bg-slate-50/90 dark:bg-[#0B1220] px-3.5 py-2.5 space-y-2`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span
            aria-hidden="true"
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              status === 'active'
                ? 'bg-[#16A34A] animate-pulse'
                : 'bg-amber-500 animate-pulse'
            }`}
          />
          <Mic className={`w-4 h-4 shrink-0 ${statusTextClass}`} />
          <span className={`text-xs font-bold tracking-tight ${statusTextClass} truncate`}>
            {status === 'active' ? 'Mic Active — Speak now' : 'Opening microphone...'}
          </span>
        </div>

        <button
          type="button"
          onClick={onStop}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#DC2626] hover:bg-red-700 text-white text-xs font-semibold min-h-[36px] shrink-0 active:scale-[0.97] transition-transform"
        >
          <Square className="w-3 h-3 fill-current" />
          <span>Stop</span>
        </button>
      </div>

      {/* Real-time Audio Harmonics Spectrum */}
      <div
        aria-hidden="true"
        className="h-9 flex items-center justify-center gap-[3px] px-1 overflow-hidden"
      >
        {bars.map((amp, idx) => (
          <span
            key={idx}
            style={{
              transform: `scaleY(${amp})`,
            }}
            className={`harmonic-bar w-1.5 sm:w-2 h-8 rounded-full ${barBgClass}`}
          />
        ))}
      </div>

      {interimText && (
        <p className="text-xs text-slate-600 dark:text-slate-300 truncate border-t border-slate-200/70 dark:border-slate-800 pt-1.5">
          Heard: <span className="font-medium text-[#101828] dark:text-white">“{interimText}”</span>
        </p>
      )}
    </div>
  );
};

export const VoiceTriggerButton: React.FC<{
  listening: boolean;
  onClick: () => void;
  label?: string;
  accent?: 'blue' | 'violet';
  className?: string;
}> = ({listening, onClick, label = 'Voice', accent = 'blue', className = ''}) => {
  const activeStyle =
    accent === 'violet'
      ? 'bg-[#7C3AED] text-white border-[#7C3AED]'
      : 'bg-[#2563EB] text-white border-[#2563EB]';

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={listening}
      className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold min-h-[38px] whitespace-nowrap shrink-0 active:scale-[0.97] transition-all ${
        listening
          ? activeStyle
          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600'
      } ${className}`}
    >
      {listening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
      <span>{listening ? 'Listening' : label}</span>
    </button>
  );
};
