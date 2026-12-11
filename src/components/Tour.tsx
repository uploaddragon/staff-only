import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

/**
 * 안내할 곳: 화면의 data-tour="이름" 요소
 * onEnter: 이 단계로 올 때 먼저 할 일 (예: 체험 매장에서 처리 화면으로 바꾸기)
 * tap: 이 단계는 "다음" 대신 직접 눌러서 넘어가요. 누를 곳(data-tour 이름)과 안내 문구
 */
export type TourStep = {
  target: string
  title: string
  desc: string
  onEnter?: () => void
  tap?: { target: string; label: string }
}

type Rect = { top: number; left: number; width: number; height: number }

const PAD = 6 // 강조 테두리를 요소보다 살짝 크게
const GAP = 12 // 강조 영역과 말풍선 사이

const find = (target: string) => document.querySelector<HTMLElement>(`[data-tour="${target}"]`)

/**
 * 코치마크: 화면을 어둡게 덮고 버튼 하나만 밝게 비춘 뒤, 옆에 말풍선으로 설명해요.
 * 요소가 잠깐 기다려도 안 나타나면 그 단계는 건너뛰어요.
 * tap 단계는 실제 앱처럼 비춘 버튼을 직접 눌러야 넘어가요.
 */
export default function Tour({ steps, onClose, doneLabel = '시작하기' }: { steps: TourStep[]; onClose: () => void; doneLabel?: string }) {
  const [index, setIndex] = useState(0)
  const [rect, setRect] = useState<Rect | null>(null)
  const [tapRect, setTapRect] = useState<Rect | null>(null) // 직접 누를 곳
  const [nudge, setNudge] = useState(0) // 엉뚱한 곳을 누르면 안내를 흔들어요
  const [ready, setReady] = useState(false) // 지금 단계의 요소를 찾았나
  const bubbleRef = useRef<HTMLDivElement>(null)
  const [bubbleH, setBubbleH] = useState(200) // 말풍선 실제 높이 (문구 길이에 따라 달라요)
  const step = steps[index]
  const last = index === steps.length - 1

  const measure = useCallback(() => {
    if (!step) return
    const el = find(step.target)
    if (!el) return
    const r = el.getBoundingClientRect()
    setRect({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 })
    const t = step.tap ? find(step.tap.target) : null
    if (t) {
      const tr = t.getBoundingClientRect()
      setTapRect({ top: tr.top - 3, left: tr.left - 3, width: tr.width + 6, height: tr.height + 6 })
    } else setTapRect(null)
  }, [step])

  // 단계가 바뀌면: 할 일 실행 → 요소가 나타날 때까지 잠깐 기다림 → 가운데로 스크롤 → 위치 재기
  useLayoutEffect(() => {
    if (!step) return
    setReady(false)
    step.onEnter?.()
    let tries = 0
    let timer = 0
    const look = () => {
      const el = find(step.target)
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' })
        measure()
        setReady(true)
        // 부드러운 스크롤이 끝난 뒤 한 번 더 (화면이 바뀌며 스크롤이 끊겼으면 바로 이동)
        timer = window.setTimeout(() => {
          const r = el.getBoundingClientRect()
          if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ block: 'center' })
          measure()
        }, 400)
      } else if (++tries < 15) {
        timer = window.setTimeout(look, 100)
      } else if (index < steps.length - 1) {
        setIndex((i) => i + 1) // 이 화면에 없는 버튼이면 건너뛰어요
      } else {
        onClose()
      }
    }
    timer = window.setTimeout(look, 50)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [step, index, steps.length, measure, onClose])

  // 말풍선 높이를 재서 화면 밖으로 나가지 않게 해요
  useLayoutEffect(() => {
    const h = bubbleRef.current?.offsetHeight
    if (h && h !== bubbleH) setBubbleH(h)
  })

  // 열려 있는 동안 Esc로 닫을 수 있어요
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!step) return null
  const next = () => (last ? onClose() : setIndex((i) => i + 1))

  // 누르는 단계: 누를 곳을 누르면 넘어가고, 다른 곳을 누르면 안내를 흔들어 알려줘요
  const onBlocker = (e: React.MouseEvent) => {
    if (!step.tap) return next()
    const r = tapRect
    if (r && e.clientX >= r.left && e.clientX <= r.left + r.width && e.clientY >= r.top && e.clientY <= r.top + r.height) next()
    else setNudge((n) => n + 1)
  }

  const vh = window.innerHeight
  const EDGE = 12
  // 아래에 들어가면 아래, 위에 들어가면 위, 둘 다 안 되면 더 넓은 쪽
  const spaceBelow = rect ? vh - (rect.top + rect.height + GAP) - EDGE : vh
  const spaceAbove = rect ? rect.top - GAP - EDGE : 0
  const below = spaceBelow >= bubbleH || (spaceAbove < bubbleH && spaceBelow >= spaceAbove)
  const bubbleStyle = rect
    ? below
      ? { top: Math.max(EDGE, Math.min(rect.top + rect.height + GAP, vh - bubbleH - EDGE)) }
      : { top: Math.max(EDGE, rect.top - GAP - bubbleH) }
    : { top: vh / 2 - bubbleH / 2 }

  return createPortal(
    <div className="tour" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {/* 바깥을 눌러도 밑의 버튼이 눌리지 않게 막아요 */}
      <div className="tour-blocker" onClick={onBlocker} />
      {ready && rect && <div className="tour-spot" style={rect} aria-hidden="true" />}
      {ready && step.tap && tapRect && <div className="tour-tap" style={tapRect} aria-hidden="true" />}
      {ready && (
        <div className="tour-bubble" style={bubbleStyle} key={index} ref={bubbleRef}>
          <p className="tour-count">{index + 1} / {steps.length}</p>
          <p className="tour-title" id="tour-title">{step.title}</p>
          <p className="tour-desc">{step.desc}</p>
          {step.tap && (
            // 화면을 누르기 어려운 경우(키보드 등)를 위해 이 문구를 눌러도 넘어가요
            <button type="button" className="tour-tap-hint" key={nudge} data-nudge={nudge > 0 || undefined} onClick={next} autoFocus>
              <span aria-hidden="true">👆</span> {step.tap.label}
            </button>
          )}
          <div className="tour-actions">
            {!last && <button type="button" className="tour-skip" onClick={onClose}>건너뛰기</button>}
            {index > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setIndex((i) => i - 1)}>이전</button>}
            {!step.tap && (
              <button type="button" className="btn btn-primary btn-sm" onClick={next} autoFocus>
                {last ? doneLabel : '다음'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>,
    document.body,
  )
}
