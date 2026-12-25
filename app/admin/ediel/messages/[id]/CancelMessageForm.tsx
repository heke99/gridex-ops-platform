'use client'
// r4456: 10.2c
import {useActionState} from 'react'
import {cancelWithFeedback} from './cancelWithFeedback'

export function CancelMessageForm({messageId}:{messageId:string}) {
 const [feedback,action,pending] = useActionState(cancelWithFeedback,'')
 return <form action={action}>
 <input type="hidden" name="edielMessageId" value={messageId} />
 <input type="hidden" name="reason" value="Dold från meddelandedetalj för renare Ediel-testvy." />
 <button
 type="submit" disabled={pending}
 className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-700"
 >
 Dölj från arbetsvy
 </button>
 <span role="status" className="ml-2 text-sm text-amber-900">{feedback}</span>
 </form>
}
