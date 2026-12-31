#!/usr/bin/env python3
"""Local dev server for docs/ with a built-in /api/eu-trains proxy.

Serves the static map from docs/ and proxies free live train feeds with 30-second
in-memory caching so browser CORS restrictions don't block local testing:
  - Always on (keyless): Spain (Renfe), Ireland (Irish Rail), Norway (Entur),
    US Commuter Rail (MBTA Boston, SEPTA Philadelphia)
  - Optional ($0 free API key via env vars):
    - NS_API_KEY: Netherlands (NS Virtual Train API)
    - TRAFIKVERKET_API_KEY: Sweden (Trafikverket TrainPosition API)
    - ODPT_API_KEY: Japan (ODPT Public Transportation Open Data Center)

Usage:
    python server.py
Then open http://127.0.0.1:8000
"""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import os
import re
import time
import urllib.request
import xml.etree.ElementTree as ET

DOCS_DIR = Path(__file__).resolve().parent / "docs"
HOST = "127.0.0.1"
PORT = 8000
CACHE_TTL_SECONDS = 30
REQUEST_TIMEOUT = 12

RENFE_URL = "https://gtfsrt.renfe.com/vehicle_positions.json"
IRISH_RAIL_URL = "https://api.irishrail.ie/realtime/realtime.asmx/getCurrentTrainsXML"
ENTUR_URL = "https://api.entur.io/realtime/v2/vehicles/graphql"
ENTUR_QUERY = """{
  vehicles(mode: rail) {
    vehicleId
    lastUpdated
    line { lineRef lineName publicCode }
    location { latitude longitude }
    speed
    delay
  }
}"""
MBTA_URL = "https://api-v3.mbta.com/vehicles?filter[route_type]=2"
SEPTA_URL = "https://www3.septa.org/api/TrainView/index.php"
NS_URL = "https://gateway.apiportal.ns.nl/virtual-train-api/api/vehicle"
TRAFIKVERKET_URL = "https://api.trafikinfo.trafikverket.se/v2/data.json"
ODPT_STATIONS_URL = "https://api.odpt.org/api/v4/odpt:Station"
ODPT_TRAINS_URL = "https://api.odpt.org/api/v4/odpt:Train"

_cache = {"expires": 0.0, "payload": None}
_odpt_stations_cache = {"expires": 0.0, "stations": {}}


def fetch_spain():
    req = urllib.request.Request(RENFE_URL, headers={"User-Agent": "trains-map-local/1.0"})
    with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    trains = []
    for item in data.get("entity", []) or []:
        v = item.get("vehicle") or {}
        pos = v.get("position") or {}
        try:
            lat = float(pos.get("latitude"))
            lon = float(pos.get("longitude"))
        except (TypeError, ValueError):
            continue
        if lat == 0 and lon == 0:
            continue

        speed_kmh = None
        if pos.get("speed") is not None:
            try:
                speed_ms = float(pos["speed"])
                if speed_ms >= 0:
                    speed_kmh = round(speed_ms * 3.6)
            except (TypeError, ValueError):
                pass

        veh = v.get("vehicle") or {}
        trip = v.get("trip") or {}
        label = veh.get("label") or trip.get("routeId") or veh.get("id") or item.get("id") or "Renfe"
        ts = v.get("timestamp")
        updated = ""
        if ts:
            try:
                updated = datetime.fromtimestamp(float(ts), tz=timezone.utc).isoformat()
            except (TypeError, ValueError, OSError):
                pass

        trains.append({
            "country": "ES",
            "operator": "Renfe",
            "id": str(veh.get("id") or item.get("id") or label),
            "name": str(label),
            "lat": lat,
            "lon": lon,
            "speedKmh": speed_kmh,
            "status": str(v.get("currentStatus") or ""),
            "direction": "",
            "updatedAt": updated,
        })
    return trains


def fetch_ireland():
    req = urllib.request.Request(IRISH_RAIL_URL, headers={"User-Agent": "trains-map-local/1.0"})
    with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT) as resp:
        xml_bytes = resp.read()

    root = ET.fromstring(xml_bytes)
    trains = []
    for elem in root.iter():
        if not elem.tag.endswith("objTrainPositions"):
            continue
        fields = {child.tag.split("}")[-1]: (child.text or "").strip() for child in elem}
        try:
            lat = float(fields.get("TrainLatitude", ""))
            lon = float(fields.get("TrainLongitude", ""))
        except ValueError:
            continue
        if lat == 0 and lon == 0:
            continue

        code = fields.get("TrainCode") or "Train"
        msg = fields.get("PublicMessage", "").replace("\\n", " · ")
        trains.append({
            "country": "IE",
            "operator": "Irish Rail",
            "id": code,
            "name": code,
            "lat": lat,
            "lon": lon,
            "speedKmh": None,
            "status": msg or fields.get("TrainStatus", ""),
            "direction": fields.get("Direction", ""),
            "updatedAt": "",
        })
    return trains


