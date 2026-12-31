// Global Population, Terrain, and Railway Map (MapLibre GL JS v5)

// --- 1. Parse initial shareable URL hash state ---
function parseHashState() {
    const raw = window.location.hash.replace(/^#/, '');
    const params = new URLSearchParams(raw);
    const lat = Number(params.get('lat'));
    const lng = Number(params.get('lng'));
    const z = Number(params.get('z'));
    const densityParam = params.get('density');
    const densityNum = densityParam !== null ? Number(densityParam) : 65;

    return {
        lat: Number.isFinite(lat) && lat >= -85 && lat <= 85 ? lat : 39,
        lng: Number.isFinite(lng) && lng >= -180 && lng <= 180 ? lng : -98,
        zoom: Number.isFinite(z) && z >= 1 && z <= 19 ? z : 3.5,
        globe: params.get('globe') === '1',
        base: params.get('base') === 'elevation' ? 'elevation' : 'terrain',
        densityOn: densityParam !== '0',
        densityOpacity: Number.isFinite(densityNum) && densityNum >= 0 && densityNum <= 100
            ? (densityNum === 0 ? 65 : densityNum)
            : 65,
        rail: params.get('rail') || '',
        trains: params.get('trains') === '1'
    };
}

const initialState = parseHashState();

// --- 2. Tile sources & layer definitions ---
const worldPopRule = {
    rasterFunction: 'Colormap',
    rasterFunctionArguments: {
        Raster: {
            rasterFunction: 'Remap',
            rasterFunctionArguments: {
                Raster: '$$',
                InputRanges: [1, 10, 10, 100, 100, 1000, 1000, 10000, 10000, 10000000],
                OutputValues: [1, 2, 3, 4, 5],
                AllowUnmatched: false
            }
        },
        Colormap: [
            [1, 255, 255, 178],
            [2, 254, 204, 92],
            [3, 253, 141, 60],
            [4, 240, 59, 32],
            [5, 189, 0, 38]
        ]
    }
};

const worldPopParams = new URLSearchParams({
    bboxSR: '3857',
    imageSR: '3857',
    size: '256,256',
    format: 'png32',
    transparent: 'true',
    f: 'image',
    time: '1577836800000',
    interpolation: 'RSP_NearestNeighbor',
    renderingRule: JSON.stringify(worldPopRule)
});

const worldPopTileUrl =
    'https://worldpop.arcgis.com/arcgis/rest/services/WorldPop_Population_Density_1km/ImageServer/exportImage?' +
    worldPopParams.toString() + '&bbox={bbox-epsg-3857}';

const railAttribution =
    'Data: <a href="https://www.openstreetmap.org/copyright">&copy; OpenStreetMap contributors</a>; ' +
    'Style: <a href="https://creativecommons.org/licenses/by-sa/2.0/">CC BY-SA 2.0</a> ' +
    '<a href="https://www.openrailwaymap.org/">OpenRailwayMap</a>';

const RAIL_LAYERS = {
    'rail-maxspeed': { slug: 'maxspeed', label: 'Railway speeds', url: 'https://tiles.openrailwaymap.org/maxspeed/{z}/{x}/{y}.png' },
    'rail-standard': { slug: 'standard', label: 'Railway standard', url: 'https://tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png' },
    'rail-electrified': { slug: 'electrified', label: 'Railway electrification', url: 'https://tiles.openrailwaymap.org/electrified/{z}/{x}/{y}.png' },
    'rail-gauge': { slug: 'gauge', label: 'Railway gauge', url: 'https://tiles.openrailwaymap.org/gauge/{z}/{x}/{y}.png' },
    'rail-signals': { slug: 'signals', label: 'Railway signaling', url: 'https://tiles.openrailwaymap.org/signals/{z}/{x}/{y}.png' }
};

const initialRailId = Object.keys(RAIL_LAYERS).find(function(id) {
    return RAIL_LAYERS[id].slug === initialState.rail || id === initialState.rail;
}) || '';

const sources = {
    terrain: {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        maxzoom: 13,
        attribution: 'Tiles &copy; Esri'
    },
    elevation: {
        type: 'raster',
        tiles: [
            'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
            'https://b.tile.opentopomap.org/{z}/{x}/{y}.png',
            'https://c.tile.opentopomap.org/{z}/{x}/{y}.png'
        ],
        tileSize: 256,
        maxzoom: 17,
        attribution: 'Map data: &copy; OpenStreetMap contributors, SRTM | Map style: &copy; OpenTopoMap'
    },
    density: {
        type: 'raster',
        tiles: [worldPopTileUrl],
        tileSize: 256,
        maxzoom: 13,
        attribution: 'Population: <a href="https://www.worldpop.org/doi/10.5258/SOTON/WP00674">WorldPop</a> and Esri (2020)'
    },
    'live-trains': {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
    }
};

const layers = [
    {
        id: 'terrain',
        type: 'raster',
        source: 'terrain',
        layout: { visibility: initialState.base === 'terrain' ? 'visible' : 'none' }
    },
    {
        id: 'elevation',
        type: 'raster',
        source: 'elevation',
        layout: { visibility: initialState.base === 'elevation' ? 'visible' : 'none' }
    },
    {
        id: 'density',
        type: 'raster',
        source: 'density',
        layout: { visibility: initialState.densityOn ? 'visible' : 'none' },
        paint: { 'raster-opacity': initialState.densityOpacity / 100 }
    }
];

Object.keys(RAIL_LAYERS).forEach(function(id) {
    sources[id] = {
        type: 'raster',
        tiles: [RAIL_LAYERS[id].url],
        tileSize: 256,
        maxzoom: 19,
        attribution: railAttribution
    };
    layers.push({
        id: id,
        type: 'raster',
        source: id,
        layout: { visibility: id === initialRailId ? 'visible' : 'none' }
    });
});

// Zoom-scaled train markers so dense regions stay crisp on the globe and clickable zoomed in
layers.push({
    id: 'live-trains-circles',
    type: 'circle',
    source: 'live-trains',
    layout: { visibility: initialState.trains ? 'visible' : 'none' },
    paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 2.5, 5, 4, 8, 5.5, 13, 8],
        'circle-color': ['get', 'color'],
        'circle-opacity': 0.92,
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 2, 0.7, 6, 1.3, 12, 1.8]
    }
});

