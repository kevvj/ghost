import { useEffect, useRef, useState } from 'react';

type Historial = { past: unknown[]; present: unknown; future: unknown[] };

// Por proyecto y en memoria: sigue ahí al salir al menú y volver, hasta cerrar la app.
const todos = new Map<string, Historial>();
const MAX = 100;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Deshacer y rehacer, un cambio a la vez. Mientras el dedo está en la pantalla (arrastrar, mantener
 * presionado) todo cuenta como un solo cambio; lo que cambia sin tocar (pegar el corte al fotograma,
 * escribir un texto) se suma al último.
 * `touch` va en la vista raíz del editor. `ready`: el estado inicial ya está completo.
 */
export function useHistorial<T>(id: string, value: T, restore: (v: T) => void, ready: boolean) {
  const [, redraw] = useState(0);
  const now = useRef(value);
  now.current = value;
  const down = useRef(false); // dedo en la pantalla
  const fresh = useRef(false); // hubo un toque desde el último cambio guardado
  const dirty = useRef(false); // cambió con el dedo puesto: se guarda al soltar

  const commit = () => {
    const h = todos.get(id);
    dirty.current = false;
    if (!h || same(h.present, now.current)) return;
    if (fresh.current) {
      h.past.push(h.present);
      if (h.past.length > MAX) h.past.shift();
    }
    h.present = now.current;
    h.future = [];
    fresh.current = false;
    redraw((n) => n + 1);
  };

  const key = JSON.stringify(value);
  useEffect(() => {
    if (!ready) return;
    if (!todos.has(id)) todos.set(id, { past: [], present: now.current, future: [] });
    else if (down.current) dirty.current = true;
    else commit();
  }, [key, ready]);

  const move = (from: 'past' | 'future', to: 'past' | 'future') => {
    if (dirty.current) commit();
    const h = todos.get(id);
    if (!h?.[from].length) return;
    h[to].push(h.present);
    h.present = h[from].pop();
    restore(h.present as T);
    redraw((n) => n + 1);
  };

  const lift = (e: { nativeEvent: { touches: readonly unknown[] } }) => {
    if (e.nativeEvent.touches.length) return;
    down.current = false;
    setTimeout(() => { if (dirty.current) commit(); }, 0);
  };

  const h = todos.get(id);
  return {
    undo: () => move('past', 'future'),
    redo: () => move('future', 'past'),
    canUndo: !!h?.past.length,
    canRedo: !!h?.future.length,
    /** Lo próximo que cambie es un cambio aparte, aunque llegue después de soltar. */
    mark: () => { fresh.current = true; },
    touch: {
      onTouchStart: () => { down.current = true; fresh.current = true; },
      onTouchEnd: lift,
      onTouchCancel: lift,
    },
  };
}
