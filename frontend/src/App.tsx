import { useEffect, useState } from 'react'

// Shape of the JSON our backend returns from /api/v1/health
type Health = { status: string; timestamp: string }

export default function App() {
  // "State" = data the component remembers. When it changes, React re-draws the page.
  const [health, setHealth] = useState<Health | null>(null)
  const [error, setError] = useState<string | null>(null)

  // useEffect runs code AFTER the page first appears. The empty [] means "only once".
  useEffect(() => {
    // Relative URL (no "http://localhost:4000"): the browser sends this to the
    // SAME address the page came from (Nginx), and Nginx forwards /api to the backend.
    fetch('/api/v1/health')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return res.json() as Promise<Health>
      })
      .then(setHealth)
      .catch((err: Error) => setError(err.message))
  }, [])

  return (
    <main className="page">
      <h1>TeamFlow</h1>
      <p>Project and team management platform.</p>

      <section className="card">
        <h2>Backend status</h2>
        {error && <p className="bad">Cannot reach API: {error}</p>}
        {!error && !health && <p>Checking…</p>}
        {health && (
          <p className="good">
            API is {health.status} (checked at {new Date(health.timestamp).toLocaleTimeString()})
          </p>
        )}
      </section>
    </main>
  )
}
