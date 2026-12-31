export function synthetic(row:{actor:string,company:string,binding:string,snapshot:string,customer:string,contract:string},invite:boolean) {
  const subject={...row,sourceHash:'1'.repeat(64),versionHash:'2'.repeat(64),
    customerReference:'customer_'+'d'.repeat(24)+'00000103',
    contractReference:'contract_'+'e'.repeat(24)+'00000104'}
  return {
    references:{...subject,
      customerSuffixMatches:1,contractSuffixMatches:1,uniqueRow:true},
    decision:{...subject,approved:true,signed:!invite,state:'pending',messageExists:false},
  }
}