// --- 3. Initialize MapLibre map ---
const map = new maplibregl.Map({
    container: 'map',
    style: { version: 8, sources: sources, layers: layers },
    center: [initialState.lng, initialState.lat],
    zoom: initialState.zoom,
    minZoom: 1,
    maxZoom: 19
});

map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-left');
map.addControl(new maplibregl.ScaleControl({ maxWidth: 120, unit: 'metric' }), 'bottom-left');

// --- 4. Projection toggle (Flat Mercator <-> 3D Globe) ---
let isGlobe = initialState.globe;
const mapEl = document.getElementById('map');
const projectionBtn = document.getElementById('projection-toggle');

function applyProjection() {
    if (map.isStyleLoaded()) {
        map.setProjection({ type: isGlobe ? 'globe' : 'mercator' });
    }
    mapEl.classList.toggle('globe-mode', isGlobe);
    projectionBtn.classList.toggle('active', isGlobe);
    projectionBtn.innerHTML = isGlobe ? '&#128506; Flat map' : '&#127760; Globe';
}

map.on('style.load', function() {
    applyProjection();
});

projectionBtn.addEventListener('click', function() {
    isGlobe = !isGlobe;
    applyProjection();
    scheduleHashUpdate();
});

// Prevent wheel scroll on UI overlays from zooming the map
['layer-panel', 'legend-stack', 'search-results'].forEach(function(id) {
    const el = document.getElementById(id);
    if (el) {
        el.addEventListener('wheel', function(ev) { ev.stopPropagation(); }, { passive: true });
    }
});

// --- 5. Collapsible Layers & Legends drawers ---
function setupDrawer(drawerId, btnId, label) {
    const drawer = document.getElementById(drawerId);
    const btn = document.getElementById(btnId);
    const isNarrow = window.matchMedia('(max-width: 640px)').matches;

    function setCollapsed(collapsed) {
        drawer.classList.toggle('collapsed', collapsed);
        btn.setAttribute('aria-expanded', String(!collapsed));
        btn.innerHTML = label + (collapsed ? ' &#9656;' : ' &#9662;');
    }

    setCollapsed(isNarrow);
    btn.addEventListener('click', function() {
        setCollapsed(!drawer.classList.contains('collapsed'));
    });
}

setupDrawer('layer-drawer', 'layers-toggle-btn', 'Layers');
setupDrawer('legend-drawer', 'legends-toggle-btn', 'Legends');

// --- 6. Build Legends (exact OpenRailwayMap-CartoCSS colors) ---
const legendStack = document.getElementById('legend-stack');
const legendEls = {};

function addLegend(key, html, isActive) {
    const div = document.createElement('div');
    div.className = 'map-card legend-card' + (isActive ? ' active' : '');
    div.innerHTML = html;
    legendStack.appendChild(div);
    legendEls[key] = div;
    return div;
}

function setLegendActive(key, active) {
    if (legendEls[key]) {
        legendEls[key].classList.toggle('active', Boolean(active));
    }
}

// Density legend
const densityColors = ['#ffffb2', '#fecc5c', '#fd8d3c', '#f03b20', '#bd0026'];
const densityLabels = ['1–10', '10–100', '100–1,000', '1,000–10,000', '10,000+'];
let densityHtml = '<strong>People / km² (2020)<br/>&lt;1 transparent</strong><br/>';
for (let i = 0; i < densityColors.length; i++) {
    densityHtml += '<i style="background:' + densityColors[i] + '"></i> ' + densityLabels[i] + '<br/>';
}
addLegend('density', densityHtml, initialState.densityOn);

// Elevation legend
addLegend(
    'elevation',
    '<strong>Elevation Tinted<br/>Hillshade</strong><br/>' +
        '<i style="background: linear-gradient(to bottom, #8B4513, #228B22, #90EE90, #FFD700, #CD853F);"></i> OpenTopoMap<br/>',
    initialState.base === 'elevation'
);

// Rail speed legend
const railSpeedColors = ['gray', '#0100CB', '#001ECB', '#003DCB', '#005BCB', '#007ACB',
    '#0098CB', '#00B7CB', '#00CBC1', '#00CBA2', '#00CB84', '#00CB66', '#00CB47', '#00CB29', '#00CB0A',
    '#14CB00', '#33CB00', '#51CB00', '#70CB00', '#8ECB00', '#ADCB00', '#CBCB00', '#CBAD00', '#CB8E00',
    '#CB7000', '#CB5100', '#CB3300', '#CB1400', '#CB0007', '#CB0025', '#CB0044', '#CB0062', '#CB0081',
    '#CB009F', '#CB00BD', '#BA00CB'];
