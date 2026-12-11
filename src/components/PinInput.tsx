import type { Ref } from 'react';
import { Input } from './ui';

/**
 * A 6-digit PIN box: shows dots, brings up the number pad on phones, and keeps only digits.
 * Used for a member's PIN and for the admin's security PIN.
 */
export default function PinInput({ value, onChange, inputRef, id = 'pin', autoComplete = 'off', autoFocus, label }: {
  value: string;
  onChange: (v: string) => void;
  inputRef?: Ref<HTMLInputElement>;
  id?: string;
  autoComplete?: string;
  autoFocus?: boolean;
  label?: string;
}) {
  return (
    <Input
      ref={inputRef}
      id={id}
      type="password"
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      inputMode="numeric"
      pattern="[0-9]*"
      autoComplete={autoComplete}
      autoFocus={autoFocus}
      aria-label={label}
      placeholder="••••••"
      className="text-center font-mono text-lg tracking-[0.5em]"
      required
    />
  );
}
