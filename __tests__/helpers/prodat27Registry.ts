import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'

const sql = (name: string) => readFileSync(`supabase/migrations/${name}.sql`, 'utf8')
const between = (text: string, from: string, to: string) => {
  const start = text.indexOf(from), end = text.indexOf(to, start + from.length)
  if (start < 0 || end < 0) throw new Error(`prodat_registry_seed_missing:${from}`)
  return text.slice(start, end)
}

/** Schemafilen har inga rader. Lägger in PRODAT-registret (26.A och 27.A) med migreringarnas egna satser.
 * Regelutgåvan ska redan vara inläst. */
export async function seedProdatRegistry(db: PGlite) {
  const base = sql('20260713100000_ediel_completion_and_platform_contract')
  const semantics = sql('20260822010000_prodat_26a_semantic_hardening')
  const bilateral = sql('20261002233600_ediel_bilateral_prodat_carrier_profiles')
  const register = sql('20270120510000_prodat_27a_registry')
  await db.exec(`begin;
    insert into public.ediel_rule_packs(market,family,guide_version,guide_revision,unh_association_code,
      valid_from,status,source_document,source_hash,field_matrix_version)
    values('electricity','PRODAT','26.A','3','E2SE6A','2026-04-01','active','Prov',repeat('a',64),'26A-r3');
    insert into public.ediel_rule_pack_sources(rule_pack_id,source_type,priority,title,revision,valid_from,source_hash)
      select id,'technical_guide',3,source_document,guide_revision,valid_from,source_hash from public.ediel_rule_packs;
    ${base.slice(base.indexOf('with packs as (\n  select id,family'), base.indexOf('-- Canonical message profiles'))}
    ${base.match(/with prodat_pack as \([\s\S]*?;/gi)!.join('\n')}
    ${between(semantics, 'create temporary table', 'update public.ediel_message_semantics')}
    ${between(bilateral, 'INSERT INTO public.ediel_message_profiles', 'DO $scope$')}
    commit;`)
  // Funktionsändringarna finns redan i schemat. Bara raderna läggs in.
  await db.exec(between(register, 'DO $register$', 'DO $bind$'))
  await db.exec(sql('20270120574201_prodat_profile_coverage'))
  await db.exec(sql('20270120659401_sharing_send_profiles'))
}