const speedLabels = ['No speed info', '≤ 10', '> 10–20', '> 20–30', '> 30–40', '> 40–50', '> 50–60', '> 60–70',
    '> 70–80', '> 80–90', '> 90–100', '> 100–110', '> 110–120', '> 120–130', '> 130–140', '> 140–150',
    '> 150–160', '> 160–170', '> 170–180', '> 180–190', '> 190–200', '> 200–210', '> 210–220', '> 220–230',
    '> 230–240', '> 240–250', '> 250–260', '> 260–270', '> 270–280', '> 280–290', '> 290–300', '> 300–320',
    '> 320–340', '> 340–360', '> 360–380', '> 380'];
let speedHtml = '<strong>Rail max speed (km/h)<br/><span style="font-size:10px">Scroll for all speeds</span></strong><br/>';
for (let i = 0; i < railSpeedColors.length; i++) {
    speedHtml += '<i style="background:' + railSpeedColors[i] + '"></i> ' + speedLabels[i] + '<br/>';
}
addLegend('rail-maxspeed', speedHtml, initialRailId === 'rail-maxspeed');

// Railway standard legend (standard.mss)
addLegend(
    'rail-standard',
    '<strong>Railway Standard</strong><br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #ff0c00;"></i> High-speed line<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #ff8100;"></i> Main line<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #c4b600;"></i> Branch line<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #c0da00;"></i> Narrow gauge<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #87491d;"></i> Industrial / spur<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #000000;"></i> Siding / yard / untagged<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #0300c3;"></i> Subway<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #00bd14;"></i> Light rail<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #d877b8;"></i> Tram<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #70584d;"></i> Disused / abandoned<br/>',
    initialRailId === 'rail-standard'
);

// Railway electrification legend (electrification.mss)
addLegend(
    'rail-electrified',
    '<strong>Electrification</strong><br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #000000;"></i> Not electrified<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #70584D;"></i> De-electrified<br/>' +
        '<i class="line-swatch" style="border-top: 3px dashed #555555;"></i> Under construction / proposed<br/>' +
        '<strong style="font-size:12px; margin-top: 6px; display:block;">Voltage (DC)</strong>' +
        '<i style="background: #FF79B8;"></i> &lt;750V DC<br/>' +
        '<i style="background: #F930FF;"></i> 750V DC<br/>' +
        '<i style="background: #D033FF;"></i> &gt;750V–&lt;1kV DC<br/>' +
        '<i style="background: #5C1CCB;"></i> 1kV DC<br/>' +
        '<i style="background: #007ACB;"></i> &gt;1kV–&lt;1.5kV DC<br/>' +
        '<i style="background: #0098CB;"></i> 1.5kV DC<br/>' +
        '<i style="background: #00B7CB;"></i> &gt;1.5kV–&lt;3kV DC<br/>' +
        '<i style="background: #0000FF;"></i> 3kV DC<br/>' +
        '<strong style="font-size:12px; margin-top: 6px; display:block;">Voltage (AC ~)</strong>' +
        '<i style="background: #97FF2F;"></i> &lt;15kV~<br/>' +
        '<i style="background: #CCCC00;"></i> 12kV 25Hz~<br/>' +
        '<i style="background: #999900;"></i> 12.5kV 60Hz~<br/>' +
        '<i style="background: #00FF00;"></i> 15kV 16⅔Hz~<br/>' +
        '<i style="background: #00CB66;"></i> 15kV 16.7Hz~<br/>' +
        '<i style="background: #F1F100;"></i> 15–&lt;25kV~<br/>' +
        '<i style="background: #FFCC66;"></i> 20kV 50Hz~<br/>' +
        '<i style="background: #FF9966;"></i> 20kV 60Hz~<br/>' +
        '<i style="background: #FF9F19;"></i> ≥25kV~<br/>' +
        '<i style="background: #FF0000;"></i> 25kV 50Hz~<br/>' +
        '<i style="background: #C00000;"></i> 25kV 60Hz~<br/>',
    initialRailId === 'rail-electrified'
);

// Railway gauge legend (gauge.mss)
addLegend(
    'rail-gauge',
    '<strong>Track Gauge</strong><br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #C0C0C0;"></i> Unknown<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #000000;"></i> Standard (1435mm)<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #C00000;"></i> Russian broad (1520mm)<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #FF0000;"></i> Finnish broad (1524mm)<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #FFA000;"></i> Irish broad (1600mm)<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #FFC000;"></i> Iberian broad (1668mm)<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #FFE000;"></i> Indian broad (1676mm)<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #0000E0;"></i> Cape narrow (1067mm)<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #6000FF;"></i> Metre narrow (1000mm)<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #A000FF;"></i> Narrow (914mm / 3ft)<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #FFA0FF;"></i> Narrow (750–762mm)<br/>',
    initialRailId === 'rail-gauge'
);

// Railway signaling legend (train_protection.mss)
addLegend(
    'rail-signals',
    '<strong>Signaling &amp; Train Protection</strong><br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #0000FF;"></i> ETCS<br/>' +
        '<i class="line-swatch" style="border-top: 3px dashed #87CEFA;"></i> ETCS (under construction)<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #FF0000;"></i> LZB<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #cc0033;"></i> PTC (US)<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #ffb900;"></i> PZB / Indusi<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #ff8c00;"></i> ATB (NL)<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #6600cc;"></i> ATC<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #dd11ff;"></i> SCMT (IT)<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #ff9092;"></i> ASFA (ES)<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #66cc33;"></i> KVB (FR)<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #009966;"></i> TVM (FR)<br/>' +
        '<i class="line-swatch" style="border-top: 3px solid #000000;"></i> No train protection<br/>' +
        '<span style="font-size:10px; color:#475569; display:block; margin-top:4px;">' +
        'Zoom in for country-specific signal icons &amp; balises.' +
        '</span>',
    initialRailId === 'rail-signals'
);

