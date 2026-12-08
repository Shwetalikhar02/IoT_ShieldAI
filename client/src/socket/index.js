import { io } from 'socket.io-client'
import { useEffect, useRef } from 'react'
import { getApiUrl, getToken } from '../api/client'

let socket = null

export function getSocket() {
  if (!socket) {
    socket = io(getApiUrl() || undefined, { auth: { token: getToken() }, transports: ['websocket', 'polling'] })
  }
  return socket
}

// a new backend address means a new connection
if (typeof window !== 'undefined') window.addEventListener('shieldai:api-changed', () => disconnectSocket())

export function disconnectSocket() {
  socket?.disconnect()
  socket = null
}

/** Subscribe to a socket event for the lifetime of the component. */
export function useSocketEvent(event, handler) {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    const s = getSocket()
    const fn = (data) => ref.current(data)
    s.on(event, fn)
    return () => s.off(event, fn)
  }, [event])
}

/** Join the project room so project-scoped events arrive. */
export function useProjectRoom(projectId) {
  useEffect(() => {
    if (!projectId) return
    const s = getSocket()
    const join = () => s.emit('join', { projectId })
    join()
    s.on('connect', join)
    return () => {
      s.off('connect', join)
      s.emit('leave', { projectId })
    }
  }, [projectId])
}
