import express from "express";
import sharp from "sharp";

const app = express();
app.use(express.json({ limit: "20mb" }));

const CANVAS = 1080;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function escapeXml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function normalizeBox(box, fallback) {
  const next = { ...fallback, ...(box || {}) };
  next.x = clamp(Number(next.x) || fallback.x, 0, CANVAS - 1);
  next.y = clamp(Number(next.y) || fallback.y, 0, CANVAS - 1);
  next.width = clamp(Number(next.width) || fallback.width, 80, CANVAS - next.x);
  next.height = clamp(Number(next.height) || fallback.height, 60, CANVAS - next.y);
  return next;
}

function wrapText(text, maxCharsPerLine) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }

  if (current) lines.push(current);
  return lines.slice(0, 5);
}

function textSvg({ text, box, color, accent, align = "left", fontSize, weight = 800, lineHeight = 1.1, uppercase = false }) {
  const content = uppercase ? String(text || "").toUpperCase() : String(text || "");
  const maxChars = Math.max(8, Math.floor(box.width / (fontSize * 0.52)));
  const lines = wrapText(content, maxChars);
  const anchor = align === "center" ? "middle" : align === "right" ? "end" : "start";
  const x = align === "center" ? box.width / 2 : align === "right" ? box.width : 0;
  const yStart = Math.max(fontSize, (box.height - lines.length * fontSize * lineHeight) / 2 + fontSize);

  const tspans = lines
    .map((line, index) => {
      const dy = index === 0 ? 0 : fontSize * lineHeight;
      return `<tspan x="${x}" dy="${index === 0 ? 0 : dy}">${escapeXml(line)}</tspan>`;
    })
    .join("");

  return Buffer.from(`
    <svg width="${box.width}" height="${box.height}" viewBox="0 0 ${box.width} ${box.height}" xmlns="http://www.w3.org/2000/svg">
      <style>
        .quote {
          font-family: Inter, Avenir Next, Helvetica Neue, Arial, sans-serif;
          font-size: ${fontSize}px;
          font-weight: ${weight};
          letter-spacing: 0;
          fill: ${color};
        }
      </style>
      <rect x="0" y="${Math.max(0, box.height - 10)}" width="${Math.min(box.width, 220)}" height="7" rx="3.5" fill="${accent}" opacity="0.95"/>
      <text class="quote" x="${x}" y="${yStart}" text-anchor="${anchor}">${tspans}</text>
    </svg>
  `);
}

function brandSvg({ brandName, box, color, align = "left" }) {
  const fontSize = clamp(Math.floor(box.height * 0.42), 24, 54);
  const anchor = align === "center" ? "middle" : align === "right" ? "end" : "start";
  const x = align === "center" ? box.width / 2 : align === "right" ? box.width : 0;

  return Buffer.from(`
    <svg width="${box.width}" height="${box.height}" viewBox="0 0 ${box.width} ${box.height}" xmlns="http://www.w3.org/2000/svg">
      <style>
        .brand {
          font-family: Inter, Avenir Next, Helvetica Neue, Arial, sans-serif;
          font-size: ${fontSize}px;
          font-weight: 700;
          letter-spacing: 0;
          fill: ${color};
        }
      </style>
      <text class="brand" x="${x}" y="${Math.floor(box.height * 0.62)}" text-anchor="${anchor}">${escapeXml(brandName)}</text>
    </svg>
  `);
}

async function imageBufferFromUrl(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch image: ${response.status} ${response.statusText}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.post("/compose", async (req, res) => {
  try {
    const {
      backgroundImageUrl,
      logoUrl,
      quote,
      brandName,
      colorPalette = {},
      typography = {},
      layout = {}
    } = req.body || {};

    if (!backgroundImageUrl || !logoUrl || !quote || !brandName) {
      return res.status(400).json({
        error: "backgroundImageUrl, logoUrl, quote, and brandName are required"
      });
    }

    const quoteBox = normalizeBox(layout.quoteBox, { x: 90, y: 230, width: 900, height: 430 });
    const brandBox = normalizeBox(layout.brandBox, { x: 90, y: 810, width: 620, height: 90 });
    const logoBox = normalizeBox(layout.logoBox, { x: 780, y: 790, width: 210, height: 120 });

    const bgBuffer = await imageBufferFromUrl(backgroundImageUrl);
    const logoBuffer = await imageBufferFromUrl(logoUrl);

    const background = await sharp(bgBuffer)
      .resize(CANVAS, CANVAS, { fit: "cover", position: "center" })
      .png()
      .toBuffer();

    const logo = await sharp(logoBuffer)
      .resize({
        width: Math.floor(logoBox.width),
        height: Math.floor(logoBox.height),
        fit: "inside",
        withoutEnlargement: true
      })
      .png()
      .toBuffer();

    const logoMeta = await sharp(logo).metadata();
    const logoLeft = Math.round(logoBox.x + (logoBox.width - logoMeta.width) / 2);
    const logoTop = Math.round(logoBox.y + (logoBox.height - logoMeta.height) / 2);

    const alignment = typography.alignment || "left";
    const quoteCase = typography.quoteCase || "sentence";
    const quoteFontSize = clamp(Math.floor(quoteBox.height / 4.2), 62, 104);

    const quoteLayer = textSvg({
      text: quote,
      box: quoteBox,
      color: colorPalette.primaryText || "#ffffff",
      accent: colorPalette.accent || "#FFD166",
      align: alignment,
      fontSize: quoteFontSize,
      uppercase: quoteCase === "uppercase"
    });

    const brandLayer = brandSvg({
      brandName,
      box: brandBox,
      color: colorPalette.secondaryText || colorPalette.primaryText || "#ffffff",
      align: alignment
    });

    const output = await sharp(background)
      .composite([
        { input: quoteLayer, left: Math.round(quoteBox.x), top: Math.round(quoteBox.y) },
        { input: brandLayer, left: Math.round(brandBox.x), top: Math.round(brandBox.y) },
        { input: logo, left: logoLeft, top: logoTop }
      ])
      .png()
      .toBuffer();

    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "no-store");
    return res.send(output);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

const port = Number(process.env.PORT || 8787);
app.listen(port, () => {
  console.log(`Logo-safe renderer listening on ${port}`);
});

