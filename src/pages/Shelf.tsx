import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import Icon from '../components/Icon'
import NoStore from '../components/NoStore'
import { ddayLabel, formatShort, isImminent, todaySeoul } from '../lib/dates'
import { supabase, toKoreanError } from '../lib/supabase'
import { CATEGORY_SELECT, matchesName, PRODUCT_SELECT, sortProducts, type Category, type Product } from '../lib/types'
import { useStore } from '../store/StoreProvider'
import { EmptyState, Skeleton } from '../components/States'

type Summary = { total: number; imminent: number; zonesDone: number; zones: number }

export default function Shelf() {
  const { active, isOwner } = useStore()
  const { session } = useAuth()
  const navigate = useNavigate()
  const storeId = active?.store_id
  const [categories, setCategories] = useState<Category[] | null>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [zoneNames, setZoneNames] = useState<Record<string, string>>({})
  // 검색어는 주소(?q=)에 둬요: 상품을 열었다가 뒤로 와도 검색 결과가 그대로 남아요
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const setQuery = (q: string) => setParams(q ? { q } : {}, { replace: true })
  const [summary, setSummary] = useState<Record<string, Summary>>({})
  const [error, setError] = useState('')

  useEffect(() => {
    if (!storeId) return
    ;(async () => {
      const [cats, prods, zones] = await Promise.all([
        supabase.from('categories').select(CATEGORY_SELECT).eq('store_id', storeId).order('created_at'),
        supabase.from('products').select(PRODUCT_SELECT).eq('store_id', storeId),
        supabase.from('zones').select('id, name, category_id, setup_done').eq('store_id', storeId),
      ])
      const err = cats.error ?? prods.error ?? zones.error
      if (err) return setError(toKoreanError(err.message))
      const list = cats.data as unknown as Category[]
      const s: Record<string, Summary> = {}
      for (const c of list) s[c.id] = { total: 0, imminent: 0, zonesDone: 0, zones: 0 }
      for (const p of prods.data ?? []) {
        const c = list.find((x) => x.id === p.category_id)
        if (!c) continue
        s[c.id].total++
        if (p.earliest_expiry && isImminent(p.earliest_expiry, c.warn_days)) s[c.id].imminent++
      }
      for (const z of zones.data ?? []) {
        if (!s[z.category_id]) continue
        s[z.category_id].zones++
        if (z.setup_done) s[z.category_id].zonesDone++
      }
      setCategories(list)
      setSummary(s)
      setProducts((prods.data ?? []) as Product[])
      setZoneNames(Object.fromEntries((zones.data ?? []).map((z) => [z.id, z.name])))
    })()
  }, [storeId])

  if (!active) {
    return (
      <main className="page">
        <h1 className="page-title">매대</h1>
        <NoStore />
      </main>
    )
  }

  const today = todaySeoul()
  const searching = query.trim() !== ''
  const results = searching ? sortProducts(products.filter((p) => matchesName(p.name, query))) : []
  const categoryOf = (id: string) => categories?.find((c) => c.id === id)
  // 고칠 수 있는 사람(점주·그 매대 담당자)은 상품 수정으로, 아니면 그 매대로 가요
  const openProduct = (p: Product) => {
    const c = categoryOf(p.category_id)
    const canEdit = isOwner || c?.assignee_id === session?.user.id
    navigate(canEdit ? `/shelf/${p.category_id}/products/${p.id}` : `/shelf/${p.category_id}`)
  }

  return (
    <main className="page">
      <div className="row">
        <h1 className="page-title">매대</h1>
        {isOwner && <Link className="btn btn-ghost btn-sm btn-link" to="/shelf/new">+ 카테고리</Link>}
      </div>

      {error && <p className="alert alert-error" role="alert">{error}</p>}
      {categories === null && !error && <Skeleton />}

      {categories?.length === 0 && (
        <EmptyState icon="shelf" title="아직 매대가 없어요"
          desc={isOwner ? '봉지라면처럼 관리할 매대를 만들고 구역(A·B·C·D)을 나눠 보세요.' : '점주가 매대를 만들면 여기에 보여요.'}
          action={isOwner && <Link className="btn btn-primary btn-sm btn-link" to="/shelf/new">매대 만들기</Link>} />
      )}

      {products.length > 0 && (
        <label className="search">
          <Icon name="search" size={18} />
          <span className="sr-only">매장 전체에서 상품 찾기</span>
          <input className="input" type="search" placeholder="상품 이름으로 찾기 (예: 신라면)" enterKeyHint="search"
            value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      )}

      {searching && (
        <section className="card card-list" aria-live="polite">
          {results.length === 0 ? (
            <p className="empty">"{query.trim()}" 상품이 없어요.</p>
          ) : (
            results.map((p) => {
              const c = categoryOf(p.category_id)
              const imminent = !!p.earliest_expiry && !!c && isImminent(p.earliest_expiry, c.warn_days, today)
              return (
                <button key={p.id} className={`product-row${imminent ? ' imminent' : ''}${p.out_of_stock ? ' soldout' : ''}`}
                  onClick={() => openProduct(p)}>
                  <span className="zone-chip">{zoneNames[p.zone_id] ?? ''}</span>
                  <span className="product-name">
                    {p.name}
                    <span className="search-meta">{c?.name ?? ''}</span>
                  </span>
                  {p.earliest_expiry ? (
                    <span className="product-date">
                      <span>{formatShort(p.earliest_expiry)}</span>
                      <span className="dday">{ddayLabel(p.earliest_expiry, today)}</span>
                    </span>
                  ) : (
                    <span className="product-date muted">재고 없음</span>
                  )}
                </button>
              )
            })
          )}
        </section>
      )}

      {!searching && categories?.map((c) => {
        const s = summary[c.id]
        const setupInProgress = s && s.zones > 0 && s.zonesDone < s.zones
        return (
          <Link key={c.id} className="choice" to={`/shelf/${c.id}`}>
            <div className="row">
              <p className="choice-title">{c.name}</p>
              {s && s.imminent > 0 && <span className="badge badge-danger">임박 {s.imminent}</span>}
            </div>
            <p className="choice-desc">
              {c.assignee ? `담당 ${c.assignee.display_name}` : <span className="text-warn">담당자 없음</span>}
              {' · '}임박 기준 {c.warn_days}일 · 상품 {s?.total ?? 0}개
            </p>
            {setupInProgress && (
              <p className="choice-desc">첫 등록 {s.zonesDone}/{s.zones} 구역 완료</p>
            )}
          </Link>
        )
      })}
    </main>
  )
}
