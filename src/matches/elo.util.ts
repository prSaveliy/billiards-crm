export const DEFAULT_ELO_RATING = 1200;
export const ELO_K_FACTOR = 32;

export function calculateEloRatings(
  ratingA: number | null,
  ratingB: number | null,
  aWon: boolean,
): { newRatingA: number; newRatingB: number } {
  const rA = ratingA ?? DEFAULT_ELO_RATING;
  const rB = ratingB ?? DEFAULT_ELO_RATING;

  const expectedA = 1 / (1 + Math.pow(10, (rB - rA) / 400));
  const expectedB = 1 - expectedA;

  const scoreA = aWon ? 1 : 0;
  const scoreB = aWon ? 0 : 1;

  const newRatingA = Math.max(
    0,
    Math.round(rA + ELO_K_FACTOR * (scoreA - expectedA)),
  );
  const newRatingB = Math.max(
    0,
    Math.round(rB + ELO_K_FACTOR * (scoreB - expectedB)),
  );

  return { newRatingA, newRatingB };
}
