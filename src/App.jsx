import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

const API_URL = 'https://4vk0jm4mt0.execute-api.ap-northeast-1.amazonaws.com/rtk-devices'
const REFRESH_MS = 1000

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function statusClass(online) {
  return online ? 'online' : 'offline'
}

function rtkClass(rtkStatus) {
  const s = String(rtkStatus || 'UNKNOWN').toUpperCase()
  if (s === 'FIX') return 'fix'
  if (s === 'FLOAT') return 'float'
  return 'unknown'
}

function formatTime(value) {
  if (value == null || value === '') return '-'
  if (typeof value === 'number') {
    const d = new Date(value)
    return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString('ja-JP')
  }
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString('ja-JP')
}

function latLngText(value) {
  return typeof value === 'number' ? value.toFixed(7) : '-'
}

function relativeTime(value) {
  let ms = null
  if (typeof value === 'number') ms = value
  else {
    const d = new Date(value)
    if (!Number.isNaN(d.getTime())) ms = d.getTime()
  }
  if (ms == null) return '-'
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (diffSec < 60) return `${diffSec}秒前`
  const min = Math.floor(diffSec / 60)
  if (min < 60) return `${min}分前`
  const hr = Math.floor(min / 60)
  return `${hr}時間前`
}

function computeHeadingDeg(previous, lat, lon) {
  if (!previous || typeof lat !== 'number' || typeof lon !== 'number') return 0

  const toRad = (deg) => deg * Math.PI / 180
  const y = Math.sin(toRad(lon - previous.lon)) * Math.cos(toRad(lat))
  const x = Math.cos(toRad(previous.lat)) * Math.sin(toRad(lat))
    - Math.sin(toRad(previous.lat)) * Math.cos(toRad(lat)) * Math.cos(toRad(lon - previous.lon))
  const brng = Math.atan2(y, x) * 180 / Math.PI
  return (brng + 360) % 360
}

function markerColor(item) {
  if (!item.online) return '#dc2626'
  const rtk = String(item.rtkStatus || '').toUpperCase()
  if (rtk === 'FIX') return '#2563eb'
  if (rtk === 'FLOAT') return '#d97706'
  return '#16a34a'
}

function buildMarkerIcon(item, headingDeg) {
  const color = markerColor(item)
  const idText = escapeHtml(item.deviceId ?? '-')
  const html = `
    <div class="device-marker-wrap">
      <div class="device-marker-id">ID:${idText}</div>
      <div class="device-marker-arrow" style="color:${color}; transform: rotate(${headingDeg}deg);">▲</div>
    </div>
  `

  return L.divIcon({
    className: 'device-marker',
    html,
    iconSize: [72, 54],
    iconAnchor: [36, 27],
  })
}

function popupHtml(item) {
  return `
    <div style="min-width:220px; line-height:1.6; font-size:13px;">
      <div style="font-weight:bold; font-size:15px; margin-bottom:6px;">ID:${escapeHtml(item.deviceId ?? '-')}</div>
      <div>状態: ${item.online ? 'ONLINE' : 'OFFLINE'}</div>
      <div>RTK: ${escapeHtml(item.rtkStatus ?? 'UNKNOWN')}</div>
      <div>緯度: ${latLngText(item.lat)}</div>
      <div>経度: ${latLngText(item.lon)}</div>
      <div>最終受信: ${escapeHtml(formatTime(item.lastSeen))}</div>
      <div>経過: ${escapeHtml(relativeTime(item.lastSeen))}</div>
      <div>subscribeId: ${escapeHtml(item.raw?.subscribeId ?? '-')}</div>
    </div>
  `
}

function normalizeApiResponse(data) {
  if (Array.isArray(data?.items)) return data.items
  if (typeof data?.body === 'string') {
    try {
      const inner = JSON.parse(data.body)
      if (Array.isArray(inner?.items)) return inner.items
    } catch (_) {
      return []
    }
  }
  return []
}

function Badge({ text, cls }) {
  return <span className={`badge ${cls}`}>{text}</span>
}

