const pad = (value: number) => String(value).padStart(2, '0');

export function localMinute(date: Date): string {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Displays the stored UTC time in units of seconds, paired with the corresponding UTC offset of the execution
 * host's local time.
 */
export function localTimestamp(iso: string): string {
  const date = new Date(iso);
  const offset = -date.getTimezoneOffset();
  const minutes = Math.abs(offset);
  const zone = `${offset < 0 ? '-' : '+'}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  return `${localMinute(date).replace(' ', 'T')}:${pad(date.getSeconds())}${zone}`;
}
