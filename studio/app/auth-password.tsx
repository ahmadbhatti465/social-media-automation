"use client";

import { useState } from "react";

interface PasswordInputProps {
  id: string;
  name: string;
  autoComplete?: string;
  placeholder?: string;
  autoFocus?: boolean;
  required?: boolean;
  minLength?: number;
  defaultValue?: string;
}

/**
 * Password field with an accessible show/hide toggle. Kept small and native so
 * it adds no dependency and degrades gracefully without JavaScript.
 */
export function PasswordInput({
  id,
  name,
  autoComplete = "current-password",
  placeholder,
  autoFocus,
  required,
  minLength,
  defaultValue,
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="password-wrap">
      <input
        id={id}
        name={name}
        type={visible ? "text" : "password"}
        className="input password-input"
        placeholder={placeholder}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        required={required}
        minLength={minLength}
        defaultValue={defaultValue}
        autoCapitalize="off"
        spellCheck={false}
      />
      <button
        type="button"
        className="password-toggle"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
      >
        {visible ? "Hide" : "Show"}
      </button>
    </div>
  );
}
