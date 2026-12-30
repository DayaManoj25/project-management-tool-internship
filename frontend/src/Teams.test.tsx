import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setAccessToken } from './lib/api'
import type { OrgNode, TeamBoard, User } from './lib/types'
import { fakeBackend, json } from './test/fake-backend'
import { renderApp } from './test/render-app'

// Creating and managing a team (admins), against a small fake server that
// remembers what was changed.

const person = (id: number, name: string, role: User['role'] = 'MEMBER'): User => ({
  id,
  name,
  email: `${name.split(' ')[0]!.toLowerCase()}@teamflow.example`,
  role,
  avatarUrl: null,
  status: 'AVAILABLE',
  createdAt: '2027-01-01T00:00:00.000Z',
})
const ava = person(1, 'Ava Admin', 'ADMIN')
const hana = person(7, 'Hana Kimura')
const leo = person(4, 'Leo Martins')
const priya = person(8, 'Priya Nair')
const zara = person(9, 'Zara Ahmed')

type Member = TeamBoard['members'][number]
const member = (user: User, designation: string, reportsTo: User | null, isLead = false): Member => ({
  user,
  designation,
  isLead,
  reportsTo,
  tasks: { assigned: 0, inProgress: 0, done: 0, overdue: 0 },
})

const refused = (code: string, message: string) => json(409, { error: { code, message } })

// Hana leads Engineering; Leo reports to her and Priya to Leo; Zara has no team
function setup(me: User, extra: Parameters<typeof fakeBackend>[0] = {}) {
  let name = 'Engineering'
  let members = [member(hana, 'Team Lead', null, true), member(leo, 'Frontend Engineer', hana), member(priya, 'QA Engineer', leo)]
  let free = [zara]
  const chart = (managerId: number | null, depth = 0): OrgNode[] =>
    members
      .filter((m) => (m.reportsTo?.id ?? null) === managerId)
      .map((m) => ({
        userId: m.user.id,
        name: m.user.name,
        avatarUrl: null,
        designation: m.designation,
        team: { id: 2, name },
        depth,
        reports: chart(m.user.id, depth + 1),
      }))
  const patch = (id: number, change: (m: Member) => Member) => {
    members = members.map((m) => (m.user.id === id ? change(m) : m))
    return json(200, { member: {} })
  }
  const backend = fakeBackend({
    'POST /auth/refresh': () => json(200, { accessToken: 'token' }),
    'GET /auth/me': () => json(200, { user: me }),
    'GET /teams': () => json(200, { teams: [{ id: 2, name, lead: hana, _count: { members: members.length } }] }),
    'GET /teams/2/board': () => json(200, { board: { id: 2, name, members } }),
    'GET /org-chart': () => json(200, { roots: chart(null) }),
    'GET /users?pageSize=50&team=none': () => json(200, { users: free, page: 1, pageSize: 50, total: free.length }),
    'POST /teams/2/members': () => {
      members = [...members, member(zara, 'Designer', leo)]
      free = []
      return json(201, { member: {} })
    },
    'PATCH /teams/2/members/8': () => patch(8, (m) => ({ ...m, reportsTo: null })),
    'DELETE /teams/2/members/4': () => {
      members = members.filter((m) => m.user.id !== 4).map((m) => (m.reportsTo?.id === 4 ? { ...m, reportsTo: null } : m))
      free = [leo, zara]
      return json(204, null)
    },
    'PATCH /teams/2': (init) => {
      const body = JSON.parse(String(init.body)) as { name?: string; leadId?: number }
      if (body.name) name = body.name
      if (body.leadId) members = members.map((m) => ({ ...m, isLead: m.user.id === body.leadId }))
      return json(200, { team: {} })
    },
    'DELETE /teams/2': () => json(204, null),
    ...extra,
  })
  const sent = (method: string, path: string): unknown =>
    JSON.parse(String(backend.calls.findLast((c) => c.method === method && c.path === path)?.init.body))
  return { ...backend, sent }
}

const optionsOf = (select: HTMLElement) =>
  within(select)
    .getAllByRole('option')
    .map((o) => o.textContent)

beforeEach(() => setAccessToken(null))

