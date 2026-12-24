const ANSWER_WITHIN_MS = 5000;

export async function serverAnswers() {
  try {
    const response = await fetch("/health", { cache: "no-store", signal: AbortSignal.timeout(ANSWER_WITHIN_MS) });
    return response.status < 500;
  } catch {
    return false;
  }
}
