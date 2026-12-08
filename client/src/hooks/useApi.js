import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api/client'

/** GET a resource; returns { data, error, loading, reload }. Pass null path to skip. */
export function useApi(path, deps = []) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(Boolean(path))
  const seq = useRef(0)
  const reload = useCallback(async () => {
    if (!path) return
    const n = ++seq.current
    try {
      const d = await api.get(path)
      if (n === seq.current) {
        setData(d)
        setError(null)
      }
    } catch (e) {
      if (n === seq.current) setError(e)
    } finally {
      if (n === seq.current) setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps])
  useEffect(() => {
    setLoading(Boolean(path))
    reload()
  }, [reload, path])
  return { data, error, loading, reload, setData }
}

/** Debounced callback (coalesces bursts of socket events into one refetch). */
export function useDebounced(fn, ms = 300) {
  const t = useRef()
  const f = useRef(fn)
  f.current = fn
  return useCallback((...a) => {
    clearTimeout(t.current)
    t.current = setTimeout(() => f.current(...a), ms)
  }, [ms])
}
