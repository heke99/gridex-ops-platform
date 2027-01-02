/** Deterministic raw imports. Stable row keys remain unique even when business identifiers collide. */
export function difficultPortfolio() {
  const longName = 'Åäö '.repeat(1024).trimEnd()
  const gridOwners = Array.from({length:350}, (_, i) => ({
    id: '91700000-0000-4000-8000-' + String(i+1).padStart(12,'0'),
    name: ['', longName, 'Åmål Älvnät Ö', 'Åmål Älvnät Ö'][i] ?? 'Önät ' + (i+1),
    ediel_id: ['123456', '', '1234', '90004', '90004'][i] ?? String(90000+i),
    org_number:null, communication_email:null,
    default_prodat_subaddress:null, default_utilts_subaddress:null,
    is_active:true, verified_for_customer_flow:false,
  }))
  const customers = Array.from({length:5000}, (_, i) => ({
    sequence: i+1, number: 'TEST-1-' + (i === 8 ? 8 : i+1),
    name: ['', longName, 'Åsa Äng Öberg', 'Åsa Äng Öberg'][i] ?? 'Kund ' + (i+1),
    owner: gridOwners[i % gridOwners.length].id,
    created: i % 101 === 0 ? '1970-01-01' : '2026-11-02',
    facilityId: ['735', '', '7359990000000000001'][i] ?? '735999' + String(10001+i).padStart(12,'0'),
  }))
  return {gridOwners, customers}
}
