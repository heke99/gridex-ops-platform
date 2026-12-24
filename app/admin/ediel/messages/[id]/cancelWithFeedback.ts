'use server'
// r4456: 10.2c
import {cancelEdielMessageAction} from '@/app/admin/ediel/actions'

export async function cancelWithFeedback(_previous:string, form:FormData) {
  try {
    await cancelEdielMessageAction(form)
    return ''
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === '55P03') {
      return 'Försök igen om en stund.'
    }
    throw error
  }
}
