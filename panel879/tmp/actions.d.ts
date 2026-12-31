declare module '*/recipient-actions' {
  type Flags={approved:false;sendAuthorized:false}
  export function prepareRecipientStepsAction(): Promise<Flags & ({status:'prepared'; companyName:string; items:{id:string;key:string}[]}|{status:'unavailable'})>
  export function runRecipientStepAction(input:unknown): Promise<Flags & ({status:'checked'|'held'|'receipt_unknown'|'recorded_unconfirmed';id:string}|{status:'review_required'})>
}
