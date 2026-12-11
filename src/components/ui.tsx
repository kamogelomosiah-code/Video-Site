import {
  createContext, useCallback, useContext, useEffect, useRef, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type Ref, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, CheckCircle2, ImagePlus, Loader2, X } from 'lucide-react';
import { api } from '../lib/api';
import { DEFAULT_FOCUS, cleanFocus, focusStyle, type Focus } from '../../shared/image';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

// --- Buttons ---

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
// Material 3 buttons: filled (primary), tonal (secondary), text (ghost) and error (danger).
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-brand-500 hover:bg-brand-400 text-[var(--on-accent)] font-semibold shadow-sm shadow-black/30 hover:shadow-md hover:shadow-brand-500/20',
  secondary: 'bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700/70',
  ghost: 'hover:bg-white/[.06] text-zinc-300 hover:text-white',
  danger: 'bg-red-600/90 hover:bg-red-500 text-white font-semibold shadow-sm shadow-black/30',
};

// Phones get 44px touch targets; from sm up the controls step down to 40px so desktop stays compact.
type Size = 'md' | 'icon';
const SIZES: Record<Size, string> = {
  md: 'min-h-11 px-5 py-2.5 text-sm sm:min-h-10',
  icon: 'h-11 w-11 shrink-0 px-0 sm:h-10 sm:w-10',
};

export function Button({
  variant = 'primary', size = 'md', loading, className, children, disabled, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; loading?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      className={cx(
        'ripple inline-flex items-center justify-center gap-2 rounded-full transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer',
        SIZES[size],
        VARIANTS[variant],
        className,
      )}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

// --- Form fields ---

const inputCls =
  // 16px on phones so the browser doesn't zoom in when a field is tapped; 44px tall to match buttons.
  'min-h-11 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-base text-white placeholder:text-zinc-500 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500/40 disabled:opacity-60 sm:min-h-10 sm:text-sm';

/**
 * A labelled form field. Use `group` when the field holds several controls
 * (e.g. a text box plus an Upload button) so buttons keep their own names.
 */
export function Field({ label, hint, error, children, className, group }: {
  label?: string; hint?: ReactNode; error?: string; children: ReactNode; className?: string; group?: boolean;
}) {
  const title = label && <span className="block text-sm font-medium text-zinc-300">{label}</span>;
  const notes = (
    <>
      {hint && !error && <span className="block text-xs text-zinc-500">{hint}</span>}
      {error && <span role="alert" className="block text-xs text-red-400">{error}</span>}
    </>
  );
  if (group) {
    return (
      <div role="group" aria-label={label} className={cx('space-y-1.5', className)}>
        {title}
        {children}
        {notes}
      </div>
    );
  }
  // Only the title and the control live inside <label>, so hints don't become part of the field's name.
  return (
    <div className={cx('space-y-1.5', className)}>
      <label className="block space-y-1.5">
        {title}
        {children}
      </label>
      {notes}
    </div>
  );
}

export const Input = (p: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) => <input {...p} className={cx(inputCls, p.className)} />;
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <textarea rows={4} {...p} className={cx(inputCls, 'resize-y', p.className)} />
);
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(inputCls, p.className)} />;

export function Toggle({ checked, onChange, label, hint }: {
  checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string;
}) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 rounded-lg border border-zinc-800 bg-zinc-900/60 p-3.5">
      <span>
        <span className="block text-sm font-medium text-zinc-200">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-zinc-500">{hint}</span>}
      </span>
      <input type="checkbox" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span
        aria-hidden
        className={cx(
          'relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-brand-400',
          checked ? 'bg-brand-500' : 'bg-zinc-700',
        )}
      >
        <span className={cx('absolute top-0.5 h-5 w-5 rounded-full bg-white', checked ? 'left-5.5' : 'left-0.5')} />
      </span>
    </label>
  );
}

/** URL text box plus an "Upload" button that stores the image and fills in the URL. */
export function ImageInput({ value, onChange, placeholder, label }: { value: string; onChange: (url: string) => void; placeholder?: string; label?: string }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder || 'https://… or upload an image'} aria-label={label ? `${label} URL` : 'Image URL'} />
        <Button variant="secondary" loading={busy} onClick={() => fileRef.current?.click()} className="shrink-0">
          {!busy && <ImagePlus className="h-4 w-4" />} Upload
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setBusy(true);
            setErr('');
            try {
              onChange(await api.upload(f));
            } catch (x: any) {
              setErr(x.message);
            } finally {
              setBusy(false);
            }
          }}
        />
      </div>
      {err && <p className="text-xs text-red-400">{err}</p>}
      {value && <img src={value} alt="" className="h-24 rounded-md border border-zinc-800 object-cover" />}
    </div>
  );
}

