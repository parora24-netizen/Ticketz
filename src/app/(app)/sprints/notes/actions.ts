'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getMe } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'

const Note = z.object({
  zone: z.string().trim().min(1).max(100),
  area_id: z.uuid().nullable(),
  field: z.enum(['working', 'gaps']),
  text: z.string().trim().max(1000, 'Keep it to one line (under 1,000 characters)'),
})

/** One line on a zone or a page: what works well, or the gaps. Empty clears it. */
export async function saveQualityNote(input: z.input<typeof Note>): Promise<{ error?: string; at?: string }> {
  await getMe()
  const p = Note.safeParse(input)
  if (!p.success) return { error: p.error.issues[0]?.message ?? 'Nothing valid to save' }
  const { zone, area_id, field, text } = p.data
  const db = await createClient()
  const find = db.from('quality_notes').select('id').eq('zone', zone)
  const { data: existing } = await (area_id ? find.eq('area_id', area_id) : find.is('area_id', null)).maybeSingle()
  const value = text || null
  const { data, error } = existing
    ? await db.from('quality_notes').update({ [field]: value }).eq('id', existing.id).select('updated_at').single()
    : await db.from('quality_notes').insert({ zone, area_id, [field]: value }).select('updated_at').single()
  if (error) return { error: error.message }
  revalidatePath('/sprints/notes')
  revalidatePath('/sprints')
  return { at: data.updated_at }
}
