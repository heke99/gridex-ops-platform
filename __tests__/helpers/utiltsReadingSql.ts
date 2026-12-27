/** Install the captured UTILTS readers after their tables and before the storage routines.
 * Since 20270120678001 even a transaction-local lookup may refer to a versioned reading kept for the file. */
export function utiltsReadingSql(schema: string): string {
  const take = (start: string, end: string | ((rest: string) => string)) => {
    const at = schema.indexOf(start)
    if (at < 0 || schema.indexOf(start, at + 1) >= 0) throw Error('UTILTS_READING_OBJECT_REQUIRED ' + start)
    const rest = schema.slice(at), stop = typeof end === 'string' ? end : end(rest), from = rest.indexOf(stop) + (typeof end === 'string' ? 0 : stop.length)
    const last = typeof end === 'string' ? from : rest.indexOf(stop + ';', from)
    if (last < 0) throw Error('UTILTS_READING_END_REQUIRED ' + start)
    return rest.slice(0, last + stop.length) + (typeof end === 'string' ? '' : ';')
  }
  const routine = (signature: string) => take(`CREATE FUNCTION gridex_utilts_binding.${signature}`, rest => /\bAS\s+(\$\w*\$)/.exec(rest)![1])
  return [
    'SET check_function_bodies=off;',
    // reader_version_v1 resolves these namespaces along with the ones the fixtures install themselves.
    take('CREATE SCHEMA gridex_ack_authority;', ';'),
    take('CREATE SCHEMA gridex_ediel_ack_guide;', ';'),
    take('CREATE UNLOGGED TABLE gridex_utilts_binding.prepared_readings (', '\n);'),
    take('ALTER TABLE ONLY gridex_utilts_binding.prepared_readings\n    ADD CONSTRAINT', ';'),
    take('CREATE UNLOGGED TABLE gridex_utilts_binding.kept_readings (', '\n);'),
    take('ALTER TABLE ONLY gridex_utilts_binding.kept_readings\n    ADD CONSTRAINT kept_readings_pkey ', ';'),
    take('ALTER TABLE ONLY gridex_utilts_binding.kept_readings\n    ADD CONSTRAINT kept_readings_source_id_fkey ', ';'),
    take('ALTER TABLE gridex_utilts_binding.kept_readings ENABLE ROW LEVEL SECURITY', ';'),
    ...['drop_prepared_reading_v1(', 'readings_key_v1(', 'reader_version_v1(', 'prepared_reading_v1(', 'remember_reading_v1(',
      'kept_version_v1(', 'use_kept_reading_v1(', 'kept_reading_v1(', 'source_hash_v1(', 'series_tokens_v1(',
      'series_of_v1(', 'series_checked_v1(', 'stored_contract_tokens_v1(p_company uuid, p_source uuid, p_transaction text, p_with_tokens boolean,'].map(routine),
    ...['reader_version_v1', 'kept_version_v1', 'use_kept_reading_v1', 'kept_reading_v1']
      .map(name => take(`REVOKE ALL ON FUNCTION gridex_utilts_binding.${name}(`, ';')),
    take('CREATE CONSTRAINT TRIGGER prepared_reading_ends ', ';'),
    'RESET check_function_bodies;',
  ].join('\n')
}