def fetch_norway():
    body = json.dumps({"query": ENTUR_QUERY}).encode("utf-8")
    req = urllib.request.Request(
        ENTUR_URL,
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "ET-Client-Name": "trains-map-local",
        },
    )
    with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    vehicles = (data.get("data") or {}).get("vehicles") or []
    trains = []
    for v in vehicles:
        loc = v.get("location") or {}
        try:
            lat = float(loc.get("latitude"))
            lon = float(loc.get("longitude"))
        except (TypeError, ValueError):
            continue
        if lat == 0 and lon == 0:
            continue

        speed_kmh = None
        if v.get("speed") is not None:
            try:
                speed_ms = float(v["speed"])
                if speed_ms >= 0:
                    speed_kmh = round(speed_ms * 3.6)
            except (TypeError, ValueError):
                pass

        line = v.get("line") or {}
        name = line.get("publicCode") or line.get("lineName") or v.get("vehicleId") or "Train"
        status = ""
        if v.get("delay") is not None:
            try:
                delay_min = round(float(v["delay"]) / 60)
                status = f"+{delay_min} min" if delay_min > 0 else (f"{delay_min} min" if delay_min < 0 else "On time")
            except (TypeError, ValueError):
                pass

        trains.append({
            "country": "NO",
            "operator": "Entur (Norway)",
            "id": str(v.get("vehicleId") or name),
            "name": str(name),
            "lat": lat,
            "lon": lon,
            "speedKmh": speed_kmh,
            "status": status,
            "direction": str(line.get("lineName") or ""),
            "updatedAt": str(v.get("lastUpdated") or ""),
        })
    return trains


def fetch_us_commuter():
    trains = []

    # 1. MBTA Boston Commuter Rail (keyless JSON:API)
    try:
        req = urllib.request.Request(MBTA_URL, headers={"User-Agent": "trains-map-local/1.0"})
        with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT) as resp:
            mbta = json.loads(resp.read().decode("utf-8"))
        for item in mbta.get("data", []) or []:
            attrs = item.get("attributes") or {}
            try:
                lat = float(attrs.get("latitude"))
                lon = float(attrs.get("longitude"))
            except (TypeError, ValueError):
                continue
            if lat == 0 and lon == 0:
                continue
            route_id = (((item.get("relationships") or {}).get("route") or {}).get("data") or {}).get("id") or ""
            label = attrs.get("label") or item.get("id") or "MBTA"
            speed_kmh = None
            if attrs.get("speed") is not None:
                try:
                    speed_ms = float(attrs["speed"])
                    if speed_ms >= 0:
                        speed_kmh = round(speed_ms * 3.6)
                except (TypeError, ValueError):
                    pass
            trains.append({
                "country": "US_CR",
                "operator": "MBTA Commuter Rail",
                "id": str(item.get("id") or label),
                "name": f"{route_id} #{label}".strip(),
                "lat": lat,
                "lon": lon,
                "speedKmh": speed_kmh,
                "status": str(attrs.get("current_status") or ""),
                "direction": "",
                "updatedAt": str(attrs.get("updated_at") or ""),
            })
    except Exception:
        pass

    # 2. SEPTA Philadelphia Regional Rail (keyless JSON)
    try:
        req = urllib.request.Request(SEPTA_URL, headers={"User-Agent": "trains-map-local/1.0"})
        with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT) as resp:
            septa = json.loads(resp.read().decode("utf-8"))
        if isinstance(septa, list):
            for t in septa:
                try:
                    lat = float(t.get("lat"))
                    lon = float(t.get("lon"))
                except (TypeError, ValueError):
                    continue
                if lat == 0 and lon == 0:
                    continue
                line = t.get("line") or "Regional Rail"
                trainno = t.get("trainno") or ""
                delayed = t.get("late") if t.get("late") is not None else t.get("delayed")
                status = f"+{delayed} min" if delayed and str(delayed) != "0" else "On time"
                if t.get("nextstop"):
                    status += f" · Next: {t['nextstop']}"
                trains.append({
                    "country": "US_CR",
                    "operator": "SEPTA Regional Rail",
                    "id": str(trainno or line),
                    "name": f"{line} #{trainno}".strip(),
                    "lat": lat,
                    "lon": lon,
                    "speedKmh": None,
                    "status": status,
                    "direction": str(t.get("dest") or ""),
                    "updatedAt": "",
                })
    except Exception:
        pass

    return trains


