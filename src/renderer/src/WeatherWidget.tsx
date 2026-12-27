import {widgetNames} from './widget-names'
import {type CSSProperties, useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react'
import type {WeatherCampus, WeatherForecast} from '../../shared/weather'
import {localToday} from '../../shared/calendar'
import {dateAfter} from '../../shared/timetable'
import {Icon} from './Icon'
import {DashboardSkeleton} from './DashboardSkeleton'
import './styles/forecast.css'

type WeatherKind = 'clear' | 'cloudy' | 'overcast' | 'rain' | 'storm' | 'snow' | 'fog'

const cloudShape = 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z'

function weatherKind(condition: string): WeatherKind {
    if (/雪|冰粒/.test(condition)) return 'snow'
    if (/雷|雹/.test(condition)) return 'storm'
    if (/雨/.test(condition)) return 'rain'
    if (/雾|霾|沙|尘/.test(condition)) return 'fog'
    if (/阴/.test(condition)) return 'overcast'
    if (/云/.test(condition)) return 'cloudy'
    return 'clear'
}

export function WeatherGlyph({condition}: { condition: string }) {
    const kind = weatherKind(condition)
    const rain = 'M10 19.5l-1 3.5M15 19.5l-1 3.5M20 19.5l-1 3.5'
    const snow = [9.5, 14.5, 19.5].map(x => `M${x} 18v4m-1.7-3 3.4 2m-3.4 2 3.4-2`).join('')
    return <svg className="dashboard-weather-glyph" data-kind={kind} viewBox="0 0 24 28" aria-hidden="true">
        {kind === 'clear' ? <>
            <circle cx="12" cy="13" r="5"/>
            <path
                d="M12 3v2.5M12 20.5V23M2 13h2.5M19.5 13H22M4.9 5.9l1.8 1.8M17.3 18.3l1.8 1.8M19.1 5.9l-1.8 1.8M6.7 18.3l-1.8 1.8"/>
        </> : <>
            {kind === 'cloudy' && <>
                <circle cx="19" cy="4.5" r="2.2"/>
                <path d="M19 1.5v1M22.5 4.5h1M21.5 2.5l.7-.7"/>
            </>}
            <g transform="translate(0 -2)">
                {kind === 'overcast' && <path className="dashboard-weather-glyph-wash" d={cloudShape}/>}
                <path d={cloudShape}/>
            </g>
            {kind === 'rain' && <path d={rain}/>}
            {kind === 'storm' &&
                <path className="dashboard-weather-glyph-solid" d="M13.5 18.5 11 23h2.5L12 27l4.5-5.5h-3L15 18.5Z"/>}
            {kind === 'snow' && <path d={snow}/>}
            {kind === 'fog' && <path d="M4 20h16M7 23.5h13"/>}
        </>}
    </svg>
}

function periodLabel(period: string) {
    const today = localToday()
    if (period === today) return '今天'
    if (period === dateAfter(today, 1)) return '明天'
    if (/^\d{4}-\d{2}-\d{2}$/.test(period)) return period.slice(5).replace('-', '/')
    return period
}

function WeatherScene({condition}: {condition: string}) {
    const scene = useRef<HTMLDivElement>(null)
    useEffect(() => {
        const element = scene.current
        if (!element || !window.IntersectionObserver) return
        const observer = new IntersectionObserver(([entry]) => {
            element.classList.toggle('is-paused', !entry.isIntersecting)
        })
        observer.observe(element)
        return () => observer.disconnect()
    }, [])
    const kind = weatherKind(condition)
    const heavy = /大雨|暴雨|大雪|暴雪|雷|雹/.test(condition)
    const snow = kind === 'snow'
    const count = snow ? (heavy ? 44 : 20) : kind === 'rain' || kind === 'storm' ? (heavy ? 48 : 16) : 0
    return <div ref={scene} className="sky" data-sky={kind} data-heavy={heavy} aria-hidden="true">
        {kind === 'clear' && <>
            <div className="clear-sun">
                <span className="clear-halo"/>
                <svg viewBox="0 0 120 120" fill="none" className="clear-rays">
                    {Array.from({length: 16}, (_, i) => <path key={i} d={i % 2 ? 'M60 22V15' : 'M60 20V6'}
                        transform={`rotate(${i * 22.5} 60 60)`} stroke="currentColor" strokeWidth={i % 2 ? 2 : 3.5}
                        strokeLinecap="round"/>)}
                </svg>
                <span className="clear-core"/>
            </div>
            <svg className="clear-clouds" viewBox="0 0 360 70" preserveAspectRatio="none">
                <path fill="white" opacity=".4" d="M0 38Q27 16 47 36Q64 26 89 52Q129 34 148 59Q165 45 196 53Q205 30 231 37Q247 15 279 36Q293 20 315 28Q330 1 360 9V70H0Z"/>
                <path fill="white" opacity=".88" d="M0 47Q20 30 34 50Q64 40 79 63Q122 55 158 66Q190 61 222 64Q233 47 256 52Q274 22 310 47Q320 36 332 39Q343 22 360 23V70H0Z"/>
            </svg>
        </>}
        {kind === 'cloudy' && <span className="sky-sun"/>}
        {kind !== 'clear' && <><span className="sky-bank"/><span className="sky-bank near"/></>}
        {kind === 'storm' && <span className="sky-glow"/>}
        {count > 0 && <div className="sky-fall">
            {Array.from({length: count}, (_, index) => {
                const speed = (snow ? 6 : heavy ? .6 : 1.25) * (1 + index % 7 / 10)
                const size = snow ? 2 + index % 4 : 1 + index % 2 * .5
                return <i key={index} style={{
                    left: (index * 61.8 % 115) + '%', '--rest': (index * 37 % 100) + '%',
                    width: size, height: snow ? size : (heavy ? 18 : 8) + index % 7,
                    opacity: .28 + index % 6 * .1, animationDuration: speed + 's',
                    animationDelay: -(index * .381 % 1) * speed + 's'
                } as CSSProperties}/>
            })}
        </div>}
    </div>
}

export function useWeather(refreshVersion: number, enabled: boolean) {
    const [data, setData] = useState<WeatherForecast | null>(null)
    const [busy, setBusy] = useState(true)
    const [refreshing, setRefreshing] = useState(false)
    const [error, setError] = useState('')
    const mounted = useRef(false)
    const pending = useRef(false)
    const queuedRefresh = useRef(false)
    const previousVersion = useRef(refreshVersion)
    const api = window.fdunav?.host.weather

    const load = useCallback(async function load(force = false) {
        if (pending.current) {
            if (force) {
                queuedRefresh.current = true;
                setRefreshing(true)
            }
            return
        }
        if (!api) {
            setBusy(false)
            setError('请在桌面应用中查看天气。')
            return
        }
        pending.current = true
        setBusy(true)
        setRefreshing(force)
        setError('')
        try {
            const result = await api.forecast(force)
            if (!mounted.current) return
            if (result.ok) setData(result.data)
            else setError(result.error)
        } catch {
            if (mounted.current) setError('无法连接天气服务，请刷新重试。')
        } finally {
            pending.current = false
            if (mounted.current) {
                setBusy(false)
                if (queuedRefresh.current) {
                    queuedRefresh.current = false
                    void load(true)
                } else setRefreshing(false)
            }
        }
    }, [api])

    useEffect(() => {
        mounted.current = true
        if (enabled) void load()
        return () => {
            mounted.current = false
        }
    }, [load, enabled])

    useEffect(() => {
        if (previousVersion.current === refreshVersion) return
        previousVersion.current = refreshVersion
        if (enabled) void load(true)
    }, [refreshVersion, load, enabled])

    return {data, busy, refreshing, error, load, api}
}

function ForecastNote({text, warning = false}: {text: string; warning?: boolean}) {
    const [previous, setPrevious] = useState(text)
    useEffect(() => {
        if (text) setPrevious(text)
        else if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) setPrevious('')
    }, [text])

    return <div className="forecast-note" data-open={!!text} aria-hidden={!text}
                onTransitionEnd={event => {
                    if (!text && event.target === event.currentTarget && event.propertyName === 'grid-template-rows') {
                        setPrevious('')
                    }
                }}>
        <div>
            {(text || previous) && <p key={text || previous} className={warning ? 'forecast-warning' : 'forecast-description'}
                    role={warning ? 'status' : undefined}>{text || previous}</p>}
        </div>
    </div>
}