describe('creating a team', () => {
  const open = async (user: ReturnType<typeof userEvent.setup>) => {
    renderApp('/teams')
    await user.click(await screen.findByRole('button', { name: 'New team' }))
    return screen.findByRole('dialog', { name: 'New team' })
  }

  it('needs a name and a lead, then opens the new team', async () => {
    const user = userEvent.setup()
    const { sent, count } = setup(ava, {
      'POST /teams': () => json(201, { team: { id: 5 } }),
      'GET /teams/5/board': () => json(200, { board: { id: 5, name: 'Design', members: [member(zara, 'Head of Design', null, true)] } }),
    })
    const panel = await open(user)
    expect(within(panel).getByLabelText('Team name')).toHaveFocus()
    await user.type(within(panel).getByLabelText('Team name'), ' Design {Enter}')
    expect(within(panel).getByRole('alert')).toHaveTextContent('Choose a team lead')
    expect(count('POST', '/teams')).toBe(0)

    const choices = await within(panel).findByRole('list', { name: 'People who can lead the team' })
    expect(within(choices).getAllByRole('button')).toHaveLength(1) // only Zara has no team
    await user.click(within(choices).getByRole('button', { name: 'Choose Zara Ahmed' }))
    expect(within(panel).queryByRole('alert')).not.toBeInTheDocument()
    const title = within(panel).getByLabelText('Their job title')
    expect(title).toHaveValue('Team Lead')
    await user.clear(title)
    await user.type(title, 'Head of Design')
    await user.click(within(panel).getByRole('button', { name: 'Create team' }))

    expect(await screen.findByRole('heading', { name: 'Design' })).toBeInTheDocument()
    expect(screen.getByText(/1 member$/)).toBeInTheDocument()
    expect(sent('POST', '/teams')).toEqual({ name: 'Design', leadId: 9, leadDesignation: 'Head of Design' })
  })

  it("shows the server's reason, and Enter in the search does not create the team", async () => {
    const user = userEvent.setup()
    const { count } = setup(ava, { 'POST /teams': () => refused('TEAM_NAME_TAKEN', 'A team with this name already exists') })
    const panel = await open(user)
    await user.type(within(panel).getByLabelText('Team name'), 'Engineering')
    await user.click(await within(panel).findByRole('button', { name: 'Choose Zara Ahmed' }))
    await user.click(within(panel).getByRole('button', { name: 'Change team lead (now Zara Ahmed)' }))
    const search = within(panel).getByRole('searchbox', { name: 'Find people' })
    expect(search).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(within(panel).queryByRole('alert')).not.toBeInTheDocument() // the form was not sent

    await user.click(await within(panel).findByRole('button', { name: 'Choose Zara Ahmed' }))
    await user.click(within(panel).getByRole('button', { name: 'Create team' }))
    expect(await within(panel).findByRole('alert')).toHaveTextContent('A team with this name already exists')
    expect(count('POST', '/teams')).toBe(1)
    // Another choice, another chance: the old message is gone
    await user.click(within(panel).getByRole('button', { name: 'Change team lead (now Zara Ahmed)' }))
    await user.click(await within(panel).findByRole('button', { name: 'Choose Zara Ahmed' }))
    expect(within(panel).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('asks before throwing away what you typed', async () => {
    const user = userEvent.setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    setup(ava)
    const panel = await open(user)
    await user.type(within(panel).getByLabelText('Team name'), 'Design')
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog', { name: 'New team' })).toBeInTheDocument()
    confirm.mockReturnValue(true)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('is for admins only, and so is managing a team', async () => {
    setup({ ...leo, role: 'MANAGER' })
    const { unmount } = renderApp('/teams')
    await screen.findByText('Engineering')
    expect(screen.queryByRole('button', { name: 'New team' })).not.toBeInTheDocument()
    unmount()
    setAccessToken(null)
    renderApp('/teams/2')
    await screen.findByRole('heading', { name: 'Engineering' })
    expect(screen.queryByRole('button', { name: 'Manage team' })).not.toBeInTheDocument()
  })
})

describe('managing a team', () => {
  const open = async (user: ReturnType<typeof userEvent.setup>) => {
    renderApp('/teams/2')
    await user.click(await screen.findByRole('button', { name: 'Manage team' }))
    return screen.findByRole('dialog', { name: 'Manage team' })
  }

  it('adds someone with a job title and a manager (the lead, unless you choose another)', async () => {
    const user = userEvent.setup()
    const { sent } = setup(ava)
    const panel = await open(user)
    await user.click(await within(panel).findByRole('button', { name: 'Add Zara Ahmed' }))
    const form = within(await within(panel).findByRole('form', { name: 'Add Zara Ahmed' }))
    expect(form.getByLabelText('Job title')).toHaveFocus()
    expect(form.getByLabelText('Reports to')).toHaveDisplayValue('Hana Kimura (Engineering)')
    await user.type(form.getByLabelText('Job title'), 'Designer')
    await user.selectOptions(form.getByLabelText('Reports to'), 'Leo Martins (Engineering)')
    await user.click(form.getByRole('button', { name: 'Add to team' }))

    expect(await within(panel).findByText('Zara Ahmed was added')).toBeInTheDocument()
    expect(sent('POST', '/teams/2/members')).toEqual({ userId: 9, designation: 'Designer', reportsToUserId: 4 })
    expect(within(panel).getByText('Designer · reports to Leo Martins')).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: 'Edit Zara Ahmed' })).toBeInTheDocument()
    expect(await within(panel).findByText(/Everyone is already in a team/)).toBeInTheDocument()
    await waitFor(() => expect(within(panel).getByRole('heading', { name: 'Add people' })).toHaveFocus())
  })

  it('changes only what you changed, and offers no manager who would create a loop', async () => {
    const user = userEvent.setup()
    const { sent, count } = setup(ava)
    const panel = await open(user)
    // Priya reports to Leo, so Leo can't report to Priya (or to himself)
    await user.click(within(panel).getByRole('button', { name: 'Edit Leo Martins' }))
    const leosForm = await within(panel).findByRole('form', { name: 'Edit Leo Martins' })
    expect(optionsOf(within(leosForm).getByLabelText('Reports to'))).toEqual(['Nobody (top of the org chart)', 'Hana Kimura (Engineering)'])
    await user.click(within(leosForm).getByRole('button', { name: 'Save' })) // nothing changed: nothing sent
    expect(within(panel).queryByRole('form', { name: 'Edit Leo Martins' })).not.toBeInTheDocument()
    expect(count('PATCH', '/teams/2/members/4')).toBe(0)

    const editPriya = within(panel).getByRole('button', { name: 'Edit Priya Nair' })
    await user.click(editPriya)
    const form = within(await within(panel).findByRole('form', { name: 'Edit Priya Nair' }))
    await user.selectOptions(form.getByLabelText('Reports to'), 'Nobody (top of the org chart)')
    await user.click(form.getByRole('button', { name: 'Save' }))
    expect(await within(panel).findByText('Priya Nair was updated')).toBeInTheDocument()
    expect(sent('PATCH', '/teams/2/members/8')).toEqual({ reportsToUserId: null })
    expect(within(panel).getByText('QA Engineer · reports to nobody')).toBeInTheDocument()
    await waitFor(() => expect(editPriya).toHaveFocus())
  })

  it('makes someone else the lead; only then can the old lead be removed', async () => {
    const user = userEvent.setup()
    const { sent } = setup(ava)
    const panel = await open(user)
    await user.click(within(panel).getByRole('button', { name: 'Edit Hana Kimura' }))
    expect(within(panel).queryByRole('button', { name: 'Remove from team' })).not.toBeInTheDocument()
    await user.click(within(panel).getByRole('button', { name: 'Edit Leo Martins' }))
    await user.type(await within(panel).findByLabelText('Job title'), ' II')
    await user.click(within(panel).getByRole('button', { name: 'Make team lead' }))
    expect(await within(panel).findByText('Leo Martins is now the team lead')).toBeInTheDocument()
    expect(sent('PATCH', '/teams/2')).toEqual({ leadId: 4 })
    expect(within(panel).getByLabelText('Job title')).toHaveValue('Frontend Engineer II') // typed, not saved, not lost
    vi.spyOn(window, 'confirm').mockReturnValue(true) // "Discard your changes?"
    await user.click(within(panel).getByRole('button', { name: 'Edit Hana Kimura' }))
    expect(within(panel).getByRole('button', { name: 'Remove from team' })).toBeInTheDocument()
  })

  it('says who is affected before removing someone, and does nothing when you say no', async () => {
    const user = userEvent.setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { count } = setup(ava)
    const panel = await open(user)
    await user.click(within(panel).getByRole('button', { name: 'Edit Leo Martins' }))
    await within(panel).findByRole('form', { name: 'Edit Leo Martins' })
    await user.click(within(panel).getByRole('button', { name: 'Remove from team' }))
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('One person reports to them'))
    expect(count('DELETE', '/teams/2/members/4')).toBe(0)

    confirm.mockReturnValue(true)
    await user.click(within(panel).getByRole('button', { name: 'Remove from team' }))
    expect(await within(panel).findByText('Leo Martins was removed')).toBeInTheDocument()
    expect(within(panel).queryByRole('button', { name: 'Edit Leo Martins' })).not.toBeInTheDocument()
    // He is free again, so he can be added
    expect(await within(panel).findByRole('button', { name: 'Add Leo Martins' })).toBeInTheDocument()
  })

  it('renames the team, and still follows a later rename by someone else', async () => {
    const user = userEvent.setup()
    let name = 'Engineering'
    const { sent } = setup(ava, {
      'GET /teams/2/board': () =>
        json(200, { board: { id: 2, name, members: [member(hana, 'Team Lead', null, true), member(leo, 'Engineer', hana)] } }),
      'PATCH /teams/2': (init) => {
        // While this admin changes the lead, someone else renames the team
        name = (JSON.parse(String(init.body)) as { name?: string }).name ?? 'Platform'
        return json(200, { team: {} })
      },
    })
    const panel = await open(user)
    await user.type(within(panel).getByLabelText('Team name'), ' 2{Enter}')
    expect(await within(panel).findByText('The team is now called Engineering 2')).toBeInTheDocument()
    expect(sent('PATCH', '/teams/2')).toEqual({ name: 'Engineering 2' })
    expect(screen.getByRole('heading', { name: 'Engineering 2' })).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: 'Rename' })).toBeDisabled()

    await user.click(within(panel).getByRole('button', { name: 'Edit Leo Martins' }))
    await user.click(within(panel).getByRole('button', { name: 'Make team lead' }))
    expect(await screen.findByRole('heading', { name: 'Platform' })).toBeInTheDocument()
    expect(within(panel).getByLabelText('Team name')).toHaveValue('Platform')
  })

  it('shows why a rename was refused, until you move on to something else', async () => {
    const user = userEvent.setup()
    const { count } = setup(ava, { 'PATCH /teams/2': () => refused('TEAM_NAME_TAKEN', 'A team with this name already exists') })
    const panel = await open(user)
    const rename = within(panel).getByRole('button', { name: 'Rename' })
    expect(rename).toBeDisabled() // nothing changed yet
    await user.type(within(panel).getByLabelText('Team name'), ' 2')
    await user.click(rename)
    expect(await within(panel).findByRole('alert')).toHaveTextContent('A team with this name already exists')
    await waitFor(() => expect(count('GET', '/teams/2/board')).toBe(2)) // the list may be outdated
    await user.click(await within(panel).findByRole('button', { name: 'Add Zara Ahmed' }))
    expect(within(panel).queryByRole('alert')).not.toBeInTheDocument()
  })

  it("does not undo another admin's change that arrives while you are editing", async () => {
    const user = userEvent.setup()
    let leosManager = hana
    let refuse = true
    const { sent, count } = setup(ava, {
      'GET /teams/2/board': () =>
        json(200, {
          board: {
            id: 2,
            name: 'Engineering',
            members: [member(hana, 'Team Lead', null, true), member(priya, 'QA Engineer', null), member(leo, 'Engineer', leosManager)],
          },
        }),
      'PATCH /teams/2/members/4': () => {
        if (!refuse) return json(200, { member: {} })
        refuse = false
        leosManager = priya // meanwhile, someone else gave him another manager
        return json(500, { error: { code: 'INTERNAL', message: 'Something went wrong' } })
      },
      // Priya no longer reports to Leo here, so she may be his manager
      'GET /org-chart': () => json(200, { roots: [] }),
    })
    const panel = await open(user)
    await user.click(within(panel).getByRole('button', { name: 'Edit Leo Martins' }))
    const form = within(await within(panel).findByRole('form', { name: 'Edit Leo Martins' }))
    await user.type(form.getByLabelText('Job title'), ' II')
    await user.click(form.getByRole('button', { name: 'Save' }))
    expect(await within(panel).findByText('Engineer · reports to Priya Nair')).toBeInTheDocument() // the new list is here
    await user.click(form.getByRole('button', { name: 'Save' }))
    expect(await within(panel).findByText('Leo Martins was updated')).toBeInTheDocument()
    expect(count('PATCH', '/teams/2/members/4')).toBe(2)
    expect(sent('PATCH', '/teams/2/members/4')).toEqual({ designation: 'Engineer II' }) // not the old manager
  })

  it('keeps what you typed when the server is down for a moment', async () => {
    const user = userEvent.setup()
    const broken = () => json(400, { error: { code: 'BROKEN', message: 'Something went wrong' } })
    let down = false
    const { count } = setup(ava, {
      'POST /teams/2/members': broken,
      'GET /teams/2/board': () =>
        down ? broken() : json(200, { board: { id: 2, name: 'Engineering', members: [member(hana, 'Lead', null, true)] } }),
    })
    const panel = await open(user)
    await user.click(await within(panel).findByRole('button', { name: 'Add Zara Ahmed' }))
    await user.type(await within(panel).findByLabelText('Job title'), 'Designer')
    down = true
    await user.click(within(panel).getByRole('button', { name: 'Add to team' }))
    expect(await within(panel).findByRole('alert')).toHaveTextContent('Something went wrong')
    await waitFor(() => expect(count('GET', '/teams/2/board')).toBe(2))
    await new Promise((resolve) => setTimeout(resolve, 50)) // time for the failed refresh to reach the screen
    expect(screen.getByLabelText('Job title')).toHaveValue('Designer')
  })

  it('sends "nobody" when the chosen manager has left the team meanwhile, as the list then shows', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { sent } = setup(ava)
    const panel = await open(user)
    await user.click(await within(panel).findByRole('button', { name: 'Add Zara Ahmed' }))
    const form = within(await within(panel).findByRole('form', { name: 'Add Zara Ahmed' }))
    await user.type(form.getByLabelText('Job title'), 'Designer')
    await user.selectOptions(form.getByLabelText('Reports to'), 'Leo Martins (Engineering)')
    expect(form.getByText('This person (or an admin) approves their leave requests.')).toBeInTheDocument()
    await user.click(within(panel).getByRole('button', { name: 'Edit Leo Martins' }))
    await user.click(within(panel).getByRole('button', { name: 'Remove from team' }))
    expect(await within(panel).findByText('Leo Martins was removed')).toBeInTheDocument()

    expect(form.getByLabelText('Reports to')).toHaveDisplayValue('Nobody (top of the org chart)')
    expect(form.getByText('Without a manager, only an admin can approve their leave requests.')).toBeInTheDocument()
    await user.click(form.getByRole('button', { name: 'Add to team' }))
    await waitFor(() => expect(sent('POST', '/teams/2/members')).toEqual({ userId: 9, designation: 'Designer', reportsToUserId: null }))
  })

  it('asks before closing with unsaved input; Escape in a form closes only that form', async () => {
    const user = userEvent.setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    setup(ava)
    const panel = await open(user)
    const edit = within(panel).getByRole('button', { name: 'Edit Leo Martins' })
    await user.click(edit)
    await user.type(await within(panel).findByLabelText('Job title'), ' II')
    await user.click(within(panel).getByRole('button', { name: 'Close' }))
    await user.click(screen.getByRole('button', { name: 'Priya Nair: open tasks and workload' }))
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(within(panel).getByLabelText('Job title')).toHaveValue('Frontend Engineer II')

    await user.type(within(panel).getByLabelText('Job title'), '{Escape}')
    expect(within(panel).queryByLabelText('Job title')).not.toBeInTheDocument()
    expect(edit).toHaveFocus()
    await user.keyboard('{Escape}') // nothing unsaved now: no question
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  it('deletes the team after asking and goes back to the list, without asking for the deleted team again', async () => {
    const user = userEvent.setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { count } = setup(ava)
    const panel = await open(user)
    await user.click(within(panel).getByRole('button', { name: 'Delete team' }))
    expect(count('DELETE', '/teams/2')).toBe(0)
    confirm.mockReturnValue(true)
    await user.click(within(panel).getByRole('button', { name: 'Delete team' }))
    expect(await screen.findByRole('heading', { name: 'Teams' })).toBeInTheDocument()
    expect(count('GET', '/teams/2/board')).toBe(1)
  })

  it('offers a retry when the possible managers cannot be loaded', async () => {
    const user = userEvent.setup()
    let down = true
    setup(ava, {
      'GET /org-chart': () =>
        down ? json(500, { error: { code: 'INTERNAL', message: 'Something went wrong' } }) : json(200, { roots: [] }),
    })
    const panel = await open(user)
    await user.click(within(panel).getByRole('button', { name: 'Edit Leo Martins' }))
    expect(await within(panel).findByRole('alert')).toHaveTextContent('Could not load the possible managers')
    // It can't count who reports to him now, so it says it in general
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await user.click(within(panel).getByRole('button', { name: 'Remove from team' }))
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Anyone who reports to them will report to nobody'))
    down = false
    await user.click(within(panel).getByRole('button', { name: 'Try again' }))
    expect(await within(panel).findByRole('form', { name: 'Edit Leo Martins' })).toBeInTheDocument()
  })
})
