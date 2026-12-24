export class PermanentSmsError extends Error {
  constructor(public code: number, message: string) {
    super(message);
  }
}

export function smsDestination(raw: string, from?: string) {
  const number = raw.trim().replace(/[\s().-]/g, "");
  if (!/^(?:\+?1)?[2-9]\d{2}[2-9]\d{6}$/.test(number)) {
    throw new PermanentSmsError(21211, "Invalid US/Canada SMS destination. Correct the phone number before retrying.");
  }
  const to = "+1" + number.slice(-10);
  if (from && from.replace(/\D/g, "").slice(-10) === to.slice(-10)) {
    throw new PermanentSmsError(21211, "The SMS destination matches the sender.");
  }
  return to;
}

export function permanentSmsCode(error: unknown) {
  const code = Number((error as { code?: unknown } | null)?.code);
  return [21211, 21610, 21614, 21612, 21617, 21635].includes(code) ? code : null;
}

/** Check again at dispatch, even for queued jobs and manual resends. */
export async function submitUnlessSuppressed<T>(
  isSuppressed: () => Promise<boolean>,
  suppress: () => Promise<void>,
  submit: () => Promise<T>,
): Promise<T> {
  if (await isSuppressed()) throw new PermanentSmsError(21610, "Recipient opted out of SMS.");
  try {
    return await submit();
  } catch (error) {
    if (permanentSmsCode(error) === 21610) await suppress();
    throw error;
  }
}
