/**
 * Zero-cost Cloudflare Worker proxy for free live train feeds:
 *   - Always on (keyless): Spain (Renfe), Ireland (Irish Rail), Norway (Entur),
 *     US Commuter Rail (MBTA Boston, SEPTA Philadelphia)
 *   - Optional ($0 free API key via `wrangler secret put`):
 *     - NS_API_KEY: Netherlands (NS Virtual Train API)
 *     - TRAFIKVERKET_API_KEY: Sweden (Trafikverket TrainPosition API)
 *     - ODPT_API_KEY: Japan (ODPT Public Transportation Open Data Center)
 *
 * Deploy on Cloudflare Workers free tier (100,000 requests/day):
 *   cd worker && npx wrangler deploy
 */

const RENFE_URL = "https://gtfsrt.renfe.com/vehicle_positions.json";
const IRISH_RAIL_URL = "https://api.irishrail.ie/realtime/realtime.asmx/getCurrentTrainsXML";
const ENTUR_URL = "https://api.entur.io/realtime/v2/vehicles/graphql";
const ENTUR_QUERY = `{
  vehicles(mode: rail) {
    vehicleId
    lastUpdated
    line { lineRef lineName publicCode }
    location { latitude longitude }
    speed
    delay
  }
}`;
const MBTA_URL = "https://api-v3.mbta.com/vehicles?filter[route_type]=2";
const SEPTA_URL = "https://www3.septa.org/api/TrainView/index.php";
const NS_URL = "https://gateway.apiportal.ns.nl/virtual-train-api/api/vehicle";
const TRAFIKVERKET_URL = "https://api.trafikinfo.trafikverket.se/v2/data.json";
const ODPT_STATIONS_URL = "https://api.odpt.org/api/v4/odpt:Station";
const ODPT_TRAINS_URL = "https://api.odpt.org/api/v4/odpt:Train";

let odptStationsCache = { expires: 0, stations: null };

const CACHE_TTL_SECONDS = 30;
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

async function fetchSpain() {
  const res = await fetch(RENFE_URL, { headers: { "User-Agent": "trains-map-worker/1.0" } });
  if (!res.ok) throw new Error(`Renfe HTTP ${res.status}`);
  const data = await res.json();
  const entities = Array.isArray(data?.entity) ? data.entity : [];
  const trains = [];

  for (const item of entities) {
    const v = item?.vehicle;
    const pos = v?.position;
    const lat = Number(pos?.latitude);
    const lon = Number(pos?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;
    const speedMs = Number(pos?.speed);
    const label = v?.vehicle?.label || v?.trip?.routeId || v?.vehicle?.id || item?.id || "Renfe";
    trains.push({
      country: "ES",
      operator: "Renfe",
      id: String(v?.vehicle?.id || item?.id || label),
      name: String(label),
      lat,
      lon,
      speedKmh: Number.isFinite(speedMs) && speedMs >= 0 ? Math.round(speedMs * 3.6) : null,
      status: v?.currentStatus || "",
      direction: "",
      updatedAt: v?.timestamp ? new Date(Number(v.timestamp) * 1000).toISOString() : "",
    });
  }
  return trains;
}

function extractXmlTag(block, tag) {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i");
  const match = block.match(re);
  return match ? match[1].trim() : "";
}

async function fetchIreland() {
  const res = await fetch(IRISH_RAIL_URL, { headers: { "User-Agent": "trains-map-worker/1.0" } });
  if (!res.ok) throw new Error(`IrishRail HTTP ${res.status}`);
  const xml = await res.text();
  const blocks = xml.match(/<objTrainPositions>[\s\S]*?<\/objTrainPositions>/gi) || [];
  const trains = [];

  for (const block of blocks) {
    const lat = Number(extractXmlTag(block, "TrainLatitude"));
    const lon = Number(extractXmlTag(block, "TrainLongitude"));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;
    const code = extractXmlTag(block, "TrainCode") || "Train";
    const status = extractXmlTag(block, "TrainStatus");
    const direction = extractXmlTag(block, "Direction");
    const message = extractXmlTag(block, "PublicMessage").replace(/\\n/g, " · ");
    trains.push({
      country: "IE",
      operator: "Irish Rail",
      id: code,
      name: code,
      lat,
      lon,
      speedKmh: null,
      status: message || status,
      direction,
      updatedAt: "",
    });
  }
  return trains;
}

async function fetchNorway() {
  const res = await fetch(ENTUR_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "ET-Client-Name": "trains-map-viewer" },
    body: JSON.stringify({ query: ENTUR_QUERY }),
  });
  if (!res.ok) throw new Error(`Entur HTTP ${res.status}`);
  const json = await res.json();
  const vehicles = Array.isArray(json?.data?.vehicles) ? json.data.vehicles : [];
  const trains = [];

  for (const v of vehicles) {
    const lat = Number(v?.location?.latitude);
    const lon = Number(v?.location?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;
    const speedMs = Number(v?.speed);
    const lineName = v?.line?.publicCode || v?.line?.lineName || v?.vehicleId || "Train";
    const delaySec = Number(v?.delay);
    let status = "";
    if (Number.isFinite(delaySec)) {
      const delayMin = Math.round(delaySec / 60);
      status = delayMin > 0 ? `+${delayMin} min` : (delayMin < 0 ? `${delayMin} min` : "On time");
    }
    trains.push({
      country: "NO",
      operator: "Entur (Norway)",
      id: String(v?.vehicleId || lineName),
      name: String(lineName),
      lat,
      lon,
      speedKmh: Number.isFinite(speedMs) && speedMs >= 0 ? Math.round(speedMs * 3.6) : null,
      status,
      direction: v?.line?.lineName || "",
      updatedAt: v?.lastUpdated || "",
    });
  }
  return trains;
}

