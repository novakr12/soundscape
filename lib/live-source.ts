const FIRST_WAIT_MS = 2000;
const LONGEST_WAIT_MS = 60_000;

export function openLiveSource(url: string, listen: (source: EventSource) => void) {
  let source: EventSource;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = FIRST_WAIT_MS;

  const open = () => {
    const opened = new EventSource(url);
    source = opened;
    opened.addEventListener("open", () => {
      wait = FIRST_WAIT_MS;
    });
    opened.addEventListener("error", () => {
      if (opened.readyState !== EventSource.CLOSED) return;
      clearTimeout(timer);
      timer = setTimeout(open, wait);
      wait = Math.min(wait * 2, LONGEST_WAIT_MS);
    });
    listen(opened);
  };
  open();

  return {
    isOpen: () => source.readyState === EventSource.OPEN,
    close: () => {
      clearTimeout(timer);
      source.close();
    },
  };
}
