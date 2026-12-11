import { useCallback, useMemo, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import Icon from '../components/Icon'
import { tabs } from '../components/TabBar'
import Tour, { type TourStep } from '../components/Tour'
import { PageLoading, SectionHeader } from '../components/States'
import { addDays, ddayLabel, formatShort, todaySeoul, weekdayOf } from '../lib/dates'
import { useStore } from '../store/StoreProvider'
import { ProgressRing, Stat } from './Home'

/**
 * 체험 매장: 가입 직후(점주·알바를 고른 뒤) 진짜 매장에 들어가기 전에,
 * 가짜 데이터로 채운 실제와 같은 화면 위에서 주요 버튼을 하나씩 짚어 설명해요.
 * 아무것도 저장하지 않아요. 끝나면 매장 만들기·초대코드 입장으로 가요.
 * /demo?role=owner|staff (설정의 "화면 안내 다시 보기"는 &from=settings)
 */
type Role = 'owner' | 'staff'
/** 체험 화면 상태: 단계마다 정해 두고, 이전·다음으로 오가도 화면이 맞게 바뀌어요 */
type DemoState = {
  view: 'home' | 'process' | 'shelf' | 'notices' | 'settings'
  picked?: boolean // "빼두기 완료"를 골랐나
  dateFilled?: boolean // 다음 날짜를 넣었나
  processed?: boolean // 처리 완료했나 (홈에서 신라면이 빠지고 완료 알림)
  confirmed?: boolean // 필독 공지를 확인했나
}
type DemoStep = Omit<TourStep, 'onEnter'> & { state: DemoState }

const HOME: DemoState = { view: 'home' }
const DONE: DemoState = { view: 'home', processed: true }
const SHELF: DemoState = { view: 'shelf', processed: true }
const NOTICES: DemoState = { view: 'notices', processed: true }
const SETTINGS: DemoState = { view: 'settings', processed: true, confirmed: true }
const tabTap = (tab: string, label: string) => ({ target: `tab-${tab}`, tap: { target: `tab-${tab}`, label: `아래 ${label} 눌러 보세요` } })

const WEEK = '일월화수목금토'
const shortDay = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}(${WEEK[weekdayOf(iso)]})`

const STAFF_STEPS: DemoStep[] = [
  { state: HOME, target: 'summary', title: '오늘 할 일 한눈에', desc: '출근하면 여기부터 봐요. 오늘 뺄 상품, 기간 지난 상품, 아직 확인 안 한 필독 공지 수예요. 동그라미는 처리한 만큼 채워져요.' },
  { state: HOME, target: 'today', title: '오늘 뺄 상품', desc: '내가 맡은 매대에서 다음 출근 전에 임박하는 상품만 모아 보여줘요.',
    tap: { target: 'today-first', label: '신라면을 눌러 보세요' } },
  { state: { view: 'process' }, target: 'actions', title: '어떻게 처리했나요?', desc: '할인 스티커를 붙여 뺐으면 "빼두기 완료", 빼기 전에 다 팔렸으면 "판매 완료"를 골라요.',
    tap: { target: 'action-pull', label: '"빼두기 완료"를 눌러 보세요' } },
  { state: { view: 'process', picked: true }, target: 'date', title: '남은 것 중 가장 빠른 날짜', desc: '매대에 남은 상품 중 가장 빠른 유통기한을 6자리로 넣어요. 카메라로 포장을 찍어도 돼요. 다 떨어졌으면 "재고 없음"을 눌러요.',
    tap: { target: 'date-input', label: '날짜 칸을 눌러 보세요' } },
  { state: { view: 'process', picked: true, dateFilled: true }, target: 'submit', title: '처리 완료!', desc: '이걸로 끝이에요. 15초면 돼요.',
    tap: { target: 'submit', label: '"처리 완료"를 눌러 보세요' } },
  { state: DONE, target: 'done-toast', title: '처리했어요', desc: '오늘 처리한 개수가 올라가고 목록에서 빠져요. 잘못 눌렀으면 "되돌리기"로 바로 취소할 수 있어요.' },

  { state: DONE, ...tabTap('shelf', '"매대"를'), title: '매대', desc: '담당 매대의 상품과 날짜를 전부 볼 수 있어요. 들어가 볼게요.' },
  { state: SHELF, target: 'shelf-list', title: '구역별 상품', desc: '매대는 A~D 같은 구역으로 나뉘어 있어요. 구역을 누르면 그 구역 상품만 보여요. 빨간 글씨는 임박한 상품이에요.' },
  { state: SHELF, target: 'shelf-tools', title: '찾기 · 정렬', desc: '상품 이름으로 찾고, 유통기한이 빠른 순이나 등록한 순으로 정렬해요. 매대 첫 화면에서는 매장 전체에서 찾을 수 있어요.' },
  { state: SHELF, target: 'shelf-register', title: '상품 등록', desc: '새로 들어온 상품은 이름과 가장 빠른 날짜 6자리로 등록해요. 포장의 날짜를 카메라로 찍으면 자동으로 읽어요.' },

  { state: SHELF, ...tabTap('notices', '"공지"를'), title: '공지', desc: '점주가 올린 공지를 봐요. 들어가 볼게요.' },
  { state: NOTICES, target: 'notice-required', title: '필독 공지', desc: '필독 공지는 "확인했어요"를 누를 때까지 홈 위쪽에 남아요. 점주는 누가 확인했는지 볼 수 있어요.',
    tap: { target: 'notice-confirm', label: '"확인했어요"를 눌러 보세요' } },
  { state: { ...NOTICES, confirmed: true }, target: 'notice-list', title: '지난 공지', desc: '확인한 공지는 아래 목록으로 내려가요. 사진이 붙은 공지도 있어요.' },

  { state: { ...NOTICES, confirmed: true }, ...tabTap('settings', '"설정"을'), title: '설정', desc: '근무 요일과 알림을 정해요. 들어가 볼게요.' },
  { state: SETTINGS, target: 'workdays', title: '근무 요일', desc: '근무 요일을 정하면 쉬는 날 임박하는 상품도 그 전 출근일에 미리 "오늘 뺄 상품"으로 보여줘요.' },
  { state: SETTINGS, target: 'notify', title: '알림', desc: '근무일 아침, 정한 시각에 오늘 할 일을 알려주고, 필독 공지가 올라오면 바로 알려줘요. 이제 초대코드로 진짜 매장에 들어가 볼까요?' },
]

const OWNER_STEPS: DemoStep[] = [
  { state: HOME, target: 'summary', title: '오늘 매장 현황', desc: '모든 매대에서 오늘 뺄 상품, 기간 지난 상품, 직원 입장 요청 수예요.' },
  { state: HOME, target: 'today', title: '오늘 뺄 상품', desc: '담당 직원 홈에도 똑같이 떠요. 점주도 바로 처리할 수 있어요.',
    tap: { target: 'today-first', label: '신라면을 눌러 보세요' } },
  { state: { view: 'process' }, target: 'actions', title: '처리 방법 고르기', desc: '"빼두기 완료"(할인 스티커 붙여 뺌) 또는 "판매 완료"(빼기 전에 다 팔림). 기간이 지난 상품이면 "폐기"도 고를 수 있어요.',
    tap: { target: 'action-pull', label: '"빼두기 완료"를 눌러 보세요' } },
  { state: { view: 'process', picked: true }, target: 'date', title: '다음 날짜 6자리', desc: '남은 상품 중 가장 빠른 유통기한을 넣으면, 그 날짜가 다가올 때 다시 목록에 올라와요. 카메라로 포장을 찍어도 돼요.',
    tap: { target: 'date-input', label: '날짜 칸을 눌러 보세요' } },
  { state: { view: 'process', picked: true, dateFilled: true }, target: 'submit', title: '처리 완료', desc: '누가 언제 처리했는지 기록에 남아요.',
    tap: { target: 'submit', label: '"처리 완료"를 눌러 보세요' } },

  { state: DONE, ...tabTap('shelf', '"매대"를'), title: '매대', desc: '매대를 만들고 상품을 관리해요. 들어가 볼게요.' },
  { state: SHELF, target: 'shelf-head', title: '매대마다 담당 · 기준', desc: '"봉지라면"처럼 매대를 만들고, 설정에서 담당 직원과 임박 기준일(예: 3일 전)을 정해요. 담당 직원 홈에 그 매대 상품이 떠요.' },
  { state: SHELF, target: 'shelf-list', title: '구역별 상품', desc: 'A~D처럼 구역을 나누고("+"로 추가), 구역별로 상품을 봐요. 빨간 글씨는 임박한 상품이에요.' },
  { state: SHELF, target: 'shelf-tools', title: '찾기 · 정렬', desc: '상품 이름으로 찾고, 유통기한이 빠른 순이나 등록한 순으로 정렬해요.' },
  { state: SHELF, target: 'shelf-register', title: '상품 등록', desc: '상품 이름과 가장 빠른 날짜 6자리로 등록해요. 포장의 날짜를 카메라로 찍으면 자동으로 읽어요.' },

  { state: SHELF, ...tabTap('notices', '"공지"를'), title: '공지', desc: '직원에게 알릴 내용을 올려요. 들어가 볼게요.' },
  { state: NOTICES, target: 'notice-write', title: '공지 작성', desc: '꼭 알아야 할 내용은 필독으로 올리세요. 사진도 4장까지 붙일 수 있고, 알림을 켠 직원에게 바로 알림이 가요.' },
  { state: NOTICES, target: 'notice-list', title: '누가 확인했나', desc: '필독 공지마다 직원 중 몇 명이 확인했는지, 아직 안 본 사람이 몇 명인지 보여요.' },

  { state: NOTICES, ...tabTap('settings', '"설정"을'), title: '설정', desc: '매장 관리와 알림을 정해요. 들어가 볼게요.' },
  { state: SETTINGS, target: 'store-card', title: '매장 관리', desc: '초대코드 확인, 직원 입장 승인, 매대별 임박 현황, 처리 기록을 "매장 관리"에서 봐요.' },
  { state: SETTINGS, target: 'notify', title: '알림', desc: '매일 아침 정한 시각에 오늘 매장에서 뺄 상품 수를 알려줘요. 이제 진짜 매장을 만들어 볼까요?' },
]

export default function Demo() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { session, loading, profile } = useAuth()
  const { memberships } = useStore()
  const [demo, setDemo] = useState<DemoState>(HOME)
  const param = params.get('role')
  const role: Role = param === 'owner' || param === 'staff' ? param : profile?.user_type === 'owner' ? 'owner' : 'staff'
  const fromSettings = params.get('from') === 'settings'

  const steps: TourStep[] = useMemo(
    () => (role === 'owner' ? OWNER_STEPS : STAFF_STEPS).map(({ state, ...s }) => ({ ...s, onEnter: () => setDemo(state) })),
    [role],
  )

  // 끝나면: 설정에서 왔으면 설정으로, 아직 매장이 없으면 역할에 맞는 첫 화면(매장 만들기·초대코드 입장)으로
  const hasStore = memberships.some((m) => m.status !== 'rejected')
  const finish = useCallback(() => {
    if (fromSettings) return navigate('/settings', { replace: true })
    navigate(hasStore ? '/' : role === 'owner' ? '/store/new' : '/join', { replace: true })
  }, [navigate, fromSettings, hasStore, role])

  const activeTab = demo.view === 'shelf' || demo.view === 'notices' || demo.view === 'settings' ? `/${demo.view}` : '/'

  if (loading) return <PageLoading />
  if (!session) return <Navigate to="/login" replace />

  return (
    <>
      <div className="demo-banner" role="status">
        <span><b>체험 매장</b> · 예시 화면이라 저장되지 않아요</span>
        <button type="button" onClick={finish}>나가기</button>
      </div>
      {demo.view === 'home' && <DemoHome role={role} processed={!!demo.processed} />}
      {demo.view === 'process' && <DemoProcess state={demo} />}
      {demo.view === 'shelf' && <DemoShelf role={role} />}
      {demo.view === 'notices' && <DemoNotices role={role} confirmed={!!demo.confirmed} />}
      {demo.view === 'settings' && <DemoSettings role={role} />}
      <nav className="tabbar" aria-label="하단 메뉴 (예시)">
        {tabs.map((t) => (
          <span key={t.to} className={`tab${t.to === activeTab ? ' active' : ''}`} data-tour={`tab-${t.to === '/' ? 'home' : t.to.slice(1)}`}>
            <span className="tab-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {t.icon}
              </svg>
            </span>
            {t.label}
          </span>
        ))}
      </nav>
      <Tour steps={steps} onClose={finish} doneLabel={fromSettings ? '닫기' : hasStore ? '시작하기' : role === 'owner' ? '매장 만들러 가기' : '매장 들어가기'} />
    </>
  )
}

/** 예시 상품 (오늘 기준으로 날짜를 만들어요) */
function useSample() {
  const today = todaySeoul()
  return {
    today,
    items: [
      { zone: 'A', name: '신라면', date: addDays(today, 2) },
      { zone: 'C', name: '너구리', date: addDays(today, 3) },
    ],
    upcoming: addDays(today, 5),
  }
}

function DemoHome({ role, processed }: { role: Role; processed: boolean }) {
  const { profile } = useAuth()
  const { today, items: all, upcoming } = useSample()
  const items = processed ? all.slice(1) : all // 처리하면 신라면이 목록에서 빠져요
  const isOwner = role === 'owner'
  const name = profile?.display_name ?? (isOwner ? '점주' : '알바')

  return (
    <main className="page page-home">
      <header className="hero">
        <div className="hero-top">
          <p className="hero-date">
            {Number(today.slice(5, 7))}월 {Number(today.slice(8, 10))}일 ({WEEK[weekdayOf(today)]})
            {!isOwner && <span className="hero-chip">출근일</span>}
          </p>
        </div>
        <h1 className="hero-title">{name}님, 안녕하세요</h1>
        <div className="store-switcher store-switcher-hero"><select disabled><option>○○마트 ○○점 · {isOwner ? '점주' : '직원'}</option></select></div>
        <div className="hero-summary" data-tour="summary">
          <ProgressRing done={processed ? 2 : 1} total={3} loaded />
          <div className="hero-stats">
            <Stat label="오늘 뺄 상품" value={items.length} />
            <Stat label="기간 지남" value={0} />
            {isOwner ? <Stat label="입장 요청" value={1} alert /> : <Stat label="필독 공지" value={1} alert />}
          </div>
        </div>
        <p className="hero-caption">
          {isOwner ? '모든 매대에서 오늘까지 임박한 상품이에요' : `다음 근무 ${shortDay(addDays(today, 2))} 전에 임박하는 상품까지 챙겼어요`}
        </p>
      </header>

      {processed && (
        <div className="toast toast-success" role="status" data-tour="done-toast">
          <span className="toast-check" aria-hidden="true"><Icon name="check" size={18} /></span>
          <span className="toast-text">{all[0].name} 처리 완료 · 오늘 2개째</span>
          <span className="toast-action">되돌리기</span>
        </div>
      )}

      {!isOwner && (
        <div className="banner banner-required">
          <span><span className="badge badge-danger">필독</span> 금요일 라면 재고 정리</span>
          <span aria-hidden="true">확인 ›</span>
        </div>
      )}
      {isOwner && (
        <div className="banner"><span>입장 요청 1건이 있어요</span><span aria-hidden="true">›</span></div>
      )}

      <section className="home-section" data-tour="today">
        <SectionHeader icon="box" title={<>오늘 뺄 상품 <span className="count">{items.length}</span></>}
          right={<span className="link-sub"><Icon name="history" size={16} /> 히스토리</span>} />
        <div className="card card-list">
          {items.map((it, i) => (
            <button key={it.name} type="button" tabIndex={-1} className="product-row imminent" data-tour={i === 0 && !processed ? 'today-first' : undefined}>
              <span className="zone-chip">{it.zone}</span>
              <span className="product-name">{it.name}</span>
              <span className="product-date"><span>{formatShort(it.date)}</span><span className="dday">{ddayLabel(it.date, today)}</span></span>
              <Icon name="chevronRight" size={18} className="chevron-icon" />
            </button>
          ))}
        </div>
      </section>

      <section className="home-section">
        <SectionHeader icon="calendar" title="다가오는 임박" right={<span className="hint">7일 안</span>} />
        <div className="card timeline">
          <div className="timeline-day">
            <div className="timeline-date"><span className="timeline-dot" aria-hidden="true" /><b>{shortDay(upcoming)}</b></div>
            <ul className="timeline-items">
              <li><span className="zone-chip zone-chip-sm">B</span><span className="timeline-name">안성탕면</span><span className="timeline-exp">{formatShort(addDays(upcoming, 3))}</span></li>
            </ul>
          </div>
        </div>
      </section>

      <section className="home-section" data-tour="shelves">
        <SectionHeader icon="shelf" title={isOwner ? '매대' : '내 담당 매대'} right={<span className="link-sub">전체 ›</span>} />
        <div className="shelf-cards">
          <div className="shelf-mini">
            <div className="row"><span className="shelf-mini-name">봉지라면</span><span className="badge badge-danger">임박 2</span></div>
            <p className="shelf-mini-meta">상품 12개 · 기준 3일</p>
          </div>
          {isOwner && (
            <div className="shelf-mini">
              <div className="row"><span className="shelf-mini-name">컵라면</span></div>
              <p className="shelf-mini-meta">상품 8개 · 기준 3일</p>
            </div>
          )}
        </div>
      </section>

      {isOwner && (
        <div className="choice choice-row" data-tour="manage">
          <span className="choice-icon"><Icon name="users" /></span>
          <span style={{ flex: 1 }}>
            <span className="choice-title">매장 관리</span>
            <span className="choice-desc">임박 현황, 처리 기록, 필독 확인, 직원 관리</span>
          </span>
          <Icon name="chevronRight" size={18} className="chevron-icon" />
        </div>
      )}
    </main>
  )
}

function DemoProcess({ state }: { state: DemoState }) {
  const { today, items } = useSample()
  const it = items[0]
  return (
    <main className="page">
      <span className="back">← 홈</span>
      <section className="card stack">
        <p className="muted">봉지라면 · {it.zone} 구역</p>
        <h1 className="page-title">{it.name}</h1>
        <div className="record">
          <div>
            <p className="label">현재 기록</p>
            <p className="record-date">{formatShort(it.date)} <span className="dday">{ddayLabel(it.date, today)}</span></p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <p className="label">임박일</p>
            <p className="record-sub">{formatShort(addDays(it.date, -3))}</p>
          </div>
        </div>
      </section>

      <div className="action-row" data-tour="actions">
        <div className={`check-card${state.picked ? ' on' : ''}`} data-tour="action-pull">
          <span className="check-box" aria-hidden="true">{state.picked ? '✓' : ''}</span>
          <span><span className="check-title">빼두기 완료</span><span className="check-desc">할인 스티커 붙여 뺐어요</span></span>
        </div>
        <div className="check-card">
          <span className="check-box" aria-hidden="true" />
          <span><span className="check-title">판매 완료</span><span className="check-desc">빼기 전에 다 팔렸어요</span></span>
        </div>
      </div>

      <section className="card form" data-tour="date">
        <div className="btn-row">
          <button type="button" tabIndex={-1} className="btn btn-sm btn-primary" style={{ flex: 1 }}>다음 날짜 입력</button>
          <button type="button" tabIndex={-1} className="btn btn-sm btn-ghost" style={{ flex: 1 }}>재고 없음</button>
        </div>
        <div className="field">
          <span className="label">남은 상품 중 가장 빠른 유통기한</span>
          <div className="input input-date mock-input" data-tour="date-input">
            {state.dateFilled ? formatShort(addDays(today, 18)).replace(/\./g, '') : <span className="muted">YYMMDD</span>}
          </div>
        </div>
      </section>

      <button type="button" tabIndex={-1} className="btn btn-primary btn-block" data-tour="submit" disabled={!state.picked || !state.dateFilled}>
        {state.picked ? '처리 완료' : '먼저 처리 방법을 골라 주세요'}
      </button>
    </main>
  )
}

function DemoShelf({ role }: { role: Role }) {
  const { today } = useSample()
  const isOwner = role === 'owner'
  const rows = [
    { zone: 'A', name: '신라면', date: addDays(today, 18) },
    { zone: 'C', name: '너구리', date: addDays(today, 3), imminent: true },
    { zone: 'A', name: '짜파게티', date: addDays(today, 25) },
    { zone: 'B', name: '안성탕면', date: addDays(today, 8) },
    { zone: 'D', name: '진라면 매운맛', date: null },
  ]
  return (
    <main className="page">
      <span className="back">← 매대</span>
      <div className="row" data-tour="shelf-head">
        <div>
          <h1 className="page-title">봉지라면</h1>
          <p className="page-sub">담당 {isOwner ? '김알바' : '나'} · 임박 기준 3일</p>
        </div>
        {isOwner && <span className="btn btn-ghost btn-sm">설정</span>}
      </div>

      <div className="stack" data-tour="shelf-list">
        <div className="segmented">
          <button type="button" tabIndex={-1} className="on">전체</button>
          {['A', 'B', 'C', 'D'].map((z) => <button key={z} type="button" tabIndex={-1}>{z}</button>)}
          {isOwner && <button type="button" tabIndex={-1} className="segmented-add">+ E</button>}
        </div>
        <section className="card card-list">
          {rows.map((p) => (
            <div key={p.name} className={`product-row${p.imminent ? ' imminent' : ''}${p.date ? '' : ' soldout'}`}>
              <span className="zone-chip">{p.zone}</span>
              <span className="product-name">{p.name}</span>
              {p.date ? (
                <span className="product-date"><span>{formatShort(p.date)}</span><span className="dday">{ddayLabel(p.date, today)}</span></span>
              ) : (
                <span className="product-date muted">재고 없음</span>
              )}
            </div>
          ))}
        </section>
      </div>

      <div className="list-tools" data-tour="shelf-tools">
        <label className="search">
          <Icon name="search" size={18} />
          <input className="input" type="search" placeholder="상품 이름으로 찾기" tabIndex={-1} readOnly />
        </label>
        <div className="sort-toggle">
          <button type="button" tabIndex={-1} className="on">기한순</button>
          <button type="button" tabIndex={-1}>등록순</button>
        </div>
      </div>

      <span className="btn btn-primary btn-block" data-tour="shelf-register">+ 상품 등록</span>
    </main>
  )
}

function DemoNotices({ role, confirmed }: { role: Role; confirmed: boolean }) {
  const isOwner = role === 'owner'
  const { today } = useSample()
  const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`
  const required = { title: '금요일 라면 재고 정리', body: '금요일 마감 때 라면 매대 뒤쪽 재고를 앞으로 당겨 주세요. 유통기한 빠른 것부터 앞에!' }
  const showRequired = !isOwner && !confirmed
  return (
    <main className="page">
      <div className="row">
        <h1 className="page-title">공지</h1>
        {isOwner && <span className="btn btn-primary btn-sm" data-tour="notice-write">+ 공지 작성</span>}
      </div>

      {showRequired && (
        <section className="card notice-required stack" data-tour="notice-required">
          <div className="row">
            <span className="badge badge-danger">필독</span>
            <span className="list-meta">{md(today)} · 점주</span>
          </div>
          <h2 className="notice-title">{required.title}</h2>
          <p className="notice-body">{required.body}</p>
          <button type="button" tabIndex={-1} className="btn btn-primary btn-block" data-tour="notice-confirm">확인했어요</button>
          <p className="hint center">확인 1/3명</p>
        </section>
      )}

      <section className="card card-list" data-tour="notice-list">
        {!showRequired && (
          <div className="notice-row">
            <div className="row"><span className="list-name"><span className="badge badge-danger">필독</span> {required.title}</span><span className="chevron" aria-hidden="true">›</span></div>
            <p className="list-meta">{md(today)} · {isOwner ? <>확인 2/3명<span className="text-warn"> · 미확인 1명</span></> : '확인함'}</p>
          </div>
        )}
        <div className="notice-row">
          <div className="row"><span className="list-name">새 할인 스티커 위치</span><span className="chevron" aria-hidden="true">›</span></div>
          <p className="list-meta">{md(addDays(today, -3))} · 📷 2장</p>
        </div>
        <div className="notice-row">
          <div className="row"><span className="list-name"><span className="badge badge-danger">필독</span> 12월 근무표</span><span className="chevron" aria-hidden="true">›</span></div>
          <p className="list-meta">{md(addDays(today, -6))} · {isOwner ? '확인 3/3명' : '확인함'}</p>
        </div>
      </section>
    </main>
  )
}

