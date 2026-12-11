import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Input } from './ui';

/** A password box with a show/hide eye. */
export default function PasswordField(props: {
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  label?: string;
  id?: string;
  autoFocus?: boolean;
  required?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input
        id={props.id}
        type={show ? 'text' : 'password'}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        autoComplete={props.autoComplete}
        aria-label={props.label || 'Password'}
        required={props.required ?? true}
        autoFocus={props.autoFocus}
        className="pr-12"
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-zinc-500 hover:text-zinc-200 sm:h-9 sm:w-9"
        aria-label={show ? 'Hide password' : 'Show password'}
      >
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}
