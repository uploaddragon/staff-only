import { supabase } from './supabase'

// 알림(Web Push) — 이 기기 구독 켜기·끄기
// 공개 키라서 코드에 둬도 돼요. 짝이 되는 비밀 키는 서버 함수(send-push) 비밀값에만 있어요.
export const VAPID_PUBLIC_KEY = 'BCF3tnhU9xMof2UgiIpy3RpvF1Jb6xFIVQFg9daAGITS9hr7Ty3NSbXM9CgHNFlQaPXG6aKmbhCWdHBlQs72XhM'

export type PushState =
  | 'unsupported' // 이 브라우저는 알림을 못 받아요
  | 'ios-install' // 아이폰: 홈 화면에 추가한 앱에서만 돼요
  | 'denied' // 알림을 차단했어요
  | 'off'
  | 'on'

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

async function registration() {
  // 개발 서버에는 서비스 워커가 없어서 기다리지 않고 null을 돌려줘요
  const reg = await navigator.serviceWorker.getRegistration()
  return reg ? navigator.serviceWorker.ready : null
}

export async function getPushState(): Promise<PushState> {
  if (!supported()) return isIOS() && !isStandalone() ? 'ios-install' : 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  const reg = await registration()
  if (!reg) return 'unsupported'
  const sub = await reg.pushManager.getSubscription()
  return sub && Notification.permission === 'granted' ? 'on' : 'off'
}

function keyBytes(b64url: string) {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64url.length + 3) % 4)
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}

/** 브라우저에 따라 응답이 오지 않는 경우가 있어서, 정해진 시간이 지나면 멈춰요 */
function withTimeout<T>(promise: Promise<T>, ms: number, step: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`timeout:${step}`)), ms)),
  ])
}

/** 권한 묻기: 예전 방식(콜백)만 지원하는 브라우저도 있어요 */
function askPermission(): Promise<NotificationPermission> {
  return new Promise((resolve) => {
    const result = Notification.requestPermission(resolve)
    if (result && typeof result.then === 'function') result.then(resolve)
  })
}

/** 알림 켜기: 권한 묻기 → 구독 → 서버에 저장. 실패하면 한국어 안내를 돌려줘요 */
export async function enablePush(): Promise<string | null> {
  if (!supported()) return '이 브라우저에서는 알림을 받을 수 없어요.'
  try {
    const permission = await withTimeout(askPermission(), 60_000, 'permission')
    if (permission !== 'granted') return '알림 권한을 허용해야 받을 수 있어요.'
    const reg = await withTimeout(registration(), 10_000, 'worker')
    if (!reg) return '앱을 새로고침한 뒤 다시 시도해 주세요.'
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await withTimeout(
        reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) }),
        20_000, 'subscribe'))
    const json = sub.toJSON()
    const { error } = await supabase.rpc('save_push_subscription', {
      p_endpoint: sub.endpoint,
      p_p256dh: json.keys?.p256dh ?? '',
      p_auth: json.keys?.auth ?? '',
    })
    if (error) return '알림을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.'
    return null
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    if (msg === 'timeout:permission') return '알림 권한 응답이 오지 않았어요. 다시 눌러 주세요.'
    if (msg.startsWith('timeout:')) {
      return '이 브라우저에서 알림 등록이 멈췄어요. 폰의 기본 브라우저를 크롬으로 바꾼 뒤 다시 시도해 주세요.'
    }
    return `알림을 켜지 못했어요. (${msg.slice(0, 80)})`
  }
}

/** 이 기기 알림 끄기 */
export async function disablePush(): Promise<void> {
  const reg = await registration()
  const sub = await reg?.pushManager.getSubscription()
  if (!sub) return
  await supabase.rpc('delete_push_subscription', { p_endpoint: sub.endpoint })
  await sub.unsubscribe()
}

/** 로그아웃할 때: 이 기기로 다른 사람 알림이 오지 않게 구독을 지워요 */
export async function clearPushOnSignOut(): Promise<void> {
  try {
    if (supported()) await disablePush()
  } catch {
    // 로그아웃은 계속해요
  }
}

export type NotificationPrefs = { morning_enabled: boolean; morning_time: string; notice_enabled: boolean }
export const DEFAULT_PREFS: NotificationPrefs = { morning_enabled: true, morning_time: '08:00', notice_enabled: true }

export async function loadPrefs(): Promise<NotificationPrefs> {
  const { data } = await supabase.from('notification_prefs').select('morning_enabled, morning_time, notice_enabled').maybeSingle()
  return data ? { ...data, morning_time: String(data.morning_time).slice(0, 5) } : DEFAULT_PREFS
}

export async function savePrefs(userId: string, prefs: NotificationPrefs) {
  return supabase.from('notification_prefs').upsert({ user_id: userId, ...prefs, updated_at: new Date().toISOString() })
}

/** 아침 알림 시각 고르기: 05:00 ~ 12:00, 30분 단위 */
export const MORNING_TIMES = Array.from({ length: 15 }, (_, i) => {
  const m = 5 * 60 + i * 30
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
})
