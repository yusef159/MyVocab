import { createContext, useContext, useEffect, useState } from 'react';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export const ViewportAnimationContext = createContext(false);

export function useViewportAnimation(threshold = 0.25) {
  const enabled = useContext(ViewportAnimationContext);
  const [element, ref] = useState<HTMLElement | null>(null);
  const [entered, setEntered] = useState(false);
  const [allowsMotion, setAllowsMotion] = useState(() =>
    typeof IntersectionObserver !== 'undefined' && !window.matchMedia(REDUCED_MOTION_QUERY).matches,
  );
  const animate = enabled && allowsMotion;

  useEffect(() => {
    if (!enabled) return;
    const preference = window.matchMedia(REDUCED_MOTION_QUERY);
    const updatePreference = () => setAllowsMotion(typeof IntersectionObserver !== 'undefined' && !preference.matches);
    updatePreference();
    preference.addEventListener('change', updatePreference);
    return () => preference.removeEventListener('change', updatePreference);
  }, [enabled]);

  useEffect(() => {
    if (!element || entered || !animate) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.intersectionRatio >= threshold) {
        setEntered(true);
        observer.disconnect();
      }
    }, { threshold });
    observer.observe(element);
    return () => observer.disconnect();
  }, [animate, element, entered, threshold]);

  return { ref, ready: entered || !animate, animate };
}