function DemoSettings({ role }: { role: Role }) {
  const isOwner = role === 'owner'
  const on = [3, 5, 0] // 수·금·일 출근
  const days = [1, 2, 3, 4, 5, 6, 0]
  return (
    <main className="page">
      <h1 className="page-title">설정</h1>
      <section className="card stack" data-tour="store-card">
        <div className="row">
          <div>
            <p className="muted">이 매장에서 {isOwner ? '점주' : '직원'}</p>
            <p className="list-name" style={{ fontSize: 'var(--text-lg)' }}>○○마트 ○○점</p>
          </div>
          {isOwner && <span className="btn btn-primary btn-sm">매장 관리</span>}
        </div>
        {!isOwner && (
          <div className="stack" data-tour="workdays">
            <div>
              <p className="label">이 매장 근무 요일</p>
              <p className="hint">출근일 기준으로 "오늘 뺄 상품"을 미리 챙겨드려요</p>
            </div>
            <div className="chips">
              {days.map((d) => (
                <button key={d} type="button" tabIndex={-1} className={`chip${on.includes(d) ? ' on' : ''}`}>{WEEK[d]}</button>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="card stack" data-tour="notify">
        <h2 className="section-title">알림</h2>
        <div className="check-card on">
          <span className="check-box" aria-hidden="true">✓</span>
          <span>
            <span className="check-title">근무일 아침 알림</span>
            <span className="check-desc">오늘 뺄 상품·기간 지난 상품·안 읽은 필독 공지가 있을 때만 와요</span>
          </span>
        </div>
        <div className="field">
          <span className="label">알림 시각</span>
          <div className="input mock-input">오전 8:00</div>
        </div>
        <div className="check-card on">
          <span className="check-box" aria-hidden="true">✓</span>
          <span><span className="check-title">필독 공지 알림</span><span className="check-desc">필독 공지가 올라오면 바로 와요</span></span>
        </div>
      </section>
    </main>
  )
}
