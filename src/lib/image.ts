/** 폰 사진(수 MB)을 긴 변 maxSide px로 줄여요. 전송·저장이 가벼워져요 */
async function shrink(file: File, maxSide: number): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas
}

export async function toJpegBlob(file: File, maxSide: number, quality = 0.85): Promise<Blob> {
  const canvas = await shrink(file, maxSide)
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('jpeg'))), 'image/jpeg', quality))
}

export async function toJpegBase64(file: File, maxSide: number, quality = 0.85): Promise<string> {
  const dataUrl = (await shrink(file, maxSide)).toDataURL('image/jpeg', quality)
  return dataUrl.slice(dataUrl.indexOf(',') + 1)
}
