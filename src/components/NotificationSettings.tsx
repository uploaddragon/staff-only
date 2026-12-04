import { useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import {
  DEFAULT_PREFS, disablePush, enablePush, getPushState, loadPrefs, MORNING_TIMES, savePrefs,
  type NotificationPrefs, type PushState,
} from '../lib/push'
import { supabase, toKoreanError } from '../lib/supabase'

/** 설정 > 알림: 이 기기 알림 켜기, 근무일 아침 알림 시각, 필독 공지 알림 */
export default function NotificationSettings() {
  const { session } = useAuth()
  const [state, setState] = useState<PushState | null>(null)
  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULT_PREFS)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null)

  useEffect(() => {
    getPushState().then(setState)
    loadPrefs().then(setPrefs)
  }, [])

  if (!state || !session) return null

  const turnOn = async () => {
    setBusy(true)
    setMessage(null)
    const error = await enablePush()
    setBusy(false)
    if (error) setMessage({ tone: 'error', text: error })
    setState(await getPushState())
  }

  const turnOff = async () => {
    setBusy(true)
    await disablePush()
    setBusy(false)
    setMessage(null)
    setState(await getPushState())
  }

  const update = async (patch: Partial<NotificationPrefs>) => {
    const next = { ...prefs, ...patch }
    setPrefs(next)
    const { error } = await savePrefs(session.user.id, next)
    if (error) setMessage({ tone: 'error', text: toKoreanError(error.message) })
  }

  const test = async () => {
    setMessage(null)
    const { data, error } = await supabase.rpc('send_test_push')
    if (error) return setMessage({ tone: 'error', text: toKoreanError(error.message) })
    setMessage({ tone: 'info', text: data ? '테스트 알림을 보냈어요. 몇 초 안에 와요.' : '알림을 받을 기기가 없어요. 먼저 알림을 켜 주세요.' })
  }

  return (
    <section className="card stack">
      <h2 className="section-title">알림</h2>

      {state === 'ios-install' && (
        <p className="alert alert-warn">아이폰은 Safari에서 <b>공유 → 홈 화면에 추가</b>로 설치한 앱에서만 알림을 받을 수 있어요.</p>
      )}
      {state === 'unsupported' && <p className="muted">이 브라우저에서는 알림을 받을 수 없어요. 폰에 설치한 앱에서 켜 주세요.</p>}
      {state === 'denied' && (
        <p className="alert alert-warn">알림이 차단돼 있어요. 폰 설정 → 앱(또는 브라우저) → 스태프온리 → 알림을 허용한 뒤 다시 열어 주세요.</p>
      )}

      {state === 'off' && (
        <>
          <p className="muted">근무일 아침에 오늘 뺄 상품을, 필독 공지가 올라오면 바로 알려 드려요.</p>
          <button className="btn btn-primary btn-block" onClick={turnOn} disabled={busy}>
            {busy ? '켜는 중…' : '이 기기에서 알림 받기'}
          </button>
        </>
      )}

      {state === 'on' && (
        <>
          <button type="button" role="switch" aria-checked={prefs.morning_enabled}
            className={`check-card${prefs.morning_enabled ? ' on' : ''}`} onClick={() => update({ morning_enabled: !prefs.morning_enabled })}>
            <span className="check-box" aria-hidden="true">{prefs.morning_enabled ? '✓' : ''}</span>
            <span>
              <span className="check-title">근무일 아침 알림</span>
              <span className="check-desc">오늘 뺄 상품·기간 지난 상품·안 읽은 필독 공지가 있을 때만 와요</span>
            </span>
          </button>
          {prefs.morning_enabled && (
            <label className="field">
              <span className="label">알림 시각</span>
              <select className="input" value={prefs.morning_time} onChange={(e) => update({ morning_time: e.target.value })}>
                {MORNING_TIMES.map((t) => <option key={t} value={t}>{formatTime(t)}</option>)}
              </select>
              <span className="hint">근무 요일을 정했다면 근무일에만, 안 정했다면 매일 와요</span>
            </label>
          )}

          <button type="button" role="switch" aria-checked={prefs.notice_enabled}
            className={`check-card${prefs.notice_enabled ? ' on' : ''}`} onClick={() => update({ notice_enabled: !prefs.notice_enabled })}>
            <span className="check-box" aria-hidden="true">{prefs.notice_enabled ? '✓' : ''}</span>
            <span>
              <span className="check-title">필독 공지 알림</span>
              <span className="check-desc">점주가 필독 공지를 올리면 바로 와요</span>
            </span>
          </button>

          <div className="btn-row">
            <button className="btn btn-ghost btn-sm" style={{ flex: 1 }} onClick={test}>테스트 알림</button>
            <button className="btn btn-ghost btn-sm" style={{ flex: 1 }} onClick={turnOff} disabled={busy}>이 기기 알림 끄기</button>
          </div>
        </>
      )}

      {message && <p className={`alert ${message.tone === 'error' ? 'alert-error' : 'alert-info'}`} role="status">{message.text}</p>}
    </section>
  )
}

/** "07:30" → "오전 7:30" */
function formatTime(t: string) {
  const [h, m] = t.split(':').map(Number)
  return `${h < 12 ? '오전' : '오후'} ${h > 12 ? h - 12 : h}:${String(m).padStart(2, '0')}`
}