def fetch_netherlands(api_key):
    req = urllib.request.Request(
        NS_URL,
        headers={
            "Ocp-Apim-Subscription-Key": api_key,
            "User-Agent": "trains-map-local/1.0",
        },
    )
    with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    raw = (data.get("payload") or {}).get("treinen") if isinstance(data, dict) else data
    if not isinstance(raw, list):
        raw = []
    trains = []
    for t in raw:
        try:
            lat = float(t.get("lat") if t.get("lat") is not None else t.get("latitude"))
            lon = float(t.get("lng") if t.get("lng") is not None else t.get("longitude"))
        except (TypeError, ValueError):
            continue
        if lat == 0 and lon == 0:
            continue
        speed = t.get("snelheid") if t.get("snelheid") is not None else t.get("speed")
        speed_kmh = None
        if speed is not None:
            try:
                speed_kmh = round(float(speed))
            except (TypeError, ValueError):
                pass
        num = t.get("treinNummer") or t.get("trainNumber") or t.get("ritId") or "NS"
        t_type = t.get("type") or "NS"
        trains.append({
            "country": "NL",
            "operator": "NS (Netherlands)",
            "id": str(num),
            "name": f"{t_type} #{num}",
            "lat": lat,
            "lon": lon,
            "speedKmh": speed_kmh,
            "status": "",
            "direction": "",
            "updatedAt": "",
        })
    return trains


def fetch_sweden(api_key):
    xml_query = (
        f'<REQUEST><LOGIN authenticationkey="{api_key}" />'
        '<QUERY objecttype="TrainPosition" namespace="järnväg.trafikinfo" schemaversion="1.1">'
        "<FILTER><EQ name=\"Deleted\" value=\"false\" /></FILTER>"
        "<INCLUDE>Train.AdvertisedTrainNumber</INCLUDE>"
        "<INCLUDE>Position.WGS84</INCLUDE>"
        "<INCLUDE>Speed</INCLUDE>"
        "<INCLUDE>TimeStamp</INCLUDE>"
        "</QUERY></REQUEST>"
    ).encode("utf-8")
    req = urllib.request.Request(
        TRAFIKVERKET_URL,
        data=xml_query,
        method="POST",
        headers={"Content-Type": "text/xml", "User-Agent": "trains-map-local/1.0"},
    )
    with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    results = ((data.get("RESPONSE") or {}).get("RESULT") or [{}])[0].get("TrainPosition") or []
    trains = []
    for item in results:
        wkt = (item.get("Position") or {}).get("WGS84") or ""
        match = re.search(r"POINT\s*\(\s*([-0-9.]+)\s+([-0-9.]+)\s*\)", wkt)
        if not match:
            continue
        lon = float(match.group(1))
        lat = float(match.group(2))
        num = (item.get("Train") or {}).get("AdvertisedTrainNumber") or "Train"
        speed_kmh = None
        if item.get("Speed") is not None:
            try:
                speed_kmh = round(float(item["Speed"]))
            except (TypeError, ValueError):
                pass
        trains.append({
            "country": "SE",
            "operator": "Trafikverket (Sweden)",
            "id": str(num),
            "name": f"Train #{num}",
            "lat": lat,
            "lon": lon,
            "speedKmh": speed_kmh,
            "status": "",
            "direction": "",
            "updatedAt": str(item.get("TimeStamp") or ""),
        })
    return trains


def _get_odpt_stations(api_key):
    now = time.monotonic()
    if _odpt_stations_cache["stations"] and now < _odpt_stations_cache["expires"]:
        return _odpt_stations_cache["stations"]

    url = f"{ODPT_STATIONS_URL}?acl:consumerKey={api_key}"
    req = urllib.request.Request(url, headers={"User-Agent": "trains-map-local/1.0"})
    with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    stations = {}
    if isinstance(data, list):
        for st in data:
            key = st.get("owl:sameAs")
            lat = st.get("geo:lat")
            lon = st.get("geo:long")
            if not key or lat is None or lon is None:
                continue
            try:
                title = (st.get("odpt:stationTitle") or {}).get("en") or st.get("dc:title") or key.split(".")[-1]
                stations[key] = (float(lat), float(lon), str(title))
            except (TypeError, ValueError):
                continue

    _odpt_stations_cache["stations"] = stations
    _odpt_stations_cache["expires"] = now + 86400
    return stations