export default function App() {
  const mapRef = useRef(null)
  const mapInstanceRef = useRef(null)
  const markersRef = useRef(new Map())
  const lastPositionsRef = useRef(new Map())
  const hasInitialViewRef = useRef(false)
  const followSelectedRef = useRef(false)

  const [devices, setDevices] = useState([])
  const [selectedDeviceId, setSelectedDeviceId] = useState(null)
  const [statusMessage, setStatusMessage] = useState('読込待ち...')

  const selectedItem = useMemo(
    () => devices.find((item) => item.deviceId === selectedDeviceId) ?? null,
    [devices, selectedDeviceId],
  )

  const loadDevices = useCallback(async () => {
    setStatusMessage('読込中...')

    try {
      const res = await fetch(API_URL, { cache: 'no-store' })
      const data = await res.json()
      const items = normalizeApiResponse(data)
        .slice()
        .sort((a, b) => String(a.deviceId ?? '').localeCompare(String(b.deviceId ?? ''), 'ja'))

      setDevices(items)

      if (selectedDeviceId != null && !items.some((item) => item.deviceId === selectedDeviceId)) {
        setSelectedDeviceId(null)
        followSelectedRef.current = false
      }

      const now = new Date()
      setStatusMessage(`更新成功: ${items.length}件 / ${now.toLocaleTimeString('ja-JP')}`)
    } catch (error) {
      console.error(error)
      setStatusMessage('API読込に失敗しました')
    }
  }, [selectedDeviceId])

  useEffect(() => {
    const map = L.map(mapRef.current, {
      zoomControl: true,
      scrollWheelZoom: false,
      doubleClickZoom: false,
      touchZoom: false,
      boxZoom: false,
      keyboard: false,
    }).setView([35.6852, 139.7528], 14)

    mapInstanceRef.current = map

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map)

    map.on('zoomstart dragstart', () => {
      followSelectedRef.current = false
    })

    loadDevices()
    const timer = window.setInterval(loadDevices, REFRESH_MS)

    return () => {
      window.clearInterval(timer)
      map.remove()
    }
  }, [loadDevices])

  useEffect(() => {
    const map = mapInstanceRef.current
    if (!map) return

    const markers = markersRef.current
    const lastPositions = lastPositionsRef.current
    const bounds = []
    const seen = new Set()

    for (const item of devices) {
      seen.add(item.deviceId)

      if (typeof item.lat === 'number' && typeof item.lon === 'number') {
        const previous = lastPositions.get(item.deviceId)
        const heading = computeHeadingDeg(previous, item.lat, item.lon)
        const icon = buildMarkerIcon(item, heading)
        let marker = markers.get(item.deviceId)

        if (!marker) {
          marker = L.marker([item.lat, item.lon], { icon }).addTo(map)
          marker.on('click', () => {
            setSelectedDeviceId(item.deviceId)
            followSelectedRef.current = false
          })
          markers.set(item.deviceId, marker)
        } else {
          marker.setLatLng([item.lat, item.lon])
          marker.setIcon(icon)
        }

        marker.bindPopup(popupHtml(item))
        marker.bindTooltip(`ID:${escapeHtml(item.deviceId ?? '-')}`, {
          permanent: false,
          direction: 'top',
          offset: [0, -22],
          className: 'device-tooltip',
        })

        bounds.push([item.lat, item.lon])
        lastPositions.set(item.deviceId, { lat: item.lat, lon: item.lon })
      }
    }

    for (const [deviceId, marker] of markers.entries()) {
      if (!seen.has(deviceId)) {
        map.removeLayer(marker)
        markers.delete(deviceId)
        lastPositions.delete(deviceId)
      }
    }

    if (!hasInitialViewRef.current && bounds.length) {
      if (bounds.length === 1) {
        map.setView(bounds[0], 16)
      } else {
        map.fitBounds(bounds, { padding: [30, 30] })
      }
      hasInitialViewRef.current = true
    } else if (
      followSelectedRef.current
      && selectedItem
      && typeof selectedItem.lat === 'number'
      && typeof selectedItem.lon === 'number'
    ) {
      map.panTo([selectedItem.lat, selectedItem.lon])
    }

    if (selectedItem) {
      const marker = markers.get(selectedItem.deviceId)
      marker?.openPopup()
    }
  }, [devices, selectedItem])

  const stats = useMemo(() => {
    const total = devices.length
    const online = devices.filter((item) => !!item.online).length
    const fix = devices.filter((item) => String(item.rtkStatus || '').toUpperCase() === 'FIX').length
    const floatCount = devices.filter((item) => String(item.rtkStatus || '').toUpperCase() === 'FLOAT').length
    return { total, online, fix, floatCount }
  }, [devices])

  const handleSelect = (deviceId, panToMap) => {
    setSelectedDeviceId(deviceId)
    followSelectedRef.current = !!panToMap

    const item = devices.find((x) => x.deviceId === deviceId)
    if (!item) return

    const marker = markersRef.current.get(deviceId)
    if (marker) {
      marker.openPopup()
      if (panToMap && typeof item.lat === 'number' && typeof item.lon === 'number') {
        mapInstanceRef.current?.panTo([item.lat, item.lon])
      }
    }
  }

  return (
    <div>
      <header>
        <div>
          <h1>RTK監視ダッシュボード</h1>
          <div className="sub">ID表示 / ONLINE・OFFLINE色分け / 進行方向矢印 / RTK状態表示 / 1秒自動更新 / ズーム保持</div>
        </div>
        <div className="status-text">{statusMessage}</div>
      </header>

      <div className="wrap">
        <section className="panel">
          <div className="panel-header">監視情報</div>
          <div className="panel-body">
            <div className="toolbar">
              <button type="button" onClick={() => loadDevices()}>再読込</button>
              <span className="status-text">{statusMessage}</span>
            </div>

            <div className="stat-grid">
              <div className="stat"><div className="label">総デバイス数</div><div className="value">{stats.total}</div></div>
              <div className="stat"><div className="label">ONLINE</div><div className="value">{stats.online}</div></div>
              <div className="stat"><div className="label">FIX</div><div className="value">{stats.fix}</div></div>
              <div className="stat"><div className="label">FLOAT</div><div className="value">{stats.floatCount}</div></div>
            </div>

            <div className="legend">
              <span className="legend-item"><span className="dot" style={{ background: '#16a34a' }} />ONLINE</span>
              <span className="legend-item"><span className="dot" style={{ background: '#dc2626' }} />OFFLINE</span>
              <span className="legend-item"><span className="dot" style={{ background: '#2563eb' }} />FIX</span>
              <span className="legend-item"><span className="dot" style={{ background: '#d97706' }} />FLOAT</span>
            </div>

            <div className="spacer" />

            <div className="sub-panel-title">デバイス一覧</div>
            <div className="device-list">
              {devices.length === 0 ? (
                <div className="device-row"><div className="mini">データがありません。</div></div>
              ) : devices.map((item) => (
                <div
                  key={item.deviceId}
                  className={`device-row ${selectedDeviceId === item.deviceId ? 'active' : ''}`}
                  onClick={() => handleSelect(item.deviceId, true)}
                >
                  <div className="row-top">
                    <div className="device-id">ID:{item.deviceId ?? '-'}</div>
                    <div className="badge-wrap">
                      <Badge text={item.online ? 'ONLINE' : 'OFFLINE'} cls={statusClass(item.online)} />
                      <Badge text={item.rtkStatus || 'UNKNOWN'} cls={rtkClass(item.rtkStatus)} />
                    </div>
                  </div>
                  <div className="mini">
                    緯度: {latLngText(item.lat)}<br />
                    経度: {latLngText(item.lon)}<br />
                    最終受信: {formatTime(item.lastSeen)}<br />
                    経過: {relativeTime(item.lastSeen)}
                  </div>
                </div>
              ))}
            </div>

            <div className="spacer" />
            <div className="sub-panel-title">選択デバイス詳細</div>
            {!selectedItem ? (
              <div className="detail-empty">地図の矢印または左の一覧を選択してください。</div>
            ) : (
              <div className="detail-grid">
                <div className="k">deviceId</div><div>{selectedItem.deviceId ?? '-'}</div>
                <div className="k">状態</div><div>{selectedItem.online ? 'ONLINE' : 'OFFLINE'}</div>
                <div className="k">RTK</div><div>{selectedItem.rtkStatus ?? 'UNKNOWN'}</div>
                <div className="k">緯度</div><div>{latLngText(selectedItem.lat)}</div>
                <div className="k">経度</div><div>{latLngText(selectedItem.lon)}</div>
                <div className="k">最終受信</div><div>{formatTime(selectedItem.lastSeen)}</div>
                <div className="k">経過</div><div>{relativeTime(selectedItem.lastSeen)}</div>
                <div className="k">subscribeId</div><div>{selectedItem.raw?.subscribeId ?? '-'}</div>
                <div className="k">rxIntervalMs</div><div>{selectedItem.raw?.rxIntervalMs ?? '-'}</div>
                <div className="k">updatedAt</div><div>{formatTime(selectedItem.raw?.updatedAt ?? '-')}</div>
              </div>
            )}
          </div>
        </section>

        <section className="panel map-panel">
          <div className="panel-header">地図</div>
          <div ref={mapRef} id="map" />
        </section>
      </div>
    </div>
  )
}
