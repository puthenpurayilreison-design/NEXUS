/** Names of files that hold others: ZIP and its relatives, and the first piece of one that was cut. */
const KINDS = new Set(['zip', '7z', 'rar', 'tar', 'gz', 'tgz', 'bz2', 'tbz', 'tbz2', 'xz', 'txz', 'iso', 'cab', '001', 'r00', 'z01', 'cbz', 'cbr', 'lzh', 'arj', 'wim']);
export const isArchive = (name: string): boolean => KINDS.has(/\.([^./\\]{1,10})$/.exec(name)?.[1].toLowerCase() ?? '');
