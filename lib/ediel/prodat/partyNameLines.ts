/** P26.A Bilaga 3: ett företagsnamn över 35 tecken fortsätter i det andra fältet, och mottagaren fogar ihop dem.
 * Är det första fältet 34 tecken lägger mottagaren till ett blanksteg. Namnet delas så att det blir helt igen.
 * För en privatperson får hela namnet bara stå i det första fältet. Null när namnet inte får plats. Inget klipps. */
export function invoiceeNameLines(name:string,company:boolean):string[]|null{
 if(name.length<=35)return[name]
 if(!company)return null
 for(let at=35;at>0;at--){
  const space=name[at]===' '
  if(at===34?!space:space||name[at-1]===' ')continue
  const rest=name.slice(space?at+1:at)
  if(rest.length>35)return null
  if(!rest.startsWith(' ')&&name[at-1]!==' ')return[name.slice(0,at),rest]
 }
 return null
}