// Unified Live trains legend
addLegend(
    'live-trains',
    '<strong>Live Trains</strong><br/>' +
        '<i class="dot-swatch" style="background: #1d4ed8;"></i> Amtrak (US)<br/>' +
        '<i class="dot-swatch" style="background: #d97706;"></i> VIA Rail (CA)<br/>' +
        '<i class="dot-swatch" style="background: #16a34a;"></i> Brightline (US)<br/>' +
        '<i class="dot-swatch" style="background: #ea580c;"></i> US Commuter (MBTA / SEPTA)*<br/>' +
        '<i class="dot-swatch" style="background: #7c3aed;"></i> Finland (Digitraffic)<br/>' +
        '<i class="dot-swatch" style="background: #dc2626;"></i> Central EU Intercity<br/>' +
        '<i class="dot-swatch" style="background: #0d9488;"></i> Central EU Regional<br/>' +
        '<i class="dot-swatch" style="background: #e11d48;"></i> Spain (Renfe)*<br/>' +
        '<i class="dot-swatch" style="background: #15803d;"></i> Ireland (Irish Rail)*<br/>' +
        '<i class="dot-swatch" style="background: #0284c7;"></i> Norway (Entur)*<br/>' +
        '<i class="dot-swatch" style="background: #eab308;"></i> Netherlands (NS)**<br/>' +
        '<i class="dot-swatch" style="background: #0369a1;"></i> Sweden (Trafikverket)**<br/>' +
        '<i class="dot-swatch" style="background: #db2777;"></i> Japan (ODPT)**<br/>' +
        '<div style="margin-top:4px; color:#64748b; font-size:10px;">*Via server.py / Worker · **Optional free API key</div>' +
        '<div id="live-trains-status" style="margin-top:4px; color:#475569; font-size:11px;">Not loaded</div>' +
        '<button type="button" id="live-trains-refresh" class="train-refresh-btn">Refresh now</button>',
    initialState.trains
);

// --- 7. Warning banner ---
const activeErrors = new Set();
const errorBanner = document.getElementById('tile-error-banner');
const errorContent = document.getElementById('tile-error-content');
document.getElementById('tile-error-close').addEventListener('click', function() {
    activeErrors.clear();
    updateErrorBanner();
});

function updateErrorBanner() {
    if (activeErrors.size === 0) {
        errorBanner.classList.remove('visible');
        errorContent.innerHTML = '';
        return;
    }
    errorContent.innerHTML = '<strong>Service warning:</strong><br/>' +
        Array.from(activeErrors).join('<br/>');
    errorBanner.classList.add('visible');
}

function setLayerVisibility(layerId, visible) {
    if (map.getLayer(layerId)) {
        map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none');
    }
}

// --- 8. Layer controls & opacity slider ---
const baseRadios = Array.from(document.querySelectorAll('input[name="basemap"]'));
baseRadios.forEach(function(radio) {
    radio.checked = radio.value === initialState.base;
    radio.addEventListener('change', function() {
        const selected = radio.value;
        setLayerVisibility('terrain', selected === 'terrain');
        setLayerVisibility('elevation', selected === 'elevation');
        setLegendActive('elevation', selected === 'elevation');
        scheduleHashUpdate();
    });
});

const densityCheckbox = document.getElementById('toggle-density');
const densityOpacitySlider = document.getElementById('density-opacity');
const densityOpacityVal = document.getElementById('density-opacity-val');
const densityOpacityRow = document.getElementById('density-opacity-row');

densityCheckbox.checked = initialState.densityOn;
densityOpacitySlider.value = String(initialState.densityOpacity);
densityOpacityVal.textContent = initialState.densityOpacity + '%';
densityOpacityRow.classList.toggle('disabled', !initialState.densityOn);

densityCheckbox.addEventListener('change', function() {
    setLayerVisibility('density', densityCheckbox.checked);
    setLegendActive('density', densityCheckbox.checked);
    densityOpacityRow.classList.toggle('disabled', !densityCheckbox.checked);
    if (!densityCheckbox.checked) {
        activeErrors.delete('WorldPop population density service failed to load some tiles.');
        updateErrorBanner();
    }
    scheduleHashUpdate();
});

densityOpacitySlider.addEventListener('input', function() {
    const pct = Number(densityOpacitySlider.value);
    densityOpacityVal.textContent = pct + '%';
    if (map.getLayer('density')) {
        map.setPaintProperty('density', 'raster-opacity', pct / 100);
    }
    scheduleHashUpdate();
});

const railCheckboxes = Array.from(document.querySelectorAll('.rail-toggle'));
railCheckboxes.forEach(function(cb) {
    cb.checked = cb.dataset.layer === initialRailId;
    cb.addEventListener('change', function() {
        const targetId = cb.dataset.layer;
        if (cb.checked) {
            railCheckboxes.forEach(function(other) {
                const otherId = other.dataset.layer;
                if (otherId !== targetId && other.checked) {
                    other.checked = false;
                    setLayerVisibility(otherId, false);
                    setLegendActive(otherId, false);
                    activeErrors.delete('OpenRailwayMap (' + RAIL_LAYERS[otherId].label + ') failed to load some tiles.');
                }
            });
            setLayerVisibility(targetId, true);
            setLegendActive(targetId, true);
        } else {
            setLayerVisibility(targetId, false);
            setLegendActive(targetId, false);
            activeErrors.delete('OpenRailwayMap (' + RAIL_LAYERS[targetId].label + ') failed to load some tiles.');
        }
        updateErrorBanner();
        scheduleHashUpdate();
    });
});

