/** Lower case, letters and digits only, single spaces. */
export const normalise = (s: string | null | undefined) =>
  (s ?? '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
