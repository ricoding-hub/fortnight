import { create } from 'zustand'
import { textoDeAviso } from '@/lib/dbErrors'
import { registrarError } from '@/lib/ultimoError'

export type ToastType = 'success' | 'error' | 'warning' | 'info'

export interface Toast {
  id: string
  type: ToastType
  title: string
  message?: string
  duration?: number // ms
  /** Una acción junto al aviso, p. ej. «Deshacer». */
  action?: { label: string; onClick: () => void }
}

interface ToastStore {
  toasts: Toast[]
  addToast: (toast: Omit<Toast, 'id'>) => void
  removeToast: (id: string) => void
}

let toastId = 0

export const useToastStore = create<ToastStore>((set) => ({
  toasts: [],
  addToast: (toast) => {
    const id = `toast-${++toastId}`
    set((state) => ({
      // Un solo «Deshacer» a la vez, el de lo último que hiciste: resolviendo una
      // lista rápido se apilaban hasta tapar la pantalla.
      toasts: [...(toast.action ? state.toasts.filter((t) => !t.action) : state.toasts), { ...toast, id }],
    }))

    const duration = toast.duration ?? 4000
    if (duration > 0) {
      setTimeout(() => {
        set((state) => ({
          toasts: state.toasts.filter((t) => t.id !== id),
        }))
      }, duration)
    }
  },
  removeToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    })),
}))

export function useToast() {
  const addToast = useToastStore((state) => state.addToast)

  return {
    success: (title: string, message?: string, duration?: number) =>
      addToast({ type: 'success', title, message, duration }),
    error: (title: string, message?: string, duration?: number) =>
      addToast({ type: 'error', title, message, duration }),
    warning: (title: string, message?: string, duration?: number) =>
      addToast({ type: 'warning', title, message, duration }),
    info: (title: string, message?: string, duration?: number) =>
      addToast({ type: 'info', title, message, duration }),
    /** Algo que se puede revertir: el aviso dura más y trae «Deshacer». */
    deshacer: (title: string, message: string | undefined, onClick: () => void) =>
      addToast({ type: 'success', title, message, duration: 7000, action: { label: 'Deshacer', onClick } }),
    /**
     * Un guardado que falló: dice la causa en español con su código (red,
     * sesión, migración que falta, regla de la base…) en vez de un genérico, y
     * lo deja anotado para «Estado de la base».
     */
    fallo: (title: string, err: unknown) => {
      const x = registrarError(title, err)
      addToast({ type: 'error', title, message: textoDeAviso(x), duration: 8000 })
      return x
    },
  }
}
