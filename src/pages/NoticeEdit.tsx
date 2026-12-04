import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import Icon from '../components/Icon'
import { MAX_NOTICE_IMAGES, noticeImageUrls, removeNoticeImages, uploadNoticeImages } from '../lib/noticeImages'
import { supabase, toKoreanError } from '../lib/supabase'
import { useStore } from '../store/StoreProvider'
import { PageLoading } from '../components/States'

/** ⑦ 공지 작성·수정 (점주): 제목, 내용, 사진(최대 4장), 필독 토글, 게시 */
export default function NoticeEdit() {
  const { noticeId } = useParams()
  const navigate = useNavigate()
  const { active, isOwner, loading } = useStore()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [required, setRequired] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const editing = !!noticeId
  // 사진: 이미 올라가 있던 것(경로)과 새로 고른 것(파일)을 따로 들고 있다가 저장할 때 올려요
  const fileRef = useRef<HTMLInputElement>(null)
  const [original, setOriginal] = useState<string[]>([])
  const [kept, setKept] = useState<string[]>([])
  const [keptUrls, setKeptUrls] = useState<Record<string, string>>({})
  const [added, setAdded] = useState<{ file: File; preview: string }[]>([])
  const photoCount = kept.length + added.length

  useEffect(() => {
    if (!noticeId) return
    supabase.from('notices').select('title, body, is_required, images').eq('id', noticeId).single().then(async ({ data }) => {
      if (!data) return
      setTitle(data.title)
      setBody(data.body)
      setRequired(data.is_required)
      setOriginal(data.images)
      setKept(data.images)
      setKeptUrls(await noticeImageUrls(data.images))
    })
  }, [noticeId])

  // 미리보기용 임시 주소는 화면을 떠날 때 정리해요
  const previews = useRef<string[]>([])
  useEffect(() => () => previews.current.forEach((u) => URL.revokeObjectURL(u)), [])

  const addFiles = (list: FileList | null) => {
    if (!list) return
    const room = MAX_NOTICE_IMAGES - photoCount
    const picked = Array.from(list).filter((f) => f.type.startsWith('image/'))
    if (picked.length > room) setError(`사진은 ${MAX_NOTICE_IMAGES}장까지 붙일 수 있어요.`)
    else setError('')
    const next = picked.slice(0, room).map((file) => ({ file, preview: URL.createObjectURL(file) }))
    previews.current.push(...next.map((n) => n.preview))
    setAdded((a) => [...a, ...next])
  }

  if (loading) return <PageLoading />
  if (!active || !isOwner) return <Navigate to="/notices" replace />

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    const upload = await uploadNoticeImages(active.store_id, added.map((a) => a.file))
    if (upload.error) {
      setBusy(false)
      return setError(upload.error)
    }
    const values = { title: title.trim(), body: body.trim(), is_required: required, images: [...kept, ...upload.paths] }
    const { data, error } = editing
      ? await supabase.from('notices').update(values).eq('id', noticeId).select('id').single()
      : await supabase.from('notices').insert({ ...values, store_id: active.store_id }).select('id').single()
    if (error) {
      await removeNoticeImages(upload.paths) // 공지가 저장되지 않았으면 방금 올린 사진도 지워요
      setBusy(false)
      return setError(toKoreanError(error.message))
    }
    await removeNoticeImages(original.filter((p) => !kept.includes(p))) // 빼기로 한 예전 사진
    setBusy(false)
    navigate(`/notices/${data.id}`, { replace: true })
  }

  return (
    <main className="page">
      <Link className="back" to={editing ? `/notices/${noticeId}` : '/notices'}>← 취소</Link>
      <h1 className="page-title">{editing ? '공지 수정' : '공지 작성'}</h1>

      <form className="form" onSubmit={onSubmit}>
        <label className="field">
          <span className="label">제목</span>
          <input className="input" maxLength={60} placeholder="예: 이번 주 금요일 재고 정리" autoFocus
            value={title} onChange={(e) => setTitle(e.target.value)} required />
        </label>
        <label className="field">
          <span className="label">내용</span>
          <textarea className="input textarea" rows={6} maxLength={2000}
            value={body} onChange={(e) => setBody(e.target.value)} />
        </label>

        <div className="field">
          <span className="label">사진 ({photoCount}/{MAX_NOTICE_IMAGES})</span>
          <div className="photo-picker">
            {kept.map((p) => (
              <div key={p} className="photo-thumb">
                {keptUrls[p] ? <img src={keptUrls[p]} alt="" /> : <span className="photo-loading" aria-hidden="true" />}
                <button type="button" aria-label="사진 빼기" onClick={() => setKept((k) => k.filter((x) => x !== p))}>✕</button>
              </div>
            ))}
            {added.map((a) => (
              <div key={a.preview} className="photo-thumb">
                <img src={a.preview} alt="" />
                <button type="button" aria-label="사진 빼기" onClick={() => setAdded((list) => list.filter((x) => x !== a))}>✕</button>
              </div>
            ))}
            {photoCount < MAX_NOTICE_IMAGES && (
              <button type="button" className="photo-add" onClick={() => fileRef.current?.click()}>
                <Icon name="camera" size={22} />
                <span>사진 추가</span>
              </button>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/*" multiple hidden
            onChange={(e) => {
              addFiles(e.target.files)
              e.target.value = ''
            }} />
          <span className="hint">진열 위치, 행사 포스터처럼 보여주면 빠른 내용을 찍어 올려요</span>
        </div>

        <button type="button" role="switch" aria-checked={required}
          className={`check-card${required ? ' on' : ''}`} onClick={() => setRequired((v) => !v)}>
          <span className="check-box" aria-hidden="true">{required ? '✓' : ''}</span>
          <span>
            <span className="check-title">필독 공지</span>
            <span className="check-desc">직원이 '확인했어요'를 누를 때까지 홈에 배너로 남고, 누가 확인했는지 볼 수 있어요</span>
          </span>
        </button>

        {error && <p className="alert alert-error" role="alert">{error}</p>}
        <button className="btn btn-primary btn-block" disabled={busy || !title.trim()}>
          {busy ? (added.length ? '사진 올리는 중…' : '게시 중…') : editing ? '저장' : '게시'}
        </button>
      </form>
    </main>
  )
}
