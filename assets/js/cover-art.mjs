export const width = 960;
export const height = 540;

export const palettes = {
    "Sea glass": ["#15383b", "#5a998a", "#eee7c8"],
    "Mulberry": ["#42202c", "#a95465", "#f7e4d2"],
    "Heather": ["#322149", "#8264a7", "#f0e2f6"],
    "Ochre": ["#442c16", "#ae7541", "#f8e8c8"],
    "Slate blue": ["#242e50", "#627da8", "#e6edf7"],
    "Moss": ["#303b20", "#7b9350", "#f1edcf"],
};

export const effectGroups = {
    "Print": {
        bayer: "Bayer dither",
        floyd: "Floyd–Steinberg dither",
        atkinson: "Atkinson dither",
        halftone: "Dot halftone",
        lines: "Line screen",
        crosshatch: "Crosshatch",
        stipple: "Stipple",
        offset: "Ink registration offset",
    },
    "Tone and texture": {
        posterize: "Posterized",
        duotone: "Duotone",
        cutout: "Silhouette cutout",
        solarized: "Solarization",
        paper: "Paper grain",
        photocopy: "Photocopy",
    },
    "Drawing": {
        contours: "Contour lines",
        edges: "Edge drawing",
    },
    "Geometry and distortion": {
        mosaic: "Square mosaic",
        hex: "Hexagonal mosaic",
        triangles: "Triangular mosaic",
        voronoi: "Voronoi mosaic",
        slit: "Slit scan",
        jitter: "Scanline jitter",
        wave: "Wave displacement",
        lens: "Glass lens",
        twist: "Radial twist",
        kaleidoscope: "Kaleidoscope",
    },
};

export const effects = Object.assign({}, ...Object.values(effectGroups));

const bayer = [
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5],
];

function randomFrom(seed) {
    let state = seed || 1;
    return () => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return (state >>> 0) / 4294967296;
    };
}

export function previewSeed(seed, variant = 1) {
    return (seed ^ Math.imul(variant, 0x9e3779b9)) >>> 0;
}

export function abstractSource(seed) {
    const random = randomFrom(seed);
    const pixels = new Uint8ClampedArray(width * height * 4);
    const direction = random() * Math.PI;
    const cos = Math.cos(direction);
    const sin = Math.sin(direction);
    const phase = random() * Math.PI * 2;
    const frequency = 4 + random() * 11;
    const frequencyAcross = 2 + random() * 6;
    const focusX = random() * 0.8 - 0.4;
    const focusY = random() * 0.8 - 0.4;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const u = (x - width / 2) / height - focusX;
            const v = (y - height / 2) / height - focusY;
            const along = u * cos + v * sin;
            const across = v * cos - u * sin;
            const wave = Math.cos(frequency * along + Math.sin(frequencyAcross * across + phase) * 2);
            const ring = Math.cos(frequency * Math.hypot(u, v) * 1.3 + phase);
            const shade = 128 + 70 * wave + 50 * ring;
            const offset = (y * width + x) * 4;
            pixels.fill(shade, offset, offset + 3);
            pixels[offset + 3] = 255;
        }
    }
    return pixels;
}

const diffusion = {
    floyd: [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]],
    atkinson: [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]],
};

function diffuse(tones, kernel) {
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const index = y * width + x;
            const tone = Math.max(0, Math.min(1, tones[index]));
            const quantized = Math.round(tone * 2) / 2;
            const error = tone - quantized;
            tones[index] = quantized;
            for (const [dx, dy, weight] of kernel) {
                const column = x + dx;
                const row = y + dy;
                if (column >= 0 && column < width && row < height) {
                    tones[row * width + column] += error * weight;
                }
            }
        }
    }
}

function sourceTones(source) {
    const tones = new Float64Array(width * height);
    for (let index = 0; index < tones.length; index++) {
        const offset = index * 4;
        const alpha = source[offset + 3] / 255;
        const luma = (0.2126 * source[offset] + 0.7152 * source[offset + 1] + 0.0722 * source[offset + 2]) / 255;
        tones[index] = (luma * alpha + (1 - alpha) - 0.5) * 1.2 + 0.5;
    }
    return tones;
}