map.on('error', function(e) {
    const sourceId = e && e.sourceId;
    if (!sourceId) return;
    if (sourceId === 'density' && densityCheckbox.checked) {
        activeErrors.add('WorldPop population density service failed to load some tiles.');
        updateErrorBanner();
    } else if (RAIL_LAYERS[sourceId]) {
        const cb = document.querySelector('.rail-toggle[data-layer="' + sourceId + '"]');
        if (cb && cb.checked) {
            activeErrors.add('OpenRailwayMap (' + RAIL_LAYERS[sourceId].label + ') failed to load some tiles.');
            updateErrorBanner();
        }
    }
});

// --- 9. Quick-jump presets & Nominatim place search ---
const REGION_PRESETS = {
    us: { center: [-98, 39], zoom: 3.8 },
    eu: { center: [10, 49.5], zoom: 4.5 },
    jp: { center: [138.2, 36.2], zoom: 5.5 },
    world: { center: [10, 20], zoom: 1.6 }
};

document.querySelectorAll('.jump-btn').forEach(function(btn) {
    btn.addEventListener('click', function() {
        const preset = REGION_PRESETS[btn.dataset.jump];
        if (!preset) return;
        map.flyTo({ center: preset.center, zoom: preset.zoom, duration: 1100 });
    });
});

const searchInput = document.getElementById('place-search');
const searchResultsEl = document.getElementById('search-results');
let searchTimer = null;
let searchAbort = null;

function hideSearchResults() {
    searchResultsEl.classList.remove('visible');
    searchResultsEl.innerHTML = '';
}

async function runPlaceSearch(query) {
    if (searchAbort) searchAbort.abort();
    searchAbort = new AbortController();
    try {
        const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=5&q=' + encodeURIComponent(query);
        const res = await fetch(url, { signal: searchAbort.signal });
        if (!res.ok) return;
        const places = await res.json();
        if (!Array.isArray(places) || places.length === 0) {
            hideSearchResults();
            return;
        }
        searchResultsEl.innerHTML = '';
        places.forEach(function(place) {
            const lat = Number(place.lat);
            const lon = Number(place.lon);
            if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'search-result-item';
            btn.textContent = place.display_name;
            btn.addEventListener('click', function() {
                hideSearchResults();
                searchInput.value = place.display_name.split(',')[0];
                const bb = Array.isArray(place.boundingbox) ? place.boundingbox.map(Number) : null;
                if (bb && bb.length === 4 && bb.every(Number.isFinite)) {
                    map.fitBounds([[bb[2], bb[0]], [bb[3], bb[1]]], { padding: 60, maxZoom: 13, duration: 1100 });
                } else {
                    map.flyTo({ center: [lon, lat], zoom: 11, duration: 1100 });
                }
            });
            searchResultsEl.appendChild(btn);
        });
        searchResultsEl.classList.add('visible');
    } catch (err) {
        if (err && err.name !== 'AbortError') hideSearchResults();
    }
}

searchInput.addEventListener('input', function() {
    const q = searchInput.value.trim();
    if (searchTimer) clearTimeout(searchTimer);
    if (q.length < 2) {
        hideSearchResults();
        return;
    }
    searchTimer = setTimeout(function() { runPlaceSearch(q); }, 350);
});

searchInput.addEventListener('keydown', function(ev) {
    if (ev.key === 'Escape') {
        hideSearchResults();
        searchInput.blur();
    } else if (ev.key === 'Enter') {
        ev.preventDefault();
        const first = searchResultsEl.querySelector('.search-result-item');
        if (first) {
            first.click();
        } else if (searchInput.value.trim().length >= 2) {
            runPlaceSearch(searchInput.value.trim());
        }
    }
});

document.addEventListener('click', function(ev) {
    if (!ev.target.closest('.search-wrap')) hideSearchResults();
});

// --- 10. Shareable URL hash synchronization ---
let hashTimer = null;
function updateUrlHash() {
    const center = map.getCenter();
    const params = new URLSearchParams();
    params.set('z', map.getZoom().toFixed(2));
    params.set('lat', center.lat.toFixed(4));
    params.set('lng', center.lng.toFixed(4));
    if (isGlobe) params.set('globe', '1');
    const selectedBase = (baseRadios.find(function(r) { return r.checked; }) || {}).value || 'terrain';
    if (selectedBase !== 'terrain') params.set('base', selectedBase);
    if (!densityCheckbox.checked) {
        params.set('density', '0');
    } else if (Number(densityOpacitySlider.value) !== 65) {
        params.set('density', String(densityOpacitySlider.value));
    }
    const activeRail = railCheckboxes.find(function(cb) { return cb.checked; });
    if (activeRail) params.set('rail', RAIL_LAYERS[activeRail.dataset.layer].slug);
    if (liveTrainsCheckbox.checked) params.set('trains', '1');
    history.replaceState(null, '', '#' + params.toString());
}

function scheduleHashUpdate() {
    if (hashTimer) clearTimeout(hashTimer);
    hashTimer = setTimeout(updateUrlHash, 250);
}