// --- Feedback ---

export const Spinner = ({ className }: { className?: string }) => (
  <div className={cx('flex justify-center py-16', className)}>
    <Loader2 className="h-8 w-8 animate-spin text-brand-500" />
  </div>
);

export function Empty({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-zinc-800 px-6 py-14 text-center">
      {icon && <div className="mb-3 flex justify-center text-zinc-600">{icon}</div>}
      <p className="font-medium text-zinc-300">{title}</p>
      {children && <div className="mt-1 text-sm text-zinc-500">{children}</div>}
    </div>
  );
}

export function Alert({ kind = 'error', children }: { kind?: 'error' | 'success' | 'info'; children: ReactNode }) {
  const styles = {
    error: 'border-red-900/70 bg-red-950/50 text-red-200',
    success: 'border-emerald-900/70 bg-emerald-950/40 text-emerald-200',
    info: 'border-zinc-700 bg-zinc-900 text-zinc-300',
  }[kind];
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={cx('flex gap-2.5 rounded-lg border p-3 text-sm', styles)}>
      {kind === 'success' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide, sheet }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean;
  /** Fills the whole screen on phones (easier to type in), a normal window on larger screens. */
  sheet?: boolean;
}) {
  const backdropDown = useRef(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);
  if (!open) return null;
  // The window is centred with auto margins (not flex centring), so a tall window starts at the top of the
  // screen instead of being pushed above it. Its body scrolls on its own; the title and close button stay put.
  // Rendered at the end of <body>, so no animated or scrolled parent can move or clip it.
  return createPortal(
    <div className="fixed inset-0 z-[200] overflow-y-auto overscroll-contain bg-black/75 animate-scrim">
      {/* Tapping the dark area closes it. A click counts only if it also started there, so dragging to select text or scroll never closes it. */}
      <div
        onPointerDown={(e) => { backdropDown.current = e.target === e.currentTarget; }}
        onClick={(e) => { if (backdropDown.current && e.target === e.currentTarget) onClose(); backdropDown.current = false; }}
        className={cx('flex min-h-full', sheet ? 'p-0 sm:p-6' : 'px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] sm:p-6')}>
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          data-testid="modal"
          className={cx(
            'm-auto flex w-full flex-col border border-zinc-800/70 bg-zinc-950 shadow-2xl shadow-black/60',
            sheet ? 'min-h-[100dvh] rounded-none animate-sheet sm:min-h-0 sm:max-h-[calc(100dvh-3rem)] sm:rounded-3xl sm:animate-dialog' : 'max-h-[calc(100dvh-2rem)] rounded-3xl animate-dialog sm:max-h-[calc(100dvh-3rem)]',
            wide ? 'max-w-3xl' : 'max-w-lg',
          )}
        >
          <div className={cx('flex shrink-0 items-center justify-between gap-3 border-b border-zinc-800 px-5 py-3 sm:px-6 sm:py-4', sheet && 'pt-[calc(0.75rem+env(safe-area-inset-top))] sm:pt-4')}>
            <h2 className="min-w-0 truncate text-lg font-semibold">{title}</h2>
            <button type="button" onClick={onClose} className="ripple -mr-2 flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/[.05] text-zinc-200 hover:bg-white/[.1] hover:text-white sm:h-10 sm:w-10 sm:bg-transparent sm:text-zinc-400" aria-label="Close">
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className={cx('min-h-0 flex-1 overflow-y-auto p-5 sm:p-6', sheet && 'pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pb-6')}>{children}</div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// --- Toasts & confirm ---

type Toast = { id: number; kind: 'success' | 'error'; text: string };
const ToastContext = createContext<{
  toast: (text: string, kind?: 'success' | 'error') => void;
  confirm: (message: string, opts?: { confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
}>({ toast: () => {}, confirm: async () => false });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [pending, setPending] = useState<{ message: string; confirmLabel: string; danger: boolean; resolve: (v: boolean) => void } | null>(null);

  const toast = useCallback((text: string, kind: 'success' | 'error' = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3000);
  }, []);

  const confirm = useCallback(
    (message: string, opts: { confirmLabel?: string; danger?: boolean } = {}) =>
      new Promise<boolean>((resolve) =>
        setPending({ message, confirmLabel: opts.confirmLabel || 'Confirm', danger: opts.danger ?? true, resolve }),
      ),
    [],
  );
  const close = (v: boolean) => {
    pending?.resolve(v);
    setPending(null);
  };

  return (
    <ToastContext.Provider value={{ toast, confirm }}>
      {children}
      {/* Material snackbars: a light "inverse" surface rising from the bottom, above the phone navigation bar. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(88px+env(safe-area-inset-bottom))] z-[300] flex flex-col items-center gap-2 px-4 md:bottom-6 md:items-start md:px-6" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.kind === 'error' ? 'alert' : 'status'}
            className="pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl bg-zinc-100 px-4 py-3.5 text-sm font-medium text-zinc-900 shadow-2xl shadow-black/50"
          >
            {t.kind === 'success' ? <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" /> : <AlertCircle className="h-5 w-5 shrink-0 text-red-600" />}
            <span className="min-w-0 flex-1">{t.text}</span>
          </div>
        ))}
      </div>
      <Modal open={!!pending} onClose={() => close(false)} title="Are you sure?">
        <p className="text-sm text-zinc-300">{pending?.message}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => close(false)}>Cancel</Button>
          <Button variant={pending?.danger ? 'danger' : 'primary'} onClick={() => close(true)}>{pending?.confirmLabel}</Button>
        </div>
      </Modal>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

export function Badge({ on, yes, no }: { on: boolean; yes: string; no: string }) {
  return (
    <span className={cx('rounded-full px-2 py-0.5 text-xs', on ? 'bg-emerald-500/15 text-emerald-300' : 'bg-zinc-800 text-zinc-400')}>
      {on ? yes : no}
    </span>
  );
}

/**
 * Shows an image in the exact shape it will appear, and lets you drag the part that matters
 * (the face, the product, the headline) into view, and zoom in. Works with mouse, touch and pen.
 */
export function FocusPicker({ src, value, onChange, ratio = 16 / 9, label }: {
  src?: string; value?: Focus | null; onChange: (f: Focus | null) => void; ratio?: number; label?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; start: Focus } | null>(null);
  const f = cleanFocus(value) ?? DEFAULT_FOCUS;
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src) return <p className="text-xs text-zinc-500">Add an image above, then you can choose which part shows.</p>;

  // Dragging pans the picture: the part you grab moves with your finger or mouse.
  const clamp = (n: number) => Math.round(Math.min(100, Math.max(0, n)));
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    const r = box.current?.getBoundingClientRect();
    if (!d || !r) return;
    const dx = ((e.clientX - d.x) / r.width) * 100 / d.start.zoom;
    const dy = ((e.clientY - d.y) / r.height) * 100 / d.start.zoom;
    onChange({ ...d.start, x: clamp(d.start.x - dx), y: clamp(d.start.y - dy) });
  };

  return (
    <div className="space-y-2">
      <div
        ref={box}
        role="application"
        aria-label={`${label || 'Image'}: drag to move the picture, zoom to get closer`}
        data-testid="focus-picker"
        className="relative w-full max-w-md cursor-move touch-none select-none overflow-hidden rounded-lg border border-zinc-700 bg-zinc-900"
        style={{ aspectRatio: String(ratio) }}
        onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, start: f }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={move}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
      >
        {!failed && <img src={src} alt="" draggable={false} onError={() => setFailed(true)} className="pointer-events-none h-full w-full object-cover" style={focusStyle(f)} />}
        <span className="pointer-events-none absolute left-1/2 top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/90 bg-brand-500/60 shadow-lg" aria-hidden />
      </div>
      <div className="flex max-w-md items-center gap-3">
        <span className="w-12 text-xs text-zinc-400">Zoom</span>
        <input type="range" min={1} max={3} step={0.05} value={f.zoom} onChange={(e) => onChange({ ...f, zoom: Number(e.target.value) })} className="flex-1 accent-brand-500" aria-label={`${label || 'Image'} zoom`} />
        <span className="w-10 text-right text-xs tabular-nums text-zinc-400">{f.zoom.toFixed(1)}×</span>
        <button type="button" onClick={() => onChange(null)} className="text-xs text-zinc-400 underline hover:text-zinc-200">Reset</button>
      </div>
      {failed && <p className="text-xs text-amber-400">This image couldn't be previewed. Check the link.</p>}
    </div>
  );
}
