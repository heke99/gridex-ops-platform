export const supabaseService = new Proxy({}, { get() { throw Error('No database calls permitted') } })
