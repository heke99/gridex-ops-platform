/** What the UTILTS storage functions in the captured schema call since 20270120663101 and 20270120673101: the store for readings
 * already made in the transaction, with its key and its deferred removal, and the overload of stored_contract_tokens_v1 that does
 * the actual checks. Tests that install single functions need the real ones too, after their tables and before the routines. */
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
    take('CREATE UNLOGGED TABLE gridex_utilts_binding.prepared_readings (', '\n);'),
    take('ALTER TABLE ONLY gridex_utilts_binding.prepared_readings\n    ADD CONSTRAINT', ';'),
    ...['drop_prepared_reading_v1(', 'readings_key_v1(', 'prepared_reading_v1(', 'remember_reading_v1(', 'source_hash_v1(', 'series_tokens_v1(',
      'series_of_v1(', 'series_checked_v1(', 'stored_contract_tokens_v1(p_company uuid, p_source uuid, p_transaction text, p_with_tokens boolean,'].map(routine),
    take('CREATE CONSTRAINT TRIGGER prepared_reading_ends ', ';'),
    'RESET check_function_bodies;',
  ].join('\n')
}
