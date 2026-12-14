/** Instants as stored and compared: one ISO precision (ms, as `toISOString` writes), so text order in SQL is time order. */
export const normalizeInstant = (iso: string): string => new Date(iso).toISOString();
