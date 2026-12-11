import type { Ref } from 'react';
import { Input } from './ui';

/** The 6-digit admin security PIN. Only digits are kept. */
export default function PinInput({ value, onChange, inputRef }: { value: string; onChange: (v: string) => void; inputRef?: Ref<HTMLInputElement> }) {
  return (
    <Input
      ref={inputRef}
      id="pin"
      type="password"
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      inputMode="numeric"
      autoComplete="off"
      placeholder="••••••"
      className="text-center font-mono text-lg tracking-[0.5em]"
      required
    />
  );
}