async function fetchUsCommuter() {
  const trains = [];
  const [mbtaRes, septaRes] = await Promise.allSettled([
    fetch(MBTA_URL, { headers: { "User-Agent": "trains-map-worker/1.0" } }).then((r) => (r.ok ? r.json() : null)),
    fetch(SEPTA_URL, { headers: { "User-Agent": "trains-map-worker/1.0" } }).then((r) => (r.ok ? r.json() : null)),
  ]);

  if (mbtaRes.status === "fulfilled" && Array.isArray(mbtaRes.value?.data)) {
    for (const item of mbtaRes.value.data) {
      const attrs = item?.attributes || {};
      const lat = Number(attrs.latitude);
      const lon = Number(attrs.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;
      const routeId = item?.relationships?.route?.data?.id || "";
      const label = attrs.label || item.id || "MBTA";
      const speedMs = Number(attrs.speed);
      trains.push({
        country: "US_CR",
        operator: "MBTA Commuter Rail",
        id: String(item.id || label),
        name: `${routeId} #${label}`.trim(),
        lat,
        lon,
        speedKmh: Number.isFinite(speedMs) && speedMs >= 0 ? Math.round(speedMs * 3.6) : null,
        status: attrs.current_status || "",
        direction: "",
        updatedAt: attrs.updated_at || "",
      });
    }
  }

  if (septaRes.status === "fulfilled" && Array.isArray(septaRes.value)) {
    for (const t of septaRes.value) {
      const lat = Number(t.lat);
      const lon = Number(t.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;
      const line = t.line || "Regional Rail";
      const trainno = t.trainno || "";
      const delayed = t.late ?? t.delayed;
      let status = delayed && String(delayed) !== "0" ? `+${delayed} min` : "On time";
      if (t.nextstop) status += ` · Next: ${t.nextstop}`;
      trains.push({
        country: "US_CR",
        operator: "SEPTA Regional Rail",
        id: String(trainno || line),
        name: `${line} #${trainno}`.trim(),
        lat,
        lon,
        speedKmh: null,
        status,
        direction: t.dest || "",
        updatedAt: "",
      });
    }
  }
  return trains;
}

async function fetchNetherlands(apiKey) {
  const res = await fetch(NS_URL, {
    headers: { "Ocp-Apim-Subscription-Key": apiKey, "User-Agent": "trains-map-worker/1.0" },
  });
  if (!res.ok) throw new Error(`NS HTTP ${res.status}`);
  const data = await res.json();
  const raw = Array.isArray(data?.payload?.treinen) ? data.payload.treinen : (Array.isArray(data) ? data : []);
  const trains = [];
  for (const t of raw) {
    const lat = Number(t.lat ?? t.latitude);
    const lon = Number(t.lng ?? t.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;
    const speed = Number(t.snelheid ?? t.speed);
    const num = t.treinNummer || t.trainNumber || t.ritId || "NS";
    trains.push({
      country: "NL",
      operator: "NS (Netherlands)",
      id: String(num),
      name: `${t.type || "NS"} #${num}`,
      lat,
      lon,
      speedKmh: Number.isFinite(speed) ? Math.round(speed) : null,
      status: "",
      direction: "",
      updatedAt: "",
    });
  }
  return trains;
}

async function fetchSweden(apiKey) {
  const xmlQuery =
    `<REQUEST><LOGIN authenticationkey="${apiKey}" />` +
    `<QUERY objecttype="TrainPosition" namespace="järnväg.trafikinfo" schemaversion="1.1">` +
    `<FILTER><EQ name="Deleted" value="false" /></FILTER>` +
    `<INCLUDE>Train.AdvertisedTrainNumber</INCLUDE><INCLUDE>Position.WGS84</INCLUDE>` +
    `<INCLUDE>Speed</INCLUDE><INCLUDE>TimeStamp</INCLUDE></QUERY></REQUEST>`;
  const res = await fetch(TRAFIKVERKET_URL, {
    method: "POST",
    headers: { "Content-Type": "text/xml", "User-Agent": "trains-map-worker/1.0" },
    body: xmlQuery,
  });
  if (!res.ok) throw new Error(`Trafikverket HTTP ${res.status}`);
  const data = await res.json();
  const results = data?.RESPONSE?.RESULT?.[0]?.TrainPosition || [];
  const trains = [];
  for (const item of results) {
    const wkt = item?.Position?.WGS84 || "";
    const m = wkt.match(/POINT\s*\(\s*([-0-9.]+)\s+([-0-9.]+)\s*\)/);
    if (!m) continue;
    const lon = Number(m[1]);
    const lat = Number(m[2]);
    const num = item?.Train?.AdvertisedTrainNumber || "Train";
    const speed = Number(item?.Speed);
    trains.push({
      country: "SE",
      operator: "Trafikverket (Sweden)",
      id: String(num),
      name: `Train #${num}`,
      lat,
      lon,
      speedKmh: Number.isFinite(speed) ? Math.round(speed) : null,
      status: "",
      direction: "",
      updatedAt: item?.TimeStamp || "",
    });
  }
  return trains;
}

async function getOdptStations(apiKey) {
  const now = Date.now();
  if (odptStationsCache.stations && now < odptStationsCache.expires) {
    return odptStationsCache.stations;
  }
  const res = await fetch(`${ODPT_STATIONS_URL}?acl:consumerKey=${encodeURIComponent(apiKey)}`, {
    headers: { "User-Agent": "trains-map-worker/1.0" },
  });
  if (!res.ok) throw new Error(`ODPT Station HTTP ${res.status}`);
  const data = await res.json();
  const map = new Map();
  if (Array.isArray(data)) {
    for (const st of data) {
      const key = st["owl:sameAs"];
      const lat = Number(st["geo:lat"]);
      const lon = Number(st["geo:long"]);
      if (!key || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const title = st["odpt:stationTitle"]?.en || st["dc:title"] || key.split(".").pop();
      map.set(key, [lat, lon, String(title)]);
    }
  }
  odptStationsCache = { expires: now + 86400_000, stations: map };
  return map;
}

async function fetchJapan(apiKey) {
  const stations = await getOdptStations(apiKey);
  const res = await fetch(`${ODPT_TRAINS_URL}?acl:consumerKey=${encodeURIComponent(apiKey)}`, {
    headers: { "User-Agent": "trains-map-worker/1.0" },
  });
  if (!res.ok) throw new Error(`ODPT Train HTTP ${res.status}`);
  const data = await res.json();
  const trains = [];
  if (!Array.isArray(data)) return trains;

  for (const t of data) {
    const fromSt = stations.get(t["odpt:fromStation"] || "");
    const toSt = stations.get(t["odpt:toStation"] || "");
    let lat, lon, segment;
    if (fromSt && toSt) {
      lat = (fromSt[0] + toSt[0]) / 2;
      lon = (fromSt[1] + toSt[1]) / 2;
      segment = `${fromSt[2]} → ${toSt[2]}`;
    } else if (fromSt) {
      lat = fromSt[0];
      lon = fromSt[1];
      segment = `At ${fromSt[2]}`;
    } else if (toSt) {
      lat = toSt[0];
      lon = toSt[1];
      segment = `Approaching ${toSt[2]}`;
    } else {
      continue;
    }

    const operator = String(t["odpt:operator"] || "ODPT").split(":").pop();
    const railway = String(t["odpt:railway"] || "").split(".").pop();
    const num = String(t["odpt:trainNumber"] || t["owl:sameAs"] || "Train");
    const delaySec = Number(t["odpt:delay"]);
    let delayStr = "";
    if (Number.isFinite(delaySec)) {
      const delayMin = Math.round(delaySec / 60);
      delayStr = delayMin > 0 ? `+${delayMin} min` : "On time";
    }
    const status = [segment, delayStr].filter(Boolean).join(" · ");
    trains.push({
      country: "JP",
      operator: `${operator} (Japan ODPT)`,
      id: num,
      name: `${railway} #${num}`.trim(),
      lat,
      lon,
      speedKmh: null,
      status,
      direction: "",
      updatedAt: t["dc:date"] || "",
    });
  }
  return trains;
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    if (url.pathname !== "/" && url.pathname !== "/trains" && url.pathname !== "/api/eu-trains") {
      return new Response(JSON.stringify({ error: "Not found" }), {
        status: 404,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }

    const cache = caches.default;
    const cacheKey = new Request(url.origin + "/trains", { method: "GET" });
    const cached = await cache.match(cacheKey);
    if (cached) return cached;

    const entries = [
      ["ES", fetchSpain()],
      ["IE", fetchIreland()],
      ["NO", fetchNorway()],
      ["US_CR", fetchUsCommuter()],
    ];
    if (env?.NS_API_KEY) entries.push(["NL", fetchNetherlands(env.NS_API_KEY)]);
    if (env?.TRAFIKVERKET_API_KEY) entries.push(["SE", fetchSweden(env.TRAFIKVERKET_API_KEY)]);
    if (env?.ODPT_API_KEY) entries.push(["JP", fetchJapan(env.ODPT_API_KEY)]);

    const settled = await Promise.allSettled(entries.map(([, p]) => p));
    const trains = [];
    const counts = {};
    const errors = [];

    settled.forEach((res, idx) => {
      const code = entries[idx][0];
      if (res.status === "fulfilled") {
        counts[code] = res.value.length;
        trains.push(...res.value);
      } else {
        counts[code] = null;
        errors.push(`${code}: ${res.reason?.message || "failed"}`);
      }
    });

    const response = new Response(
      JSON.stringify({ updatedAt: new Date().toISOString(), counts, errors, trains }),
      {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": `public, max-age=${CACHE_TTL_SECONDS}`,
        },
      }
    );

    ctx.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  },
};
