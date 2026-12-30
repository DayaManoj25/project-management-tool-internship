import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { useAuth } from '../../auth/auth-context'
import { ghostButton, primaryButton } from '../../components/PageHeader'
import { SidePanel } from '../../components/SidePanel'
import { api, formError } from '../../lib/api'
import { panelInput } from '../../lib/form-styles'
import type { Workspace } from '../../lib/types'

const NEW = 'new'

// New project: managers and admins. It belongs to a workspace you own (admins:
// any), or to a new one created on the spot. Afterwards its board opens.
export function CreateProjectPanel({ onClose }: { onClose: () => void }) {
  const { state } = useAuth()
  const me = state.status === 'authenticated' ? state.user : null
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [chosen, setChosen] = useState<string | null>(null)
  const [workspaceName, setWorkspaceName] = useState('')
  const [problem, setProblem] = useState<string | null>(null)

  const {
    data,
    error: loadError,
    refetch,
  } = useQuery({
    queryKey: ['workspaces'],
    queryFn: ({ signal }) => api<{ workspaces: Workspace[] }>('/workspaces', { signal }),
  })
  // The list also has workspaces you only work in; the server would refuse those
  const mine = (data?.workspaces ?? []).filter((w) => me?.role === 'ADMIN' || w.owner.id === me?.id)
  const workspace = chosen ?? (mine[0] ? String(mine[0].id) : NEW)

  const create = useMutation({
    mutationFn: async () => {
      let workspaceId = Number(workspace)
      if (workspace === NEW) {
        const created = await api<{ workspace: Workspace }>('/workspaces', { method: 'POST', body: { name: workspaceName.trim() } })
        workspaceId = created.workspace.id
        // Remember it: if creating the project fails now, trying again must
        // use this workspace, not create a second one
        await queryClient.invalidateQueries({ queryKey: ['workspaces'] })
        setChosen(String(workspaceId))
      }
      const body = { workspaceId, name: name.trim(), ...(description.trim() && { description: description.trim() }) }
      return api<{ project: { id: number } }>('/projects', { method: 'POST', body })
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['projects'] })
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      void queryClient.invalidateQueries({ queryKey: ['activity'] })
    },
  })

  function close() {
    // The request can't be called back: closing now could lead to a second try
    // and two identical projects
    if (create.isPending) return
    if ((name || description || workspaceName) && !window.confirm('Discard this project?')) return
    onClose()
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (create.isPending) return
    // Checked before anything is sent: a name of only spaces passes "required",
    // and the new workspace would already exist when the project is refused
    const missing = !name.trim() ? 'Enter a project name' : workspace === NEW && !workspaceName.trim() ? 'Enter a workspace name' : null
    setProblem(missing)
    if (missing) return
    // Given here, not above: this callback doesn't run if the page was left meanwhile
    create.mutate(undefined, { onSuccess: ({ project }) => void navigate(`/projects/${project.id}`) })
  }

  const error = problem ?? (create.error && formError(create.error))
  return (
    <SidePanel title="New project" onClose={close}>
      {!data ? (
        // No form without the list: it would look as if you had no workspace
        // and lead to creating the same one twice
        loadError ? (
          <div className="space-y-3 text-sm">
            <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-danger">
              Could not load your workspaces: {formError(loadError)}
            </p>
            <button type="button" className={ghostButton} onClick={() => void refetch()}>
              Try again
            </button>
          </div>
        ) : (
          <p className="text-sm text-muted">Loading…</p>
        )
      ) : (
        <form onSubmit={submit} aria-label="New project" className="space-y-4 text-sm">
          {error && (
            <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-danger">
              {error}
            </p>
          )}
          <label className="block">
            <span className="font-medium">Project name</span>
            <input required autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} className={panelInput} />
          </label>
          <label className="block">
            <span className="font-medium">Description</span> <span className="text-muted">(optional)</span>
            <textarea
              rows={4}
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={panelInput}
            />
          </label>
          <label className="block">
            <span className="font-medium">Workspace</span>
            <select value={workspace} onChange={(e) => setChosen(e.target.value)} className={panelInput}>
              {mine.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
              <option value={NEW}>New workspace…</option>
            </select>
          </label>
          {workspace === NEW && (
            <label className="block">
              <span className="font-medium">Workspace name</span>
              <input
                required
                maxLength={100}
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                placeholder="e.g. a department"
                className={panelInput}
              />
            </label>
          )}
          <p className="text-muted">You become the owner of the project.</p>
          <button type="submit" disabled={create.isPending} className={primaryButton}>
            {create.isPending ? 'Creating…' : 'Create project'}
          </button>
        </form>
      )}
    </SidePanel>
  )
}
