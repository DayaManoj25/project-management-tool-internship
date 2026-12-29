// A FAKE Socket.IO connection for tests (setup.ts swaps it in for the real
// socket.io-client). Tests play the server:
//   const socket = lastSocket()
//   socket.serverConnect()                      // the connection opens
//   socket.serverSend('project:changed', {...}) // a message arrives
//   socket.emitted                              // what the app sent

type Listener = (...args: never[]) => void
type AuthOption = Record<string, unknown> | ((send: (data: Record<string, unknown>) => void) => void)

export class FakeSocket {
  connected = false
  connectCalls = 0
  emitted: { event: string; args: unknown[] }[] = []
  // The token sent with each connection attempt (like the real handshake)
  sentTokens: unknown[] = []
  // What the "server" answers to project:join
  joinResult: { ok: boolean; error?: string } = { ok: true }
  private listeners = new Map<string, Set<Listener>>()

  private readonly options: { auth?: AuthOption }

  constructor(options: { auth?: AuthOption } = {}) {
    this.options = options
  }

  on(event: string, listener: Listener) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set())
    this.listeners.get(event)!.add(listener)
    return this
  }

  off(event: string, listener: Listener) {
    this.listeners.get(event)?.delete(listener)
    return this
  }

  emit(event: string, ...args: unknown[]) {
    this.emitted.push({ event, args })
    const ack = args.at(-1)
    if (event === 'project:join' && typeof ack === 'function') ack(this.joinResult)
    return this
  }

  connect() {
    this.connectCalls += 1 // the test decides when it actually opens (serverConnect)
    const { auth } = this.options
    if (typeof auth === 'function') auth((data) => this.sentTokens.push(data.token))
    else this.sentTokens.push(auth?.token)
    return this
  }

  disconnect() {
    if (this.connected) {
      this.connected = false
      this.fire('disconnect', 'io client disconnect')
    }
    return this
  }

  // ---- test controls ("the server side") ----
  serverConnect() {
    this.connected = true
    this.fire('connect')
  }

  serverDisconnect(reason = 'transport close') {
    this.connected = false
    this.fire('disconnect', reason)
  }

  serverRefuse(code: string) {
    this.fire('connect_error', Object.assign(new Error('refused'), { data: { code } }))
  }

  serverSend(event: string, ...args: unknown[]) {
    this.fire(event, ...args)
  }

  joins() {
    return this.emitted.filter((e) => e.event === 'project:join').map((e) => e.args[0])
  }

  private fire(event: string, ...args: unknown[]) {
    for (const listener of [...(this.listeners.get(event) ?? [])]) (listener as (...a: unknown[]) => void)(...args)
  }
}

export const sockets: FakeSocket[] = []
export const lastSocket = (): FakeSocket => {
  const socket = sockets.at(-1)
  if (!socket) throw new Error('the app has not created a socket')
  return socket
}

export function createFakeSocket(options?: { auth?: AuthOption }) {
  const socket = new FakeSocket(options)
  sockets.push(socket)
  return socket
}
