import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';

/**
 * Whether the element has a box to draw in (width and height above zero).
 * A tab the layout does not show is `display: none`, and everything in it
 * measures 0 × 0.
 *
 * Made for a child that is drawn only while this is true and measures its
 * own box when its size changes or the window is resized (React Flow does
 * both). The answer is checked on the same two signals and changes
 * synchronously (`flushSync`), and both listeners are registered in a layout
 * effect, before the child registers its own in a passive effect: so the
 * child is gone before it can see its box at zero. `onHide` runs just before
 * that, while the child is still there.
 */
export function useHasSize(ref: RefObject<HTMLElement | null>, onHide?: () => void): boolean {
  const [hasSize, setHasSize] = useState(false);
  const onHideRef = useRef(onHide);
  useLayoutEffect(() => {
    onHideRef.current = onHide;
  });

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      return width > 0 && height > 0;
    };
    let current = measure();
    setHasSize(current);
    const check = () => {
      const next = measure();
      if (next === current) return;
      current = next;
      flushSync(() => {
        if (!next) onHideRef.current?.();
        setHasSize(next);
      });
    };
    const observer = new ResizeObserver(check);
    observer.observe(element);
    window.addEventListener('resize', check);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', check);
    };
  }, [ref]);

  return hasSize;
}
