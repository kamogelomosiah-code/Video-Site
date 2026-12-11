import { Link } from 'react-router-dom';
import PasswordField from './PasswordField';
import PinInput from './PinInput';

export type SecretMode = 'pin' | 'password';

/**
 * What a person types to sign in: their 6-digit PIN, or (for admins and older accounts) a password.
 * One small link switches between the two.
 */
export default function SecretField({ id, value, onChange, mode, onMode, canSwitch = true, autoFocus, forgotState, onForgot }: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  mode: SecretMode;
  onMode: (m: SecretMode) => void;
  canSwitch?: boolean;
  autoFocus?: boolean;
  forgotState?: unknown;
  onForgot?: () => void;
}) {
  const pin = mode === 'pin';
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="text-sm font-medium text-zinc-300">{pin ? 'PIN' : 'Password'}</label>
        <Link to="/forgot-password" state={forgotState} onClick={onForgot} className="inline-flex min-h-9 items-center text-xs text-brand-400 hover:underline">
          Forgot {pin ? 'PIN' : 'password'}?
        </Link>
      </div>
      {pin ? (
        <PinInput id={id} value={value} onChange={onChange} autoComplete="current-password" autoFocus={autoFocus} />
      ) : (
        <PasswordField id={id} value={value} onChange={onChange} autoComplete="current-password" autoFocus={autoFocus} />
      )}
      {canSwitch && (
        <button
          type="button"
          onClick={() => { onChange(''); onMode(pin ? 'password' : 'pin'); }}
          className="inline-flex min-h-9 items-center text-xs text-zinc-400 hover:text-white"
          data-testid="switch-secret"
        >
          {pin ? 'Admin or older account? Use a password instead' : 'Use my 6-digit PIN instead'}
        </button>
      )}
    </div>
  );
}
