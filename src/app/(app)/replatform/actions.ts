'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { getMe } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'

const Patch = z.object({
  owner_id: z.uuid().nullable().optional(),
  target_on: z.iso.date().nullable().optional(),
  status: z.enum(['not_started', 'in_progress', 'blocked', 'done']).optional(),
  done_check: z.string().trim().max(1000).nullable().optional(),
}).refine((p) => Object.keys(p).length > 0, 'Nothing to save')

/** Owner, target date, status or done-check of re-platform tasks, one or many at once. */
export async function updateRoadmapTasks(ids: string[], patch: z.input<typeof Patch>): Promise<{ error?: string }> {
  await getMe()
  const list = z.array(z.uuid()).min(1).max(200).safeParse(ids)
  const p = Patch.safeParse(patch)
  if (!list.success || !p.success) return { error: p.success ? 'No tasks given' : p.error.issues[0]?.message ?? 'Nothing valid to save' }
  const { error } = await (await createClient()).from('roadmap_tasks').update(p.data).in('id', list.data)
  if (error) return { error: error.message }
  revalidatePath('/replatform')
  return {}
}

const NewTicket = z.object({
  task_id: z.uuid(),
  title: z.string().trim().min(3, 'The title needs at least 3 characters').max(300, 'Keep the title under 300 characters'),
  description: z.string().trim().max(20000).optional(),
  severity: z.enum(['Critical', 'High', 'Medium', 'Low'], 'Pick a severity'),
  owner_id: z.uuid().optional().or(z.literal('')),
})

/**
 * A ticket for a re-platform task: ENG-n, tied to the task and outside every sprint, so it stays out
 * of the release's boards and counts. The task's owner checks it when it is ready.
 */
export async function raiseRoadmapTicket(formData: FormData) {
  const me = await getMe()
  const v = NewTicket.safeParse(Object.fromEntries(formData))
  const taskNum = String(formData.get('task_num') ?? '')
  const back = `/replatform/${encodeURIComponent(taskNum)}`
  if (!v.success) redirect(`${back}?error=${encodeURIComponent(v.error.issues[0]?.message ?? 'Check the form')}`)
  const supabase = await createClient()
  const { data: task } = await supabase.from('roadmap_tasks').select('id, num, owner_id').eq('id', v.data.task_id).maybeSingle()
  if (!task) redirect(`${back}?error=${encodeURIComponent('That task is gone')}`)
  const { data: key, error: keyError } = await supabase.rpc('next_ticket_key', { prefix: 'ENG' })
  if (keyError) redirect(`${back}?error=${encodeURIComponent(keyError.message)}`)
  const { error } = await supabase.from('tickets').insert({
    key: String(key), kind: 'task', title: v.data.title, description: v.data.description || null, severity: v.data.severity,
    roadmap_task_id: task.id, owner_id: v.data.owner_id || null, tester_id: task.owner_id ?? me.id, created_by: me.id,
  })
  if (error) redirect(`${back}?error=${encodeURIComponent(error.message)}`)
  revalidatePath('/', 'layout')
  redirect(`${back}?ok=${encodeURIComponent(`${key} raised`)}`)
}
