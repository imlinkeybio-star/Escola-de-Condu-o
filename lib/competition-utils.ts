export function normalizePlayAttempt(attempt?: unknown): number {
  return typeof attempt === 'number' &&
    Number.isInteger(attempt) &&
    attempt >= 1 &&
    attempt <= 1000
    ? attempt
    : 1;
}

export function getAttemptQuestionDocId(
  uid: string,
  questionIndex: number,
  playAttempt?: unknown
): string {
  const att = normalizePlayAttempt(playAttempt);
  return att <= 1 ? `${uid}_${questionIndex}` : `${uid}_r${att}_${questionIndex}`;
}

export function getAttemptAnswerDocId(
  questionIndex: number,
  uid: string,
  playAttempt?: unknown
): string {
  const att = normalizePlayAttempt(playAttempt);
  return att <= 1 ? `${questionIndex}_${uid}` : `${questionIndex}_r${att}_${uid}`;
}

export function getAttemptResultDocId(
  roomId: string,
  uid: string,
  playAttempt?: unknown
): string {
  const att = normalizePlayAttempt(playAttempt);
  return att <= 1 ? `${roomId}_${uid}` : `${roomId}_${uid}_r${att}`;
}
