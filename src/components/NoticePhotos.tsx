import { useEffect, useState } from 'react'
import { noticeImageUrls } from '../lib/noticeImages'

/** 공지 사진 묶음: 누르면 크게 보여요 */
export default function NoticePhotos({ paths }: { paths: string[] }) {
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [open, setOpen] = useState<string | null>(null)
  const key = paths.join('|')

  useEffect(() => {
    let alive = true
    noticeImageUrls(paths).then((u) => alive && setUrls(u))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (paths.length === 0) return null

  return (
    <>
      <div className={`photo-grid photo-grid-${Math.min(paths.length, 4)}`}>
        {paths.map((p, i) => (
          <button key={p} type="button" className="photo-cell" onClick={() => urls[p] && setOpen(urls[p])}
            aria-label={`사진 ${i + 1} 크게 보기`}>
            {urls[p] ? <img src={urls[p]} alt="" loading="lazy" /> : <span className="photo-loading" aria-hidden="true" />}
          </button>
        ))}
      </div>
      {open && (
        <div className="photo-viewer" role="dialog" aria-modal="true" aria-label="사진 크게 보기" onClick={() => setOpen(null)}>
          <img src={open} alt="" />
          <button type="button" className="photo-viewer-close" aria-label="닫기">✕</button>
        </div>
      )}
    </>
  )
}
