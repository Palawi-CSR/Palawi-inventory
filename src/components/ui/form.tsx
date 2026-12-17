import { cn } from "@/lib/utils";
import { MicButton } from "../mic-button";

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("block text-sm font-medium text-ink", className)} {...props} />;
}

const fieldClass =
  "block w-full min-h-11 rounded-xl border border-primary-200 bg-white px-3 py-2 text-base text-ink placeholder:text-ink-muted/70 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200 aria-[invalid=true]:border-alert-600";

type VoiceProp = {
  /** Show the microphone for voice typing. Default: on for plain text fields, off for numbers, dates, phones, passwords. */
  voice?: boolean;
};

const NO_VOICE_MODES = new Set(["tel", "numeric", "decimal", "email", "url"]);

export function Input({ className, voice, ...props }: React.InputHTMLAttributes<HTMLInputElement> & VoiceProp) {
  const plainText = (!props.type || props.type === "text" || props.type === "search") && !NO_VOICE_MODES.has(String(props.inputMode ?? ""));
  const withMic = (voice ?? plainText) && !props.readOnly && !props.disabled && props.type !== "hidden";
  if (!withMic) return <input className={cn(fieldClass, className)} {...props} />;
  return (
    <div className="relative w-full">
      <input className={cn(fieldClass, "pr-11", className)} {...props} />
      <MicButton />
    </div>
  );
}

export function Select({ className, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn(fieldClass, "pr-8", className)} {...props} />;
}

export function Textarea({ className, voice = true, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & VoiceProp) {
  if (!voice || props.readOnly || props.disabled) return <textarea className={cn(fieldClass, "min-h-20", className)} {...props} />;
  return (
    <div className="relative w-full">
      <textarea className={cn(fieldClass, "min-h-20 pr-11", className)} {...props} />
      <MicButton top />
    </div>
  );
}

/** Label + control + hint + error, wired up with ids for screen readers. */
export function Field({
  id,
  label,
  hint,
  error,
  children,
  className,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-sm text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm font-medium text-alert-700">
          {error}
        </p>
      )}
    </div>
  );
}