def fetch_japan(api_key):
    stations = _get_odpt_stations(api_key)
    url = f"{ODPT_TRAINS_URL}?acl:consumerKey={api_key}"
    req = urllib.request.Request(url, headers={"User-Agent": "trains-map-local/1.0"})
    with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    trains = []
    if not isinstance(data, list):
        return trains

    for t in data:
        from_st = stations.get(t.get("odpt:fromStation") or "")
        to_st = stations.get(t.get("odpt:toStation") or "")
        if from_st and to_st:
            lat = (from_st[0] + to_st[0]) / 2.0
            lon = (from_st[1] + to_st[1]) / 2.0
            segment = f"{from_st[2]} → {to_st[2]}"
        elif from_st:
            lat, lon = from_st[0], from_st[1]
            segment = f"At {from_st[2]}"
        elif to_st:
            lat, lon = to_st[0], to_st[1]
            segment = f"Approaching {to_st[2]}"
        else:
            continue

        op_raw = str(t.get("odpt:operator") or "ODPT")
        operator = op_raw.split(":")[-1]
        railway = str(t.get("odpt:railway") or "").split(".")[-1]
        num = str(t.get("odpt:trainNumber") or t.get("owl:sameAs") or "Train")
        delay_sec = t.get("odpt:delay")
        delay_str = ""
        if delay_sec is not None:
            try:
                delay_min = round(float(delay_sec) / 60)
                delay_str = f"+{delay_min} min" if delay_min > 0 else "On time"
            except (TypeError, ValueError):
                pass
        status = " · ".join(p for p in (segment, delay_str) if p)

        trains.append({
            "country": "JP",
            "operator": f"{operator} (Japan ODPT)",
            "id": num,
            "name": f"{railway} #{num}".strip(),
            "lat": lat,
            "lon": lon,
            "speedKmh": None,
            "status": status,
            "direction": "",
            "updatedAt": str(t.get("dc:date") or ""),
        })
    return trains


def get_eu_trains_payload():
    now = time.monotonic()
    if _cache["payload"] is not None and now < _cache["expires"]:
        return _cache["payload"]

    fetchers = {
        "ES": fetch_spain,
        "IE": fetch_ireland,
        "NO": fetch_norway,
        "US_CR": fetch_us_commuter,
    }
    ns_key = os.environ.get("NS_API_KEY", "").strip()
    if ns_key:
        fetchers["NL"] = lambda: fetch_netherlands(ns_key)
    se_key = os.environ.get("TRAFIKVERKET_API_KEY", "").strip()
    if se_key:
        fetchers["SE"] = lambda: fetch_sweden(se_key)
    jp_key = os.environ.get("ODPT_API_KEY", "").strip()
    if jp_key:
        fetchers["JP"] = lambda: fetch_japan(jp_key)

    trains = []
    counts = {}
    errors = []

    with ThreadPoolExecutor(max_workers=len(fetchers)) as pool:
        futures = {code: pool.submit(fn) for code, fn in fetchers.items()}
        for code, fut in futures.items():
            try:
                result = fut.result()
                counts[code] = len(result)
                trains.extend(result)
            except Exception as exc:
                counts[code] = None
                errors.append(f"{code}: {exc}")

    payload = json.dumps({
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "counts": counts,
        "errors": errors,
        "trains": trains,
    }).encode("utf-8")

    _cache["payload"] = payload
    _cache["expires"] = now + CACHE_TTL_SECONDS
    return payload


class MapRequestHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(DOCS_DIR), **kwargs)

    def do_GET(self):
        if self.path.split("?", 1)[0] == "/api/eu-trains":
            body = get_eu_trains_payload()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Cache-Control", f"public, max-age={CACHE_TTL_SECONDS}")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), MapRequestHandler)
    enabled_optional = [k for k in ("NS_API_KEY", "TRAFIKVERKET_API_KEY", "ODPT_API_KEY") if os.environ.get(k)]
    print(f"Serving {DOCS_DIR} at http://{HOST}:{PORT}")
    print("Built-in proxy active at /api/eu-trains (ES, IE, NO, US Commuter MBTA+SEPTA)")
    if enabled_optional:
        print(f"Optional free-key feeds enabled: {', '.join(enabled_optional)}")
    else:
        print("Optional free-key feeds via env vars: NS_API_KEY (NL), TRAFIKVERKET_API_KEY (SE), ODPT_API_KEY (JP)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
