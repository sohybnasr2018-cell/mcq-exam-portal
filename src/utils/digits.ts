/**
 * Normalize Arabic-Indic (٠-٩) and Extended Arabic-Indic (۰-۹) digits to ASCII 0-9.
 */
export function normalizeDigits(input: string): string {
  return input
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
}

/**
 * Strip non-digit characters after normalizing Arabic-Indic digits and optionally clamp length.
 */
export function extractDigits(input: string, maxLength?: number): string {
  const normalized = normalizeDigits(input).replace(/\D/g, '');
  return typeof maxLength === 'number' ? normalized.slice(0, maxLength) : normalized;
}
