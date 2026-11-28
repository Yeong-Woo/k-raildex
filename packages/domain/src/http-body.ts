/** HTTP 응답 본문을 크기 상한을 지키며 읽는다(content-length 가 크면 바로, 스트림이 넘으면 읽다가 끊는다) */
export async function readBodyCapped(
  res: Response,
  maxBytes: number,
  tooLarge: (declared: number | null) => Error,
): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw tooLarge(declared);
  }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw tooLarge(null);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}
