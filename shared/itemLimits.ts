// A swing ladder can prescribe a different target for all 30 minutes without a second block countdown.
export const MAX_BLOCK_ITEMS = 30;
export const itemLimit = (kind: string) => kind === "emom" ? MAX_BLOCK_ITEMS : 20;
