// The pricing module and the pure helpers it uses, by the only alias they need. Anything else is refused.
const source = (name) => new URL(`../../lib/pricing/${name}.ts`, import.meta.url).href;
const allowed = new Map([
  [source("contractPricingVersioning"), new Set(["vat", "markupBasis"])],
  [source("markupBasis"), new Set(["priceNumber"])],
]);

export function resolve(specifier, context, nextResolve) {
  const name = /^@\/lib\/pricing\/([A-Za-z]+)$/.exec(specifier)?.[1];
  if (name && allowed.get(context.parentURL)?.has(name)) return nextResolve(source(name), context);
  return nextResolve(specifier, context);
}
