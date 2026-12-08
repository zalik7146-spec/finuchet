/** Предел поля numeric(14,2), в копейках. */
export const MAX_AMOUNT_CENTS = 99_999_999_999_999;

export const toCents = (rubles: number) => Math.round(rubles * 100);
export const addAmounts = (left: number, right: number) => (toCents(left) + toCents(right)) / 100;

export function validAmount(rubles: number, minimumCents = 0) {
  const cents = toCents(rubles);
  return Number.isSafeInteger(cents) && cents >= minimumCents && cents <= MAX_AMOUNT_CENTS;
}