function useSelectionSlide(index: number, count: number) {
    const ref = useRef<HTMLDivElement>(null)
    useLayoutEffect(() => {
        const group = ref.current
        const button = group?.children?.[index] as HTMLElement | undefined
        if (!group || !button) return
        function update(container: HTMLElement, selected: HTMLElement) {
            container.style.setProperty('--selection-left', selected.offsetLeft + 'px')
            container.style.setProperty('--selection-width', selected.offsetWidth + 'px')
            const start = selected.offsetLeft
            const end = start + selected.offsetWidth
            if (start < container.scrollLeft || end > container.scrollLeft + container.clientWidth) {
                container.scrollTo({
                    left: start - (container.clientWidth - selected.offsetWidth) / 2,
                    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
                })
            }
        }
        update(group, button)
        const resize = new ResizeObserver(() => update(group, button))
        resize.observe(group)
        resize.observe(button)
        return () => resize.disconnect()
    }, [index, count])
    return ref
}

type ForecastProps = ReturnType<typeof useWeather> & {
    campus?: WeatherCampus
    period: number
    onCampus: (id: string) => void
    onPeriod: (period: number) => void
}

export function WeatherWidget({data, busy, refreshing, error, load, api, campus, period, onCampus, onPeriod}: ForecastProps) {
    const campuses = data?.campuses ?? []
    const days = campus?.days ?? []
    const selected = days[period] ?? days[0]
    const campusGroup = useSelectionSlide(campus ? campuses.indexOf(campus) : 0, campuses.length)
    const dayGroup = useSelectionSlide(selected ? days.indexOf(selected) : 0, days.length)
    const wind = selected && [selected.windDirection, selected.windLevel].filter(Boolean).join(' ')
    return <div aria-busy={busy}>
        <div className="dashboard-widget-heading">
            <h2>{widgetNames.weather}</h2>
            <button type="button" aria-busy={refreshing} disabled={busy || !api} onClick={() => void load(true)} aria-label="刷新天气">
                <Icon name="refresh"/>刷新
            </button>
        </div>
        {busy && !data && <DashboardSkeleton label="读取天气" rows={3}/>}
        {error && <p className="dashboard-error" role="alert">{error}</p>}
        {data && !selected && <p className="dashboard-empty">暂无天气数据</p>}
        {campuses.length > 1 && <div ref={campusGroup} className="campus-switch" role="group" aria-label="选择校区">
            {campuses.map(item => <button key={item.id} type="button" aria-pressed={item === campus}
                    onClick={() => { if (item !== campus) onCampus(item.id) }}>{item.name.replace(/校区$/, '')}</button>)}
        </div>}
        {campus && selected && <article className="forecast-panel" aria-label={campus.name + '天气'}>
            <div className="forecast-scene" aria-live="polite" aria-atomic="true">
                <WeatherScene key={selected.condition} condition={selected.condition}/>
                <div className="forecast-copy" key={campus.id + period}>
                    <div className="forecast-caption">{campus.name} · {periodLabel(selected.period) || '第' + (days.indexOf(selected) + 1) + '时段'}</div>
                    <strong className="forecast-range">{selected.low}°–{selected.high}°</strong>
                    <div className="forecast-condition">{selected.condition}</div>
                    <div className="forecast-facts">
                        {selected.humidity && <span>湿度 {selected.humidity}</span>}
                        {wind && <span>{wind}</span>}
                    </div>
                </div>
            </div>
            <ForecastNote warning text={selected.warnings.join('；')}/>
            <ForecastNote text={selected.description === selected.condition ? '' : selected.description}/>
            {days.length > 1 && <div ref={dayGroup} className="forecast-days" role="group" aria-label="切换预报时段">
                {days.map((day, index) => <button type="button" key={day.period + index}
                        aria-pressed={day === selected} onClick={() => onPeriod(index)}>
                    <span>{periodLabel(day.period) || '时段 ' + (index + 1)}</span>
                    <WeatherGlyph condition={day.condition}/>
                    <span>{day.condition}</span>
                    <span>{day.low}–{day.high}°</span>
                </button>)}
            </div>}
        </article>}
    </div>
}