// --- 11. Unified Live Trains (NA + FI + Central EU + Proxy ES/IE/NO/US_CR + optional NL/SE/JP) ---
const LIVE_TRAINS_URL = 'https://api-v3.amtraker.com/v3/trains';
const FINLAND_TRAINS_URL = 'https://rata.digitraffic.fi/api/v1/train-locations/latest';
const DB_RADAR_BASE_URL = 'https://v6.db.transport.rest/radar';
const PROXY_EU_TRAINS_URL = '';
const LIVE_TRAINS_ERROR = 'Some live train feeds failed to load.';
const LIVE_TRAINS_REFRESH_MS = 60000;
const EU_RAIL_PRODUCTS = new Set(['nationalExpress', 'national', 'regionalExp', 'regional', 'suburban']);
const PROXY_COUNTRY_COLORS = {
    ES: '#e11d48',
    IE: '#15803d',
    NO: '#0284c7',
    US_CR: '#ea580c',
    NL: '#eab308',
    SE: '#0369a1',
    JP: '#db2777'
};

const liveTrainsCheckbox = document.getElementById('toggle-live-trains');
liveTrainsCheckbox.checked = initialState.trains;

const featuresByFeed = { na: [], fi: [], db: [], proxy: [] };
const liveCounts = { NA: null, FI: null, EU: null, US_CR: null, ES: null, IE: null, NO: null, NL: null, SE: null, JP: null };
let liveTrainsTimer = null;
let liveTrainsAbort = null;
let dbRadarAbort = null;
let euMoveDebounce = null;

function escapeHtml(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function getProviderStyle(provider) {
    const name = String(provider || '').toLowerCase();
    if (name.includes('via')) return { color: '#d97706', label: 'VIA Rail' };
    if (name.includes('brightline')) return { color: '#16a34a', label: 'Brightline' };
    if (name.includes('amtrak')) return { color: '#1d4ed8', label: 'Amtrak' };
    return { color: '#6b7280', label: provider || 'Unknown' };
}

function resolveProxyEuUrl() {
    const urlParam = new URLSearchParams(window.location.search).get('proxy');
    if (urlParam) return urlParam;
    if (PROXY_EU_TRAINS_URL) return PROXY_EU_TRAINS_URL;
    const host = window.location.hostname;
    // Automatically use same-origin /api/eu-trains locally (server.py) and on Netlify;
    // skip on GitHub Pages unless PROXY_EU_TRAINS_URL or ?proxy=... is configured.
    if (host && !host.endsWith('.github.io')) {
        return '/api/eu-trains';
    }
    return '';
}

function getCentralEuRadarBbox() {
    const b = map.getBounds();
    const north = Math.min(60.0, Math.max(43.0, b.getNorth()));
    const south = Math.max(42.0, Math.min(59.0, b.getSouth()));
    const east = Math.min(24.0, Math.max(2.0, b.getEast()));
    const west = Math.max(1.0, Math.min(23.0, b.getWest()));
    if (north <= south + 0.05 || east <= west + 0.05) {
        return { north: 55.0, south: 46.0, west: 5.5, east: 17.0 };
    }
    return {
        north: Number(north.toFixed(4)),
        south: Number(south.toFixed(4)),
        west: Number(west.toFixed(4)),
        east: Number(east.toFixed(4))
    };
}

function viewportOverlapsEurope() {
    const b = map.getBounds();
    return b.getNorth() > 35 && b.getSouth() < 70 && b.getEast() > -12 && b.getWest() < 32;
}

function syncLiveTrainsSource() {
    const src = map.getSource('live-trains');
    if (!src) return;
    src.setData({
        type: 'FeatureCollection',
        features: featuresByFeed.na
            .concat(featuresByFeed.fi)
            .concat(featuresByFeed.db)
            .concat(featuresByFeed.proxy)
    });
}

function renderLiveTrainsStatus() {
    const el = document.getElementById('live-trains-status');
    if (!el) return;
    const parts = [];
    ['NA', 'FI', 'EU'].forEach(function(k) {
        if (liveCounts[k] !== null) parts.push(k + ': ' + liveCounts[k]);
    });
    if (resolveProxyEuUrl()) {
        ['US_CR', 'ES', 'IE', 'NO', 'NL', 'SE', 'JP'].forEach(function(k) {
            if (liveCounts[k] !== null) {
                const label = k === 'US_CR' ? 'CR' : k;
                parts.push(label + ': ' + liveCounts[k]);
            }
        });
    }
    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    el.textContent = (parts.length ? parts.join(' · ') : 'No feeds loaded') + ' · ' + now;
}

function setLiveTrainsStatus(text) {
    const el = document.getElementById('live-trains-status');
    if (el) el.textContent = text;
}

function makeTrainFeature(lon, lat, color, popupHtml) {
    return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lon, lat] },
        properties: { color: color, popupHtml: popupHtml }
    };
}

