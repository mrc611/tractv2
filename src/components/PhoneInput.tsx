"use client";
import { AsYouType } from "libphonenumber-js/min";
import type { InputHTMLAttributes } from "react";

// Formats digits into the mask of the selected country as the person types.
// A leading 8 is treated as the Russian +7 so local habits keep working.
function masked(value: string) {
  let digits = value.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("8")) digits = "7" + digits.slice(1);
  return new AsYouType().input("+" + digits);
}

export function PhoneInput({
  value,
  onChange,
  placeholder = "+7 (999) 123-45-67",
  ...rest
}: {
  value: string;
  onChange: (value: string) => void;
} & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "onChange" | "type"
>) {
  return (
    <input
      {...rest}
      type="tel"
      inputMode="tel"
      autoComplete="tel"
      maxLength={25}
      placeholder={placeholder}
      value={masked(value)}
      onChange={(event) => onChange(masked(event.target.value))}
    />
  );
}
