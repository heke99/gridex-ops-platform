/** The functions that the readers of a received PRODAT call before they split its text (R5.22, GR.08, GR.20): the Z02 reading, and
 * the blank last fields of Z04 and Z14. Tests that install single functions from the captured schema need them too. Each one is
 * left out until the captured schema has it: until then no captured function calls it. */
export function z02ReadingSql(schema:string):string{
 return ['z02_readable_wire_v1','received_prodat_spacing_v1','technical_prodat_spacing_v1'].map(name=>{
  const start=schema.indexOf(`CREATE FUNCTION gridex_received_sources.${name}(`)
  if(start<0)return ''
  const rest=schema.slice(start),tag=/\bAS (\$\w*\$)/.exec(rest)
  const end=tag?rest.indexOf(tag[1]+';',tag.index+tag[0].length):-1
  if(!tag||end<0)throw new Error('Z02_READING_BODY_REQUIRED')
  return `CREATE SCHEMA IF NOT EXISTS gridex_received_sources;${rest.slice(0,end+tag[1].length+1).replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION')}`
 }).join('\n')
}
