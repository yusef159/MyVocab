import { useEffect, useRef, useState } from 'react';

export default function AnimatedNumber({ value, ready, animate }: {
  value: number;
  ready: boolean;
  animate: boolean;
}) {
  const current = useRef(0);
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    if (!animate) {
      current.current = value;
      setDisplay(value);
      return;
    }
    if (!ready || current.current === value) return;

    const from = current.current;
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const progress = Math.min((now - start) / 700, 1);
      const eased = 1 - (1 - progress) ** 3;
      current.current = Math.round(from + (value - from) * eased);
      setDisplay(current.current);
      if (progress < 1) frame = requestAnimationFrame(tick);
    });

    return () => cancelAnimationFrame(frame);
  }, [animate, ready, value]);

  return (
    <>
      <span aria-hidden="true">{animate ? (ready ? display : 0) : value}</span>
      <span className="sr-only">{value}</span>
    </>
  );
}
