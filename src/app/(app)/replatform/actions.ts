'use server'

import { revalidatePath } from 'next/cache'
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