async function fetchNaTrains(signal) {
    const res = await fetch(LIVE_TRAINS_URL, { signal: signal });
    if (!res.ok) throw new Error('NA HTTP ' + res.status);
    const data = await res.json();
    const trains = [];
    if (Array.isArray(data)) {
        trains.push(...data);
    } else if (data && typeof data === 'object') {
        Object.values(data).forEach(function(group) {
            if (Array.isArray(group)) trains.push(...group);
        });
    }

    const feats = [];
    trains.forEach(function(train) {
        const lat = Number(train.lat);
        const lon = Number(train.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

        const style = getProviderStyle(train.provider);
        const speedMph = Number(train.velocity);
        const speedText = Number.isFinite(speedMph)
            ? Math.round(speedMph) + ' mph (' + Math.round(speedMph * 1.60934) + ' km/h)'
            : 'N/A';
        const routeTitle = (train.routeName ? train.routeName + ' ' : '') +
            (train.trainNum ? '#' + train.trainNum : '');
        const odText = (train.origName && train.destName)
            ? escapeHtml(train.origName) + ' &rarr; ' + escapeHtml(train.destName)
            : '';
        const statusText = train.trainTimely || train.trainState || '';

        const popupLines = [
            '<strong>' + escapeHtml(routeTitle.trim() || 'Train') + '</strong>',
            'Operator: ' + escapeHtml(style.label)
        ];
        if (odText) popupLines.push('Route: ' + odText);
        popupLines.push('Speed: ' + escapeHtml(speedText));
        if (train.heading) popupLines.push('Heading: ' + escapeHtml(train.heading));
        if (statusText) popupLines.push('Status: ' + escapeHtml(statusText));
        if (train.lastValTS) popupLines.push('Updated: ' + escapeHtml(train.lastValTS));

        feats.push(makeTrainFeature(lon, lat, style.color, popupLines.join('<br/>')));
    });
    featuresByFeed.na = feats;
    liveCounts.NA = feats.length;
}

async function fetchFinlandTrains(signal) {
    const res = await fetch(FINLAND_TRAINS_URL, { signal: signal });
    if (!res.ok) throw new Error('FI HTTP ' + res.status);
    const data = await res.json();

    const feats = [];
    if (Array.isArray(data)) {
        data.forEach(function(train) {
            const coords = train && train.location && train.location.coordinates;
            if (!Array.isArray(coords) || coords.length < 2) return;
            const lon = Number(coords[0]);
            const lat = Number(coords[1]);
            if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

            const speedKmh = Number(train.speed);
            const speedText = Number.isFinite(speedKmh)
                ? Math.round(speedKmh) + ' km/h (' + Math.round(speedKmh * 0.621371) + ' mph)'
                : 'N/A';

            const popupLines = [
                '<strong>Train #' + escapeHtml(train.trainNumber) + '</strong>',
                'Source: Finland (Fintraffic / Digitraffic)',
                'Speed: ' + escapeHtml(speedText)
            ];
            if (train.departureDate) popupLines.push('Departure date: ' + escapeHtml(train.departureDate));
            if (train.timestamp) popupLines.push('Updated: ' + escapeHtml(train.timestamp));

            feats.push(makeTrainFeature(lon, lat, '#7c3aed', popupLines.join('<br/>')));
        });
    }
    featuresByFeed.fi = feats;
    liveCounts.FI = feats.length;
}

async function fetchCentralEuTrains(signal) {
    const bbox = getCentralEuRadarBbox();
    const radarParams = new URLSearchParams({
        north: String(bbox.north),
        west: String(bbox.west),
        south: String(bbox.south),
        east: String(bbox.east),
        results: '256',
        duration: '30',
        frames: '0',
        polylines: 'false'
    });
    const res = await fetch(DB_RADAR_BASE_URL + '?' + radarParams.toString(), { signal: signal });
    if (!res.ok) throw new Error('EU HTTP ' + res.status);
    const data = await res.json();
    const movements = Array.isArray(data && data.movements)
        ? data.movements
        : (Array.isArray(data) ? data : []);

    const feats = [];
    movements.forEach(function(m) {
        const product = m && m.line && m.line.product;
        if (product && !EU_RAIL_PRODUCTS.has(product)) return;

        const loc = (m && m.location && m.location.location) ? m.location.location : (m && m.location);
        const lat = Number(loc && loc.latitude);
        const lon = Number(loc && loc.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

        const isLongDistance = product === 'nationalExpress' || product === 'national';
        const lineName = (m.line && m.line.name) ? m.line.name : 'Train';
        const popupLines = [
            '<strong>' + escapeHtml(lineName) + '</strong>',
            'Source: Central Europe (DB HAFAS)'
        ];
        if (m.direction) popupLines.push('Direction: ' + escapeHtml(m.direction));
        if (product) popupLines.push('Category: ' + escapeHtml(product));

        feats.push(makeTrainFeature(lon, lat, isLongDistance ? '#dc2626' : '#0d9488', popupLines.join('<br/>')));
    });
    featuresByFeed.db = feats;
    liveCounts.EU = feats.length;
}

async function fetchProxyEuTrains(signal) {
    const endpoint = resolveProxyEuUrl();
    if (!endpoint) return;
    const res = await fetch(endpoint, { signal: signal });
    if (!res.ok) throw new Error('Proxy HTTP ' + res.status);
    const data = await res.json();
    const trains = Array.isArray(data && data.trains) ? data.trains : [];

    const feats = [];
    trains.forEach(function(train) {
        const lat = Number(train.lat);
        const lon = Number(train.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

        const color = PROXY_COUNTRY_COLORS[train.country] || '#6b7280';
        const popupLines = [
            '<strong>' + escapeHtml(train.name || train.id || 'Train') + '</strong>',
            'Operator: ' + escapeHtml(train.operator || train.country || 'Unknown')
        ];
        if (train.direction) popupLines.push('Direction: ' + escapeHtml(train.direction));
        if (Number.isFinite(Number(train.speedKmh)) && train.speedKmh !== null) {
            const kmh = Math.round(Number(train.speedKmh));
            popupLines.push('Speed: ' + kmh + ' km/h (' + Math.round(kmh * 0.621371) + ' mph)');
        }
        if (train.status) popupLines.push('Status: ' + escapeHtml(train.status));
        if (train.updatedAt) popupLines.push('Updated: ' + escapeHtml(train.updatedAt));

        feats.push(makeTrainFeature(lon, lat, color, popupLines.join('<br/>')));
    });
    featuresByFeed.proxy = feats;

    const counts = (data && data.counts) || {};
    ['US_CR', 'ES', 'IE', 'NO', 'NL', 'SE', 'JP'].forEach(function(code) {
        if (Object.prototype.hasOwnProperty.call(counts, code)) {
            liveCounts[code] = counts[code] != null ? counts[code] : 'err';
        } else {
            liveCounts[code] = null;
        }
    });
    if (Array.isArray(data && data.errors) && data.errors.length > 0) {
        throw new Error(data.errors.join('; '));
    }
}

async function fetchAllLiveTrains() {
    if (!liveTrainsCheckbox.checked) return;
    if (liveTrainsAbort) liveTrainsAbort.abort();
    liveTrainsAbort = new AbortController();
    const signal = liveTrainsAbort.signal;
    setLiveTrainsStatus('Updating...');

    const tasks = [
        fetchNaTrains(signal).catch(function(e) { liveCounts.NA = 'err'; throw e; }),
        fetchFinlandTrains(signal).catch(function(e) { liveCounts.FI = 'err'; throw e; }),
        fetchCentralEuTrains(signal).catch(function(e) { liveCounts.EU = 'err'; throw e; })
    ];
    if (resolveProxyEuUrl()) {
        tasks.push(fetchProxyEuTrains(signal).catch(function(e) {
            if (liveCounts.ES === null) liveCounts.ES = 'err';
            if (liveCounts.IE === null) liveCounts.IE = 'err';
            if (liveCounts.NO === null) liveCounts.NO = 'err';
            throw e;
        }));
    }

    const results = await Promise.allSettled(tasks);
    if (signal.aborted || !liveTrainsCheckbox.checked) return;

    syncLiveTrainsSource();
    renderLiveTrainsStatus();

    const hadFailure = results.some(function(r) {
        return r.status === 'rejected' && !(r.reason && r.reason.name === 'AbortError');
    });
    if (hadFailure) {
        activeErrors.add(LIVE_TRAINS_ERROR);
    } else {
        activeErrors.delete(LIVE_TRAINS_ERROR);
    }
    updateErrorBanner();
}

function startLiveTrainsPolling() {
    stopLiveTrainsPolling();
    setLayerVisibility('live-trains-circles', true);
    setLegendActive('live-trains', true);
    fetchAllLiveTrains();
    liveTrainsTimer = setInterval(function() {
        if (!document.hidden && liveTrainsCheckbox.checked) {
            fetchAllLiveTrains();
        }
    }, LIVE_TRAINS_REFRESH_MS);
}

function stopLiveTrainsPolling() {
    if (liveTrainsTimer) {
        clearInterval(liveTrainsTimer);
        liveTrainsTimer = null;
    }
    if (euMoveDebounce) {
        clearTimeout(euMoveDebounce);
        euMoveDebounce = null;
    }
    if (liveTrainsAbort) {
        liveTrainsAbort.abort();
        liveTrainsAbort = null;
    }
    if (dbRadarAbort) {
        dbRadarAbort.abort();
        dbRadarAbort = null;
    }
    featuresByFeed.na = [];
    featuresByFeed.fi = [];
    featuresByFeed.db = [];
    featuresByFeed.proxy = [];
    syncLiveTrainsSource();
    setLayerVisibility('live-trains-circles', false);
    setLegendActive('live-trains', false);
    Object.keys(liveCounts).forEach(function(k) { liveCounts[k] = null; });
    activeErrors.delete(LIVE_TRAINS_ERROR);
    updateErrorBanner();
}

liveTrainsCheckbox.addEventListener('change', function() {
    if (liveTrainsCheckbox.checked) {
        startLiveTrainsPolling();
    } else {
        stopLiveTrainsPolling();
    }
    scheduleHashUpdate();
});

document.getElementById('live-trains-refresh').addEventListener('click', function() {
    fetchAllLiveTrains();
});

map.on('load', function() {
    if (initialState.trains) {
        startLiveTrainsPolling();
    }
});

map.on('moveend', function() {
    scheduleHashUpdate();
    if (!liveTrainsCheckbox.checked || !viewportOverlapsEurope()) return;
    if (euMoveDebounce) clearTimeout(euMoveDebounce);
    euMoveDebounce = setTimeout(function() {
        if (!liveTrainsCheckbox.checked) return;
        if (dbRadarAbort) dbRadarAbort.abort();
        dbRadarAbort = new AbortController();
        fetchCentralEuTrains(dbRadarAbort.signal)
            .then(function() {
                syncLiveTrainsSource();
                renderLiveTrainsStatus();
            })
            .catch(function() {});
    }, 1500);
});

// Train click popups & hover cursor
map.on('click', 'live-trains-circles', function(e) {
    const feature = e.features && e.features[0];
    if (!feature) return;
    new maplibregl.Popup({ offset: 8 })
        .setLngLat(feature.geometry.coordinates.slice())
        .setHTML(feature.properties.popupHtml)
        .addTo(map);
});

map.on('mouseenter', 'live-trains-circles', function() {
    map.getCanvas().style.cursor = 'pointer';
});
map.on('mouseleave', 'live-trains-circles', function() {
    map.getCanvas().style.cursor = '';
});
