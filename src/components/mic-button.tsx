"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff } from "lucide-react";

// Browser speech recognition (Chrome, Edge, Android). Not typed in lib.dom, so a minimal shape is declared here.
type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
};
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Sets a field's value the way typing would, so React's onChange runs for controlled inputs too. */
function appendText(el: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const next = el.value.trim() ? `${el.value.replace(/\s+$/, "")} ${text}` : text;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, el.maxLength > 0 ? next.slice(0, el.maxLength) : next);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Voice typing for the text field next to it: speak in Marathi or English (the page language) and the words are
 * added to the field. Hidden in browsers without speech recognition.
 */
export function MicButton({ top = false }: { top?: boolean }) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const btn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setSupported(recognitionCtor() !== null);
    return () => rec.current?.stop();
  }, []);
  if (!supported) return null;

  const mr = typeof document !== "undefined" && document.documentElement.lang === "mr";
  const label = listening ? (mr ? "बोलणे थांबवा" : "Stop voice typing") : mr ? "बोलून लिहा" : "Voice typing";

  const toggle = () => {
    if (listening) {
      rec.current?.stop();
      return;
    }
    const Ctor = recognitionCtor();
    const field = btn.current?.parentElement?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
    if (!Ctor || !field) return;
    const r = new Ctor();
    r.lang = mr ? "mr-IN" : "en-IN";
    r.interimResults = false;
    r.continuous = false;
    r.onresult = (e) => {
      const text = Array.from(e.results)
        .map((res) => res[0]?.transcript ?? "")
        .join(" ")
        .trim();
      if (text) appendText(field, text);
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    rec.current = r;
    setListening(true);
    field.focus();
    r.start();
  };

  return (
    <button
      ref={btn}
      type="button"
      onClick={toggle}
      aria-label={label}
      title={label}
      aria-pressed={listening}
      className={`absolute right-1 ${top ? "top-1" : "top-1/2 -translate-y-1/2"} flex size-9 items-center justify-center rounded-lg print:hidden ${
        listening ? "animate-pulse bg-alert-50 text-alert-700" : "text-primary-700 hover:bg-primary-50"
      }`}
    >
      {listening ? <MicOff size={18} aria-hidden /> : <Mic size={18} aria-hidden />}
    </button>
  );
}
