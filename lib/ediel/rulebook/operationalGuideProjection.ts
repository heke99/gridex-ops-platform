import { UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES } from './utiltsApplicationReference'

export function listedUtiltsReference(reference: string): boolean {
  return Object.values(UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES).some(values => values.includes(reference))
}
