// 알림 보내기 (Supabase Edge Function, Deno)
// - DB(예약 작업·공지 트리거)가 보낼 목록을 넘겨주면, 기기마다 암호화해서 브라우저 푸시 서버로 보내요.
// - DB만 부를 수 있게 비밀값(x-push-secret)을 확인해요. 그래서 이 함수는 "JWT 확인"을 꺼 두고 배포해요.
// - 필요한 비밀값 (Edge Function Secrets): PUSH_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY
// - 사라진 기기(404/410)는 DB 함수 prune_push_subscriptions로 지워요.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { sendPush, type PushTarget } from './webpush.ts'

type Message = PushTarget & { title: string; body: string; url?: string; tag?: string }

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const SUBJECT = 'https://staff-only-eight.vercel.app' // 푸시 서버가 문제 있을 때 연락할 곳 (앱 주소)

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405)

  const secret = Deno.env.get('PUSH_SECRET')
  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY')
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY')
  if (!secret || !publicKey || !privateKey) return json({ error: 'not configured' }, 500)
  if (req.headers.get('x-push-secret') !== secret) return json({ error: 'forbidden' }, 403)

  let messages: Message[] = []
  try {
    const body = await req.json()
    messages = Array.isArray(body.messages) ? body.messages : []
  } catch {
    return json({ error: 'bad json' }, 400)
  }
  messages = messages.filter((m) => typeof m?.endpoint === 'string' && m.endpoint.startsWith('https://') && m.p256dh && m.auth)
  if (messages.length === 0) return json({ sent: 0 })

  const keys = { publicKey, privateKey, subject: SUBJECT }
  const results = await Promise.allSettled(
    messages.map((m) => sendPush(m, { title: m.title, body: m.body, url: m.url ?? '/', tag: m.tag }, keys)),
  )
  const done = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  const gone = done.filter((r) => r.gone).map((r) => r.endpoint)

  if (gone.length > 0) {
    const apiKey = Deno.env.get('SUPABASE_ANON_KEY') ?? req.headers.get('apikey') ?? ''
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, apiKey)
    await supabase.rpc('prune_push_subscriptions', { p_secret: secret, p_endpoints: gone })
  }

  return json({
    sent: done.filter((r) => r.status >= 200 && r.status < 300).length,
    gone: gone.length,
    failed: results.length - done.length + done.filter((r) => r.status >= 300 && !r.gone).length,
  })
})
