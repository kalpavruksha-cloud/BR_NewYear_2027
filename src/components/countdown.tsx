'use client';

import { useEffect, useState } from 'react';

export function Countdown({ starts, initialTime }: { starts: string; initialTime: number }) {
  const [now, setNow] = useState(initialTime);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.floor((Date.parse(starts) - now) / 1000);
  if (seconds <= 0) return null;
  return <div className="countdown" aria-label="Countdown to event">
    <span><b>{Math.floor(seconds / 86400)}</b>Days</span><span><b>{Math.floor(seconds / 3600) % 24}</b>Hours</span>
    <span><b>{Math.floor(seconds / 60) % 60}</b>Minutes</span><span><b>{seconds % 60}</b>Seconds</span>
  </div>;
}
