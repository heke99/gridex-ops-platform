const pricingSource = new URL("../../lib/pricing/contractPricingVersioning.ts", import.meta.url).href;
const vatSource = new URL("../../lib/pricing/vat.ts", import.meta.url).href;
const modelSource = new URL("../../lib/production/priceModel.ts", import.meta.url).href;

export function resolve(specifier, context, nextResolve) {
  if (specifier === "@/lib/pricing/vat" && context.parentURL === pricingSource) {
    return nextResolve(vatSource, context);
  }
  if (specifier === "@/lib/production/priceModel" && context.parentURL === pricingSource) {
    return nextResolve(modelSource, context);
  }
  return nextResolve(specifier, context);
}
