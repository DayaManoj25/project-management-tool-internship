import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, FileArchive, FileImage, FileSpreadsheet, FileText, Paperclip, Trash2 } from 'lucide-react'
import { useRef, useState, type ChangeEvent } from 'react'
import { useAuth } from '../../auth/auth-context'
import { timeAgo } from '../../lib/activity'
import { api, apiBlob } from '../../lib/api'
import { ALLOWED_EXTENSIONS, checkFile } from '../../lib/attachments'
import { formatBytes } from '../../lib/format'
import type { Attachment, ProjectMember } from '../../lib/types'

function iconFor(mime: string) {
  if (mime.startsWith('image/')) return FileImage
  if (mime.includes('spreadsheet') || mime === 'text/csv') return FileSpreadsheet
  if (mime === 'application/zip') return FileArchive
  return FileText
}

// Download: fetch the file WITH our Authorization header, then hand the
// browser a temporary local URL for it and click a hidden link.
async function download(taskId: number, attachment: Attachment) {
  const blob = await apiBlob(`/tasks/${taskId}/attachments/${attachment.id}`)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = attachment.filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000) // free the memory once the download started
}

export function AttachmentsSection({
  taskId,
  projectId,
  members,
  readOnly,
}: {
  taskId: number
  projectId: number
  members: ProjectMember[]
  readOnly: boolean
}) {
  const queryClient = useQueryClient()
  const { state } = useAuth()
  const me = state.status === 'authenticated' ? state.user : null
  const input = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string | null>(null)

  const { data } = useQuery({
    queryKey: ['attachments', taskId],
    queryFn: ({ signal }) => api<{ attachments: Attachment[] }>(`/tasks/${taskId}/attachments`, { signal }),
  })
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['attachments', taskId] })
    void queryClient.invalidateQueries({ queryKey: ['tasks', projectId] }) // paperclip counts on cards
    void queryClient.invalidateQueries({ queryKey: ['activity'] })
  }
  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData()
      form.append('file', file)
      return api(`/tasks/${taskId}/attachments`, { method: 'POST', body: form })
    },
    onSuccess: refresh,
    onError: (err) => setProblem(err.message),
  })
  const remove = useMutation({
    mutationFn: (id: number) => api(`/tasks/${taskId}/attachments/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
    onError: (err) => setProblem(err.message),
  })

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = '' // choosing the same file again still triggers a change
    if (!file) return
    const error = checkFile(file)
    setProblem(error)
    if (!error) upload.mutate(file)
  }

  // Who may delete: the uploader, a project owner, or an admin (the server decides; this only hides the button)
  const myRole = members.find((m) => m.userId === me?.id)?.projectRole
  const canModerate = me?.role === 'ADMIN' || myRole === 'OWNER'
  const attachments = data?.attachments ?? []

  return (
    <section aria-labelledby="task-attachments" className="mt-8 border-t border-line pt-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 id="task-attachments" className="text-sm font-semibold">
          Attachments {attachments.length > 0 && <span className="font-normal text-muted">({attachments.length})</span>}
        </h3>
        {!readOnly && (
          <>
            <button
              type="button"
              onClick={() => input.current?.click()}
              disabled={upload.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm text-accent hover:bg-accent-soft disabled:opacity-60"
            >
              <Paperclip size={14} aria-hidden /> {upload.isPending ? 'Uploading…' : 'Attach file'}
            </button>
            <input
              ref={input}
              type="file"
              className="hidden"
              aria-label="Choose a file to attach"
              accept={ALLOWED_EXTENSIONS.map((e) => `.${e}`).join(',')}
              onChange={choose}
            />
          </>
        )}
      </div>
      {problem && (
        <p role="alert" className="mb-2 text-sm text-danger">
          {problem}
        </p>
      )}
      {attachments.length === 0 ? (
        <p className="text-sm text-muted">No files attached.</p>
      ) : (
        <ul className="space-y-2">
          {attachments.map((a) => {
            const Icon = iconFor(a.mimeType)
            return (
              <li key={a.id} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2 text-sm">
                <Icon size={18} className="shrink-0 text-muted" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium" title={a.filename}>
                    {a.filename}
                  </p>
                  <p className="text-xs text-muted">
                    {formatBytes(a.size)} · {a.uploadedBy?.name ?? 'Former member'} · {timeAgo(a.createdAt)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => download(taskId, a).catch((err: Error) => setProblem(`Download failed: ${err.message}`))}
                  aria-label={`Download ${a.filename}`}
                  className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-ink"
                >
                  <Download size={15} aria-hidden />
                </button>
                {!readOnly && (a.uploadedBy?.id === me?.id || canModerate) && (
                  <button
                    type="button"
                    onClick={() => window.confirm(`Delete “${a.filename}”?`) && remove.mutate(a.id)}
                    aria-label={`Delete ${a.filename}`}
                    className="rounded-lg p-1.5 text-faint hover:text-danger"
                  >
                    <Trash2 size={15} aria-hidden />
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
