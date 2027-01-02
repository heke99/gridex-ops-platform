// Fristående facit för 2028. Ingen import, kalenderfunktion eller läsning från provet.
// Ediel-månader följer normaltid. Lokalt gäller att 26 mars har 23 timmar och 29 oktober har 25 timmar.
const hours = [744,696,744,720,744,720,744,744,720,744,720,744]
const halfUp = (numerator, denominator) => Math.floor((numerator + denominator / 2) / denominator)
function amount(wh, price) {
  const net = halfUp(wh * price, 1000)
  const vat = halfUp(net, 4)
  return { wh, net, vat, gross: net + vat }
}
function year(whPerHour, firstPrice, secondPrice, correctionWh) {
  const months = hours.map((hours, i) => {
    const price = i < 2 ? firstPrice : secondPrice
    const wh = hours * whPerHour
    return { hours, price, ...amount(wh, price) }
  })
  const corrected = amount(months[1].wh + correctionWh, firstPrice)
  const final = months.map((month, i) => i === 1 ? corrected : month)
  const total = Object.fromEntries(['wh','net','vat','gross'].map(key =>
    [key, final.reduce((sum, month) => sum + month[key], 0)]))
  return { months, corrected, total }
}
console.log(JSON.stringify([year(1250,140,156,2250), year(2500,160,176,-1500)], null, 2))