function voronoiSampler(read, cell, seed) {
    const random = randomFrom(seed);
    const columns = Math.ceil(width / cell);
    const rows = Math.ceil(height / cell);
    const points = Array.from({ length: rows * columns }, (_, index) => {
        const x = (index % columns + 0.3 + 0.4 * random()) * cell;
        const y = (Math.floor(index / columns) + 0.3 + 0.4 * random()) * cell;
        return { x, y, tone: read(x, y) };
    });
    return (x, y) => {
        const column = Math.floor(x / cell);
        const row = Math.floor(y / cell);
        let tone = 0;
        let nearest = Infinity;
        for (let j = Math.max(0, row - 1); j <= Math.min(rows - 1, row + 1); j++) {
            for (let i = Math.max(0, column - 1); i <= Math.min(columns - 1, column + 1); i++) {
                const point = points[j * columns + i];
                const distance = (x - point.x) ** 2 + (y - point.y) ** 2;
                if (distance < nearest) {
                    nearest = distance;
                    tone = point.tone;
                }
            }
        }
        return tone;
    };
}

function sampleTone(tones, effect, angle, spacing, seed) {
    const read = (x, y) => tones[
        Math.max(0, Math.min(height - 1, Math.round(y))) * width
        + Math.max(0, Math.min(width - 1, Math.round(x)))
    ];
    const cell = Math.round(2.5 * spacing);
    const rowHeight = cell * Math.sqrt(3) / 2;
    const stroke = Math.max(2, Math.floor(spacing / 2));
    const band = Math.round(spacing * 9);

    if (effect === "voronoi") return voronoiSampler(read, cell * 1.45, seed);
    if (effect === "jitter") {
        const random = randomFrom(seed);
        const offsets = Array.from({ length: Math.ceil(height / stroke) }, () =>
            random() < 0.38 ? (random() - 0.5) * band * 2 : 0
        );
        return (x, y) => read(x + offsets[Math.floor(y / stroke)], y);
    }

    const cx = width * (0.34 + angle * 0.25);
    const cy = height / 2;
    const radius = height * (0.39 + angle * 0.16);
    const wedge = Math.PI / Math.round(spacing);

    return {
        cutout: (_x, _y, tone) => tone < 0.47 ? 0 : 1,
        solarized: (_x, _y, tone) => 1 - Math.abs(tone - 0.62) * 1.65,
        contours: (x, y, tone) => {
            const level = Math.floor(tone * 7);
            return level !== Math.floor(read(x + 2, y) * 7) ||
                level !== Math.floor(read(x, y + 2) * 7) ? 0.08 : 0.46 + 0.54 * tone;
        },
        edges: (x, y) => 1 - 3.4 * (
            Math.abs(read(x + 2, y) - read(x - 2, y))
            + Math.abs(read(x, y + 2) - read(x, y - 2))
        ),
        mosaic: (x, y) => read(Math.floor(x / cell) * cell + cell / 2, Math.floor(y / cell) * cell + cell / 2),
        triangles: (x, y) => {
            const u = x % cell;
            const v = y % cell;
            const centroid = u + v < cell ? cell / 3 : 2 * cell / 3;
            return read(x - u + centroid, y - v + centroid);
        },
        hex: (x, y) => {
            const row = Math.round(y / rowHeight);
            const other = row + (y < row * rowHeight ? -1 : 1);
            const shift = row % 2 * cell / 2;
            const otherShift = other % 2 * cell / 2;
            const cx = Math.round((x - shift) / cell) * cell + shift;
            const otherX = Math.round((x - otherShift) / cell) * cell + otherShift;
            const cy = row * rowHeight;
            const otherY = other * rowHeight;
            return (x - cx) ** 2 + (y - cy) ** 2 < (x - otherX) ** 2 + (y - otherY) ** 2
                ? read(cx, cy) : read(otherX, otherY);
        },
        slit: (x, y, tone) => x % band < band * 0.32
            ? read(Math.floor(x / band) * band + band * 0.16, y)
            : tone,
        wave: (x, y) => read(x + Math.sin(y / band + angle * 12) * band * 0.6, y),
        lens: (x, y, tone) => {
            const dx = x - cx;
            const dy = y - cy;
            const r = (dx * dx + dy * dy) / (radius * radius);
            if (r >= 1) return tone;
            const scale = 0.45 + 0.55 * r;
            return read(cx + dx * scale, cy + dy * scale);
        },
        twist: (x, y, tone) => {
            const dx = x - cx;
            const dy = y - cy;
            const r = Math.hypot(dx, dy) / radius;
            if (r >= 1) return tone;
            const rotation = (1 - r) ** 2 * angle * 8;
            const c = Math.cos(rotation);
            const s = Math.sin(rotation);
            return read(cx + dx * c - dy * s, cy + dx * s + dy * c);
        },
        kaleidoscope: (x, y) => {
            const dx = x - width / 2;
            const dy = y - cy;
            const r = Math.hypot(dx, dy) * 0.75;
            const phase = (Math.atan2(dy, dx) + Math.PI) / wedge;
            const folded = wedge * Math.abs(phase % 2 - 1) + angle;
            return read(cx + r * Math.cos(folded), cy + r * Math.sin(folded));
        },
        offset: (x, y) => read(x + stroke, y) < 0.39 ? 0 : read(x - stroke, y + stroke) < 0.69 ? 0.5 : 1,
        photocopy: (_x, _y, tone) => (tone - 0.49) * 2.6 + 0.5,
    }[effect] || ((_x, _y, tone) => tone);
}

