export const USER_AGENT = "Soundscape/0.1 ( https://github.com/novakr12/soundscape )";

type Options = RequestInit & { timeoutMs?: number };

export function request(url: string | URL, { timeoutMs = 10_000, headers, signal, ...init }: Options = {}) {
  const sent = new Headers(headers);
  if (!sent.has("user-agent")) sent.set("user-agent", USER_AGENT);
  return fetch(url, { cache: "no-store", ...init, headers: sent, signal: signal ?? AbortSignal.timeout(timeoutMs) });
}

export async function readResponseBytes(response: Response, maxBytes: number): Promise<Buffer | null> {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.body) {
    const bytes = await response.arrayBuffer();
    return bytes.byteLength <= maxBytes ? Buffer.from(bytes) : null;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    return null;
  }
  return Buffer.concat(chunks, total);
}

export function limitedAudioStream(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
  options: { signal?: AbortSignal; onDone?: () => void } = {},
): ReadableStream<Uint8Array> {
  const { signal, onDone } = options;
  const reader = body.getReader();
  let total = 0;
  let finished = false;
  const onAbort = () => {
    reader.cancel().catch(() => {});
    finish();
  };
  const finish = () => {
    if (finished) return;
    finished = true;
    signal?.removeEventListener("abort", onAbort);
    onDone?.();
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          finish();
          controller.close();
          return;
        }
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          finish();
          controller.error(new Error("Audio stream exceeded size limit"));
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        finish();
        controller.error(error);
      }
    },
    async cancel() {
      try {
        await reader.cancel();
      } catch {}
      finish();
    },
  });
}
