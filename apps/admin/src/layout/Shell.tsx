import { Link, Outlet, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { entityUiMeta } from '@k-raildex/contracts';
import { BrandMark, cn } from '@k-raildex/ui';
import {
  Cog,
  Database,
  Gauge,
  GitBranch,
  Scale,
  Globe,
  History,
  Inbox,
  LayoutDashboard,
  Map as MapIcon,
  Moon,
  Network,
  Route as RouteIcon,
  Search,
  Settings2,
  Sheet,
  Sun,
  TrainFront,
  Trash2,
} from 'lucide-react';
import { NAV_GROUPS, toSlug } from '../lib/entity-types';
import { GlobalSearch } from './GlobalSearch';

function NavLink({
  to,
  params,
  search,
  children,
}: {
  to: string;
  params?: Record<string, string>;
  search?: Record<string, unknown>;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={to}
      params={params as never}
      search={search as never}
      activeOptions={search ? { includeSearch: true, exact: false } : undefined}
      className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-fg-muted hover:bg-muted hover:text-fg"
      activeProps={{ className: 'bg-muted text-fg font-medium' }}
    >
      {children}
    </Link>
  );
}

export function Shell() {
  const [searchOpen, setSearchOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark' | null>(() => {
    try {
      return (localStorage.getItem('theme') as 'light' | 'dark' | null) ?? null;
    } catch {
      return null;
    }
  });
  const navigate = useNavigate();

  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
    try {
      if (theme) localStorage.setItem('theme', theme);
      else localStorage.removeItem('theme');
    } catch {
      /* 저장 불가 */
    }
  }, [theme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const dark = theme === 'dark' || (theme === null && window.matchMedia('(prefers-color-scheme: dark)').matches);

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 flex h-screen w-56 shrink-0 flex-col gap-4 overflow-y-auto border-r border-border bg-bg-elevated p-3">
        <div className="flex items-center gap-2 px-2 text-sm font-bold">
          <BrandMark size={22} className="shrink-0" />
          한국철도도감 · 관리
        </div>
        <button
          onClick={() => setSearchOpen(true)}
          className="flex items-center gap-2 rounded-md border border-border px-2 py-1.5 text-sm text-fg-muted hover:bg-muted"
        >
          <Search className="size-4" /> 검색 <kbd className="ml-auto text-xs">⌘K</kbd>
        </button>
        <nav className="flex flex-col gap-0.5">
          <NavLink to="/">
            <LayoutDashboard className="size-4" /> 대시보드
          </NavLink>
        </nav>
        {/* 철도망·계획 → 열차 → 지도 → 나머지 개체 묶음(2026-12-04 사용자 지시) */}
        {NAV_GROUPS.slice(0, 2).map((g) => (
          <EntityNavGroup key={g.label} group={g} />
        ))}
        <nav className="flex flex-col gap-0.5">
          <div className="px-2 text-xs font-semibold text-fg-muted">시간표</div>
          <NavLink to="/trains">
            <TrainFront className="size-4" /> 열차
          </NavLink>
        </nav>
        <nav className="flex flex-col gap-0.5">
          <div className="px-2 text-xs font-semibold text-fg-muted">지도</div>
          <NavLink to="/map" search={{ tab: 'edit' }}>
            <MapIcon className="size-4" /> 지도 편집
          </NavLink>
          {/* 계획 선형(= 지도 편집 → 철도 노선 → 선형)·미래 지도(보기 전용)는 메뉴에서 뺐다(품질 검토 U-2·U-9, 2026-12-03).
              계획 선형은 계획 상세·품질 화면의 링크로, 미래 지도는 지도 화면 위의 링크로 간다 */}
          <NavLink to="/map" search={{ tab: 'satellite' }}>
            <MapIcon className="size-4" /> 위성 비교
          </NavLink>
          <NavLink to="/osm">
            <RouteIcon className="size-4" /> OSM 수집
          </NavLink>
        </nav>
        {NAV_GROUPS.slice(2).map((g) => (
          <EntityNavGroup key={g.label} group={g} />
        ))}
        <nav className="flex flex-col gap-0.5">
          <div className="px-2 text-xs font-semibold text-fg-muted">검수·기록</div>
          <NavLink to="/quality">
            <Gauge className="size-4" /> 품질
          </NavLink>
          <NavLink to="/compare">
            <Scale className="size-4" /> 자료 대조
          </NavLink>
          <NavLink to="/changesets">
            <Inbox className="size-4" /> 변경 묶음
          </NavLink>
          <NavLink to="/bulk">
            <Sheet className="size-4" /> 여러 건 입력
          </NavLink>
          <NavLink to="/trash">
            <Trash2 className="size-4" /> 휴지통
          </NavLink>
        </nav>
        <nav className="flex flex-col gap-0.5">
          <div className="px-2 text-xs font-semibold text-fg-muted">조사</div>
          <NavLink to="/external">
            <Globe className="size-4" /> 외부 API
          </NavLink>
          <NavLink to="/schema">
            <Network className="size-4" /> 데이터 스키마
          </NavLink>
        </nav>
        <nav className="flex flex-col gap-0.5">
          <div className="px-2 text-xs font-semibold text-fg-muted">운영</div>
          <NavLink to="/jobs">
            <Cog className="size-4" /> 작업
          </NavLink>
          <NavLink to="/settings">
            <Settings2 className="size-4" /> 설정
          </NavLink>
        </nav>
        <div className="mt-auto flex items-center gap-1 px-1">
          <button
            className={cn('rounded p-1.5 text-fg-muted hover:bg-muted')}
            title="테마 전환"
            onClick={() => setTheme(dark ? 'light' : 'dark')}
          >
            {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
          <History className="ml-auto size-4 text-fg-muted" aria-hidden />
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-6">
        <Outlet />
      </main>
      <GlobalSearch
        open={searchOpen}
        onOpenChange={setSearchOpen}
        onPick={(type, id) => {
          setSearchOpen(false);
          void navigate({ to: '/data/$type/$id', params: { type: toSlug(type), id } });
        }}
      />
    </div>
  );
}

/** 개체 종류 묶음 하나(철도망·계획·연표·번호·기타). 계획 묶음 끝에 계획 계보 */
function EntityNavGroup({ group: g }: { group: (typeof NAV_GROUPS)[number] }) {
  return (
    <nav className="flex flex-col gap-0.5">
      <div className="flex items-center gap-1 px-2 text-xs font-semibold text-fg-muted">
        <Database className="size-3" /> {g.label}
      </div>
      {g.types.map((t) => (
        <NavLink key={t} to="/data/$type" params={{ type: toSlug(t) }}>
          {entityUiMeta[t].label}
        </NavLink>
      ))}
      {g.label === '계획' ? (
        <NavLink to="/plan-lineage">
          <GitBranch className="size-4" /> 계획 계보
        </NavLink>
      ) : null}
    </nav>
  );
}
