export interface CursorTheme {
    id: string;
    name: string;
    normal: string;
    pointer?: string;
    normalHotspot?: [number, number];
    pointerHotspot?: [number, number];

    animated?: boolean;
}

const svg = (s: string) => `data:image/svg+xml;utf8,${encodeURIComponent(s)}`;

const makeCat = (body: string, eyes: string) => svg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">` +
    `<path d="M3 3 L12 8 L20 8 L29 3 L28 18 Q28 28 16 28 Q4 28 4 18 Z" fill="${body}" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/>` +
    `<ellipse cx="11" cy="16" rx="3" ry="4" fill="${eyes}"/><ellipse cx="21" cy="16" rx="3" ry="4" fill="${eyes}"/>` +
    `<rect x="10" y="14" width="2" height="4" rx="1" fill="#000"/><rect x="20" y="14" width="2" height="4" rx="1" fill="#000"/>` +
    `<path d="M14 21 L18 21 L16 23 Z" fill="#ff8fa3"/></svg>`
);

const makePaw = (body: string) => svg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">` +
    `<g fill="${body}" stroke="#fff" stroke-width="1.5">` +
    `<ellipse cx="16" cy="21" rx="8" ry="7"/><circle cx="7" cy="12" r="3.5"/><circle cx="13" cy="7" r="3.5"/>` +
    `<circle cx="19" cy="7" r="3.5"/><circle cx="25" cy="12" r="3.5"/></g></svg>`
);

const blackCat = makeCat("#111", "#f5c518");
const blackPaw = makePaw("#111");
const pinkCat = makeCat("#ff8fb8", "#7a2cff");
const pinkPaw = makePaw("#ff8fb8");

export const themes: CursorTheme[] = [
    {
        id: "blackcat",
        name: "Black Cat",
        normal: blackCat,
        pointer: blackPaw,
        normalHotspot: [4, 4],
        pointerHotspot: [16, 8],
    },
    {
        id: "pinkcat",
        name: "Pink Cat",
        normal: pinkCat,
        pointer: pinkPaw,
        normalHotspot: [4, 4],
        pointerHotspot: [16, 8],
    },

];