export function renderCover(source, effect, palette, seed) {
    const random = randomFrom(seed);
    random();
    const angle = 0.4 + random() * 0.5;
    const spacing = 6 + random() * 3;
    const cos = Math.cos(angle) / spacing;
    const sin = Math.sin(angle) / spacing;
    const distance = value => 2 * Math.abs(value - Math.round(value));
    const thresholds = {
        bayer: (x, y) => (bayer[y % 4][x % 4] + 0.5) / 16,
        halftone: (x, y) => {
            const u = x * cos + y * sin;
            const v = y * cos - x * sin;
            return 2 * ((u - Math.round(u)) ** 2 + (v - Math.round(v)) ** 2);
        },
        lines: (x, y) => distance(x * cos + y * sin),
        crosshatch: (x, y) => Math.max(distance(x * cos + y * sin), 0.73 * distance(y * cos - x * sin)),
        stipple: () => random(),
        photocopy: () => 0.23 + random() * 0.54,
    };
    const threshold = thresholds[effect] || (() => 0.5);
    const colors = (Array.isArray(palette) ? palette : palettes[palette]).map(color =>
        color.slice(1).match(/../g).map(channel => Number.parseInt(channel, 16))
    );
    const tones = sourceTones(source);
    if (diffusion[effect]) diffuse(tones, diffusion[effect]);
    const toneAt = sampleTone(tones, effect, angle, spacing, seed);
    const continuous = [
        "duotone", "paper", "slit", "jitter", "wave", "lens", "twist", "kaleidoscope", "contours", "edges",
    ].includes(effect);
    const grainStrength = effect === "paper" ? 32 : effect === "photocopy" ? 24 : 8;
    const output = new Uint8ClampedArray(source.length);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const pixel = y * width + x;
            const offset = pixel * 4;
            const scaled = 2 * toneAt(x, y, tones[pixel]);
            const level = Math.max(0, Math.min(2, continuous ? scaled : Math.floor(scaled + threshold(x, y))));
            const lower = effect === "duotone" ? 0 : Math.floor(level);
            const upper = effect === "duotone" ? 2 : Math.ceil(level);
            const mix = effect === "duotone" ? level / 2 : level - lower;
            const grain = (random() - 0.5) * grainStrength;
            for (let channel = 0; channel < 3; channel++) {
                output[offset + channel] = colors[lower][channel] + mix * (colors[upper][channel] - colors[lower][channel]) + grain;
            }
            output[offset + 3] = 255;
        }
    }
    return output;
}
