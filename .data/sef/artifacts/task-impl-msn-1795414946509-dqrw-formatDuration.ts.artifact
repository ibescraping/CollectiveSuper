export function formatDurationMs(ms: number): string {
  if (ms < 0) {
    return '00:00'; // Or throw an error, depending on desired behavior for negative input
  }

  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);

  const displaySeconds = seconds % 60;
  const displayMinutes = minutes % 60;
  const displayHours = hours;

  const pad = (num: number) => num.toString().padStart(2, '0');

  if (displayHours > 0) {
    return `${pad(displayHours)}:${pad(displayMinutes)}:${pad(displaySeconds)}`;
  } else {
    return `${pad(displayMinutes)}:${pad(displaySeconds)}`;
  }
}
