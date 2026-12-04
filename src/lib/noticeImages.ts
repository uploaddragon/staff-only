import { toJpegBlob } from './image'
import { supabase } from './supabase'

// 공지 사진: 비공개 저장소(notice-images)에 {매장 id}/{임의 이름}.jpg 로 올려요.
// 같은 매장 멤버만 볼 수 있고, 점주만 올리고 지울 수 있어요 (0009 마이그레이션의 규칙).
const BUCKET = 'notice-images'
export const MAX_NOTICE_IMAGES = 4
const MAX_SIDE = 1600 // 공지 글씨·진열 사진이 폰에서 또렷하게 보일 정도

/** 사진들을 줄여서 올리고 저장된 경로를 돌려줘요. 하나라도 실패하면 올린 것도 지워요 */
export async function uploadNoticeImages(storeId: string, files: File[]): Promise<{ paths: string[]; error?: string }> {
  const paths: string[] = []
  for (const file of files) {
    let blob: Blob
    try {
      blob = await toJpegBlob(file, MAX_SIDE, 0.82)
    } catch {
      await removeNoticeImages(paths)
      return { paths: [], error: '사진을 열지 못했어요. 다른 사진으로 다시 골라 주세요.' }
    }
    const path = `${storeId}/${crypto.randomUUID()}.jpg`
    const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg' })
    if (error) {
      await removeNoticeImages(paths)
      return { paths: [], error: '사진을 올리지 못했어요. 잠시 후 다시 시도해 주세요.' }
    }
    paths.push(path)
  }
  return { paths }
}

export async function removeNoticeImages(paths: string[]) {
  if (paths.length) await supabase.storage.from(BUCKET).remove(paths)
}

/** 화면에 보여줄 임시 주소 (1시간) */
export async function noticeImageUrls(paths: string[]): Promise<Record<string, string>> {
  if (!paths.length) return {}
  const { data } = await supabase.storage.from(BUCKET).createSignedUrls(paths, 3600)
  const out: Record<string, string> = {}
  for (const d of data ?? []) if (d.path && d.signedUrl) out[d.path] = d.signedUrl
  return out
}
