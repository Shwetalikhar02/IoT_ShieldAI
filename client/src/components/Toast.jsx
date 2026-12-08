import { createContext, useCallback, useContext, useState } from 'react'
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react'

const Ctx = createContext(() => {})
export const useToast = () => useContext(Ctx)

export function ToastProvider({ children }) {
  const [items, setItems] = useState([])
  const push = useCallback((msg, type = 'info') => {
    const id = Math.random()
    setItems((x) => [...x.slice(-3), { id, msg, type }])
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 5000)
  }, [])
  const Icon = { success: CheckCircle2, error: AlertTriangle, info: Info }
  const tone = { success: 'border-emerald-800 text-emerald-200', error: 'border-red-800 text-red-200', info: 'border-slate-700 text-slate-200' }
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="fixed bottom-4 right-4 z-50 flex w-96 flex-col gap-2">
        {items.map((t) => {
          const I = Icon[t.type]
          return (
            <div key={t.id} className={`flex items-start gap-2 rounded-lg border bg-ink-900/95 px-3 py-2.5 text-sm shadow-xl backdrop-blur ${tone[t.type]}`}>
              <I className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="flex-1">{t.msg}</div>
              <button onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))} className="text-slate-500 hover:text-slate-300"><X className="h-4 w-4" /></button>
            </div>
          )
        })}
      </div>
    </Ctx.Provider>
  )
}
