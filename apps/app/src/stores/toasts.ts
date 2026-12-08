import { create } from 'zustand';

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: number;
  message: string;
  tone: 'neutral' | 'danger';
  action?: ToastAction;
  /** Milliseconds until it disappears on its own. */
  duration: number;
}

export interface ToastInput {
  message: string;
  tone?: Toast['tone'];
  action?: ToastAction;
  duration?: number;
}

interface ToastState {
  toasts: Toast[];
  push: (toast: ToastInput) => number;
  dismiss: (id: number) => void;
}

/** At most this many toasts are visible; older ones make way. */
const LIMIT = 3;
let nextId = 1;

export const useToasts = create<ToastState>()((set) => ({
  toasts: [],
  push: ({ message, tone = 'neutral', action, duration }) => {
    const id = nextId++;
    const toast: Toast = {
      id,
      message,
      tone,
      // Toasts with an action stay longer so there is time to use it.
      duration: duration ?? (action ? 6000 : 3500),
      ...(action ? { action } : {}),
    };
    set((state) => ({ toasts: [...state.toasts, toast].slice(-LIMIT) }));
    return id;
  },
  dismiss: (id) => {
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
  },
}));

/** Shows a toast from anywhere, including outside React. */
export function toast(input: ToastInput | string): number {
  return useToasts.getState().push(typeof input === 'string' ? { message: input } : input);
}
